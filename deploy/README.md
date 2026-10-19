# Arctic v2 deploy

This folder holds the deploy design for Arctic v2 as files. Nothing in it has been applied anywhere. It targets the same kind of platform the team runs today (GKE Autopilot in asia-south1, Kustomize, ArgoCD, External Secrets Operator, a GCE Ingress with ManagedCertificates), so existing ops knowledge carries over. It needs about a quarter of the manifests the current platform uses.

> **Isolation.** v2 gets its own GCP project (`arctic-v2`), Autopilot cluster (`arctic-v2`), Artifact Registry repo, Secret Manager entries and domain. Nothing here references the live Arctic Engine project, cluster, gitops repo or hosts, so a mistake in v2 cannot reach production Arctic Engine. All names below (`arctic-v2`, `arctic-v2.example.com`, `REPLACE-ME`) are placeholders.

## 1. What runs where

All workloads run in one Autopilot cluster, with one namespace per environment (`arctic-v2-staging`, `arctic-v2-prod`). There are three images: `api` (Python 3.14 + uv), `contributor-web` and `console-web` (both nginx).

| Workload | Image / command | Exposure | Scaling (prod) | Notes |
|---|---|---|---|---|
| `contributor-api` | `api`, `uvicorn app.main:app :8000`, `API_SURFACE=contributor` | `api.<domain>` and `app.<domain>/v1` | HPA 3–60 on CPU **and** GCLB RPS | Cloud Armor rate limit + WAF; PDB |
| `console-api` | `api`, same command, `API_SURFACE=console` | `console-api.<domain>` and `console.<domain>/v1` | HPA 2–6 on CPU | IAP plus a Cloud Armor IP allowlist; PDB |
| `contributor-web` | `contributor-web`, nginx :8080 | `app.<domain>` | HPA 2–6 | Cloud CDN; long cache for hashed assets |
| `console-web` | `console-web`, nginx :8080 | `console.<domain>` | HPA 2–3 | IAP (CDN cannot be combined with IAP) |
| `worker-light` | `api`, `python -m app.worker --kinds auto_check,payout_dispatch,event_dispatch` | none | KEDA 1–10 on `queue` pending per kind | small CPU; PDB |
| `worker-media` | `api`, `python -m app.worker --kinds item_import,media_probe` | none | KEDA **0**–20 | Spot nodes, 2 Gi memory, scales to zero |
| `migrate` (Job) | `api`, `python -m app.db.migrate` | none | ArgoCD **PreSync** hook | indexes + template catalog before every rollout |

```
                       ┌──────────── public GCLB (static IP, ManagedCertificate) ─────────────┐
 contributors ──HTTPS──┤ app.<d>      → contributor-web (Cloud CDN)   app.<d>/v1 → contributor-api
                       │ api.<d>      → contributor-api  [Cloud Armor: rate limit + WAF]        │
                       └──────────────────────────────────────────────────────────────────────┘
                       ┌──────────── console GCLB (own IP + cert) ─────────────────────────────┐
 staff ────HTTPS+IAP───┤ console.<d>  → console-web     console.<d>/v1 → console-api            │
                       │ console-api.<d> → console-api  [IAP + Cloud Armor IP allowlist]        │
                       └──────────────────────────────────────────────────────────────────────┘
   contributor-api ┐                       ┌─ worker-light (1..10)    ┐
   console-api     ├──► MongoDB Atlas ◄────┤                          ├─ KEDA polls queue counts
   migrate (PreSync)┘   (asia-south1, PSC)  └─ worker-media (0..20, Spot)┘
   Secrets: GCP Secret Manager ──ESO──► Secret arctic-secrets        Media: GCS bucket (Workload Identity)
```

**Same-origin `/v1`.** Both SPAs call `/v1` on their own host. That matches the Vite dev proxy in `web/apps/*/vite.config.ts`, so the browser makes no CORS preflights. On the console it also means one IAP session cookie covers both the page and the API. `api.<d>` and `console-api.<d>` stay available for mobile apps, scripts and API clients.

## 2. Layout

```
deploy/
  docker/            api.Dockerfile (uv, multi-stage, non-root, read-only), web.Dockerfile (APP=contributor|console),
                     nginx.conf, per-Dockerfile .dockerignore (context = repo root)
  k8s/base/          one folder per workload + external-secret.yaml (ESO + KEDA auth), ingress.yaml, config.env
  k8s/components/env-wiring/   kustomize replacements: domain → hosts/certs, MONGODB_DB → KEDA + migrate Job
  k8s/overlays/{staging,prod}/ image tags, config.env, HPA/KEDA bounds, GSA, secret names, IP/policy names
  k8s/platform/      ClusterSecretStore (cluster-scoped, applied once)
  argocd/            Application CRs: staging auto-sync (prune+selfHeal), prod manual sync
  ci/woodpecker.yml  checks → images → staging bump → manual prod promote
```

Render an environment offline with `kubectl kustomize deploy/k8s/overlays/prod` (or `kustomize build`).

### Local dev (`make dev`, no Docker)

`make dev` (see `scripts/dev.sh`) runs everything natively and in the foreground with prefixed logs. Ctrl-C stops everything.

| Process | Default | Override |
|---|---|---|
| mongod (single-node replica set `rs0`, dbpath `api/.local/mongo`, db `arctic_v2`; never shares another project's mongod) | :27019 | `MONGO_PORT` |
| contributor API (`API_SURFACE=contributor`) | :8000 | `CONTRIBUTOR_API_PORT` |
| console API (`API_SURFACE=console`) | :8001 | `CONSOLE_API_PORT` |
| worker (all kinds) | – | `WORKER_KINDS` |
| contributor web (Vite, proxies `/v1` to the contributor API) | :5183 | `CONTRIBUTOR_WEB_PORT` |
| console web (Vite, proxies `/v1` to the console API) | :5184 | `CONSOLE_WEB_PORT` |

The script passes `WEB_PORT` and `API_URL` to each Vite config and refuses to start if a port is busy, for example `CONSOLE_WEB_PORT=5194 make dev`. Other targets: `make test`, `make lint`, `make build`, `make seed` and `make reset`. A git-ignored root `.env` can override any variable.

## 3. How a release flows

```
PR ──► CI checks (ruff, ruff format, mypy, pytest+mongo; web typecheck + both builds)
merge to main ──► CI builds api / contributor-web / console-web, tag = <sha12>, pushes to Artifact Registry
               ──► CI commits the tags into overlays/staging/kustomization.yaml  "[CI SKIP]"
               ──► ArgoCD arctic-v2-staging auto-syncs: PreSync migrate Job → rolling update
smoke-test staging
woodpecker-cli pipeline deploy <repo> <pipeline#> production
               ──► CI "promote" copies the staging tags into overlays/prod  "[CI SKIP]"
               ──► ArgoCD arctic-v2-prod shows OutOfSync; a human reviews the diff and presses Sync
               ──► PreSync migrate Job → rolling update (maxUnavailable 0, PDBs, preStop drain)
```

- **Image tags are the git SHA (12 chars), never `latest`.** The only routine change to an overlay is the CI tag bump. Anything else (config, scaling) goes through a normal PR.
- **Prod has two gates.** Promote writes the change to git, and a person presses Sync to apply it. Prod is not `selfHeal`ed, so drift shows up as OutOfSync instead of being silently reverted.
- **Migrations are expand-only**, because the migrate Job runs while old pods still serve traffic, and a rollback must be safe. A destructive change ships in two releases: first stop using the thing, then drop it.

### First sync of a new namespace

The PreSync migrate Job reads `arctic-secrets`, but ESO creates that Secret only during the Sync phase. A brand-new namespace therefore needs one selective sync first. Selective syncs skip hooks.

```bash
argocd app sync arctic-v2-staging --resource external-secrets.io:ExternalSecret:arctic-secrets
argocd app sync arctic-v2-staging          # full sync, migrate runs from now on
```

The Job deliberately avoids reading the `arctic-config` ConfigMap. That ConfigMap's name carries a content hash, and a new hash would not exist yet during PreSync. Kustomize copies `APP_ENV`, `MONGODB_DB` and `LOG_LEVEL` into the Job at build time instead.

## 4. Rollback

| Situation | Action |
|---|---|
| Bad staging deploy | `git revert <bump commit>` on main. ArgoCD auto-syncs back. |
| Bad prod deploy, fast path | `argocd app history arctic-v2-prod`, then `argocd app rollback arctic-v2-prod <id>`. This is instant, needs no CI and is allowed because prod has no auto-sync. Then `git revert` the promote commit so that git matches the cluster again. |
| Bad prod deploy, git path | `git revert <promote commit>`, then press Sync. |
| Bad config value | Revert the overlay `config.env` change. The ConfigMap hash changes, so pods roll automatically. |
| Bad migration | Migrations only add (indexes, template versions), so old code keeps working. Roll the code back and leave the index in place. Dropping an index is a separate, reviewed change. |

## 5. Autoscaling

### Workers: KEDA with the MongoDB scaler

The `queue` collection is the source of truth for background work (contract §8), and the services expose no Prometheus metrics yet. So each worker Deployment has a KEDA `ScaledObject` with one `mongodb` trigger per kind. Each trigger runs `countDocuments({status:"pending", kind:<kind>})`, which is served by the `{status, kind, run_after}` index. KEDA scales to the largest per-kind demand. `queryValue` is the number of pending rows one replica should own: `event_dispatch` 200, `auto_check` 50, `payout_dispatch` 20, `media_probe` 25, `item_import` 2.

- **Scale-to-zero:** `worker-media` has `minReplicaCount: 0`. The first pending media row wakes it, with roughly 1–2 minutes of cold start (Spot node plus image pull). Staging also runs `worker-light` at 0.
- **Known over-count:** rows whose `run_after` is in the future (backoff retries) still count as pending, because a static query cannot express "≤ now". The cost is a few idle pods until the cooldown.
- **Fallback when the scaler errors:** `fallback.replicas` pins the Deployment at 2 (light) or 1 (media) instead of freezing it.
- **Fallback without KEDA:** each worker folder has an unused `hpa-cpu-fallback.yaml`. To switch, replace the `scaledobject.yaml` entry with it in `base/kustomization.yaml`; never apply both. CPU is a weak proxy for queue depth, and it cannot scale from zero, so `worker-media` must keep at least 1 replica in that mode.
- **Later:** once the api exports `arctic_queue_pending{kind}` to Prometheus or Cloud Monitoring, switch the trigger to `prometheus`. That takes the polling load off Mongo.

KEDA connects to Atlas from inside the cluster through the same Cloud NAT and private endpoint, and uses the same `MONGODB_URI` (`TriggerAuthentication keda-mongodb`).

### contributor-api: CPU and RPS

The HPA has two metrics: CPU at 60% and `loadbalancing.googleapis.com|https|backend_request_count` at 150 rps per pod. The RPS metric arrives through the Custom Metrics Stackdriver Adapter, which the current platform already runs. The selector needs the name of the GCLB backend service that GKE generates. That name exists only after the first Ingress sync:

```bash
gcloud compute backend-services list --filter="name~contributor-api" --format="value(name)"
# put it in overlays/<env>/kustomization.yaml (replace TODO-after-first-sync)
```

Until that name is filled in, the external metric returns no data and the HPA scales on CPU alone. 150 rps per pod is a starting estimate; replace it with the number from the pre-launch load test. (GKE's native traffic-based autoscaling would remove this step, but it requires moving from Ingress to the Gateway API. That is a sensible step once the team is ready to leave Ingress.)

## 6. Edge security

- **Cloud Armor on `contributor-api`** (`arctic-v2-<env>-contributor-api`): per-IP `throttle` at 600 req/min, a 10-minute `rate_based_ban` above 3000 req/min, and the preconfigured `sqli`/`xss`/`lfi` rules in preview first, then enforced. Adaptive Protection is on.
- **IAP on `console-web` and `console-api`**: access is granted to a staff Google group via `roles/iap.httpsResourceAccessor`. The BackendConfigs use the Google-managed OAuth client; the comment in the file shows how to switch to a custom one.
- **Cloud Armor allowlist on console backends** (`arctic-v2-<env>-console-allowlist`): office and VPN CIDRs. If IAP alone is enough, set the policy's default rule to allow.
- **IAP and app JWTs (pre-production item, not built yet):** IAP sits in front of console-api and reads the `Authorization` header, so a non-Google bearer token there can be rejected at the proxy. Before the first non-local deploy, console-api must verify `x-goog-iap-jwt-assertion` (signature, and an audience equal to the backend service) and map the IAP email to the staff `users` row. The app JWT stays for local dev, where there is no IAP.
- **Pods:** run as non-root with fixed UIDs (10001 api, 101 nginx), `readOnlyRootFilesystem` (only `/tmp` is an emptyDir), all capabilities dropped, `RuntimeDefault` seccomp, and no service-account token on the web pods or the migrate Job.
- **nginx headers:** CSP, HSTS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (microphone limited to `self` for audio tasks) and COOP. Hashed `/assets/*` get `max-age=31536000, immutable`. `index.html` gets `no-cache`, `config.json` gets `no-store`, and errors are never cached, so a missing chunk cannot be pinned at the CDN.

## 7. Bootstrap (one time per project; documented, never run from this repo)

```bash
# Cluster + registry
gcloud container clusters create-auto arctic-v2 --region asia-south1 --project arctic-v2
gcloud artifacts repositories create apps --repository-format docker --location asia-south1

# Static IPs (names match the overlays)
for e in staging prod; do for l in public console; do
  gcloud compute addresses create arctic-v2-$e-$l-ip --global; done; done

# ESO + KEDA (Helm), then the ClusterSecretStore
helm install external-secrets external-secrets/external-secrets -n external-secrets --create-namespace
helm install keda kedacore/keda -n keda --create-namespace
kubectl apply -k deploy/k8s/platform

# Secret Manager: <env>-mongodb-uri, <env>-jwt-secret
# Workload Identity: KSA contributor-api|console-api -> arctic-v2-api-<env>@, worker-* -> arctic-v2-worker-<env>@
#   (roles/storage.objectUser on the env media bucket; tokenCreator on itself for signed URLs)
# Cloud Armor: arctic-v2-<env>-contributor-api, arctic-v2-<env>-console-allowlist
# SSL policy: gcloud compute ssl-policies create arctic-v2-modern-tls --profile MODERN --min-tls-version 1.2
# DNS: A records app/api -> public IP, console/console-api -> console IP; certs go ACTIVE ~15 min later
# ArgoCD: install, add the repo, kubectl apply -f deploy/argocd/{staging,prod}.yaml
```

## 8. Cost notes

Autopilot bills for pod **requests**, not node capacity, so the requests in these manifests are effectively the bill. The figures below are rough list prices; check them in the GCP calculator before quoting.

| Item | Idle / minimum | Notes |
|---|---|---|
| prod pods at minimum (3 contributor-api, 2 console-api, 2+2 web, 1 worker-light) | ~2.5 vCPU, ~3 GiB, about **$100/mo** | `worker-media` at 0 costs nothing |
| staging pods (1+1 api at 250m, 1+1 web, workers at 0) | about **$25/mo** | scales to near zero overnight |
| 4 GCLB forwarding rules (2 per env) | ~$75/mo | merge staging onto one LB if needed |
| Cloud NAT, Logging, Artifact Registry | ~$50/mo | |
| Cloud Armor | $5 per policy + $1 per rule + $0.75 per million requests | |
| Cloud CDN | egress from the edge is cheaper than pod egress | hashed assets almost never reach pods |

At a full peak (60 contributor-api pods at 0.5 vCPU) compute is about 30 vCPU, roughly $1,100/mo if held for a whole month. HPA scale-down (20% per minute after 5 minutes) keeps the real bill near the traffic curve.

**Spot for `worker-media`:** Spot Pods cost 60–90% less. They can be preempted with 25 s grace, which is safe because a killed job's lease expires and another worker re-claims it, so media handlers must be idempotent. `worker-light` stays on standard capacity because payouts and event delivery should not wait on preemption.

### MongoDB Atlas sizing (1 lakh active users, 10 lakh items)

Back-of-envelope data size:

| Collection | Estimate |
|---|---|
| `work_items` | 10 lakh × ~2 KB ≈ 2 GB |
| `attempts` | ~30 lakh × ~3 KB ≈ 9 GB |
| `events` | ~1 crore × 0.5 KB ≈ 5 GB, capped by the 400-day TTL |
| `reviews`, `ledger`, `queue`, etc. | < 2 GB |
| Indexes | 3–4 GB |

The working set is the hot indexes (claim `{job_id,state,seq}`, QC queue, `queue` lease) plus recent documents, about 3–5 GB. At 10% concurrency (~10k users), claim, draft and submit traffic is a few hundred writes per second and around 1–2k reads per second at peak.

| Env | Tier | Why |
|---|---|---|
| staging | **M10** (2 GB RAM), ~$60/mo | real replica set and transactions, cheapest dedicated tier |
| prod at launch | **M30** (8 GB RAM), ~$400/mo | working set fits in RAM with headroom; enable compute autoscaling **M30 ↔ M50** and storage autoscaling |
| prod at growth | **M40** (16 GB) | when the Performance Advisor shows cache eviction or `events` grows past the estimate |
| beyond one replica set | shard `work_items`, `attempts`, `events` on `{job_id: "hashed"}` | per contract §4 |

Run Atlas on GCP asia-south1, in the same region as the cluster, reached through Private Service Connect (no NAT egress, no public IP allowlist). Turn on continuous backup with point-in-time restore, which is non-negotiable because `ledger` holds money. Keep read preference `primary` for request paths.

## 9. Runbook

### Queue backlog (workers are not keeping up)

```js
// Atlas Data Explorer / mongosh
db.queue.aggregate([{ $match: { status: { $in: ["pending", "leased"] } } },
  { $group: { _id: { kind: "$kind", status: "$status" }, n: { $sum: 1 }, oldest: { $min: "$run_after" } } }])
```

1. `kubectl -n arctic-v2-prod get scaledobject,hpa`. If replicas equal `maxReplicaCount`, raise it in the overlay through a PR. For an emergency, `kubectl edit` is acceptable; ArgoCD will show the drift.
2. If the ScaledObject shows `READY False` or the fallback is active, KEDA cannot reach Atlas. Check the `keda-operator` logs, the `arctic-secrets` Secret and the Atlas network access settings.
3. If pods are running but the backlog is flat, check `kubectl logs deploy/worker-light`. The usual causes are a handler exception loop (look at `attempts` and `last_error`) or slow Mongo (see "Mongo slow query" below).
4. If `worker-media` is Pending, Spot capacity is short in the region. As a temporary fix, remove the `gke-spot` nodeSelector in an overlay patch.

### Dead letters (`status: "dead"` after `max_attempts`)

```js
db.queue.aggregate([{ $match: { status: "dead" } },
  { $group: { _id: "$kind", n: { $sum: 1 }, sample_error: { $last: "$last_error" } } }])
```

1. Fix the cause first: the code, a bad manifest URL, or a provider outage.
2. Requeue, scoped to a kind and a time window:
   ```js
   db.queue.updateMany({ status: "dead", kind: "event_dispatch", updated_at: { $gte: ISODate("...") } },
     { $set: { status: "pending", attempts: 0, run_after: new Date() }, $unset: { lease_until: "", leased_by: "" } })
   ```
3. **For `payout_dispatch`, never bulk-requeue blindly.** First check with the payout provider, by `payout_ref` or `idempotency_key`, whether money already moved. Requeue only rows the provider has no record of. The ledger's unique `attempt_id` prevents double ledger rows, but it cannot prevent a double transfer.

### Mongo slow query

1. Open the Atlas Performance Advisor and Query Profiler. Sort by total time, not count.
2. Run `db.currentOp({ secs_running: { $gt: 5 } })`. Kill a runaway with `db.killOp(<opid>)`.
3. Run `explain("executionStats")` on the query shape. A `COLLSCAN` on `work_items`, `attempts` or `queue` means a hot path is missing its index (contract §4).
4. Add the index in `api/app/db/indexes.py` and ship it. The migrate Job builds it online. If the index is built by hand in Atlas during an incident, back-port it to `indexes.py` the same day, because that file is the only source of truth.
5. If it is a capacity problem (cache eviction, CPU above 80% across the board), scale the Atlas tier up. This is an online rolling change.

### Bad deploy (5xx, crash loops, failed PreSync)

1. Check `argocd app get arctic-v2-<env>`. If the **migrate hook failed**, the rollout never started and the old pods are still serving. Read `kubectl logs job/migrate`, fix the problem, and sync again.
2. For pods crash-looping or `/readyz` failing: `kubectl describe pod`, `kubectl logs --previous`. With `maxUnavailable: 0` the old ReplicaSet keeps serving, so roll back (section 4) instead of debugging live.
3. For 502s from GCLB with healthy pods: check NEG health with `kubectl describe ingress public`, then the BackendConfig health check path, then whether the Cloud Armor policy is blocking requests (look for `enforcedSecurityPolicy` in the LB logs).
4. If staff are locked out of the console, check IAP: the group membership, `roles/iap.httpsResourceAccessor`, and the allowlist CIDRs (a VPN egress IP may have changed).

## 10. Decisions to revisit

- **Env names (agreed):** `APP_ENV` ∈ {`local`,`test`,`staging`,`prod`}, `MONGODB_URI`, `MONGODB_DB`, `API_SURFACE`, `MEDIA_BUCKET`, `JWT_SECRET`, `CORS_ORIGINS`, `LOG_LEVEL`. When this was written, `api/app/config.py` still read `MONGO_URI`/`MONGO_DB`, so `scripts/dev.sh` temporarily exports both spellings. Remove that once the backend switches.
- `CORS_ORIGINS` is a JSON list (`["https://app.<d>"]`), which is how pydantic-settings parses `list[str]`.
- **Pre-production:** IAP identity in console-api (section 6).
- `worker-*` have no liveness probe because the worker has no port. Add an exec probe once `app.worker` writes a heartbeat.
- If `media_probe` shells out to `ffprobe`, add `ffmpeg` to the api runtime stage. It is left out today to keep the image slim.
- ESO `external-secrets.io/v1` needs ESO 0.16 or newer, which is fine on a new cluster. The current platform's ESO 0.10 only serves `v1beta1`.
- The `contributor-api` RPS metric selector is filled in after the first sync (section 5).
