import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BlockField } from "@arctic/ui/blocks.tsx";
import { QC_VIEW_LABEL } from "@arctic/ui/catalog.ts";
import { Empty, Loading, MoreFooter, PageHead, Seg, Stat } from "@arctic/ui/components.tsx";
import { dateTime, duration } from "@arctic/ui/format.ts";
import { errorMessage } from "@arctic/ui/http.ts";
import type { Decision, Layer, QcQueue, Role } from "@arctic/ui/model.ts";
import { ArrowRight, Check, Clock, CornerUpLeft, Inbox, ShieldAlert, Timer, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { api, type QueueFilter } from "../api";
import { keys, useAction, usePaged } from "../queries";

/** Layers each role may act on. External QC sees only its own layer. */
const LAYERS: Record<Role, Layer[]> = { qc: ["qc"], reviewer: ["reviewer", "qc"], admin: ["qc", "reviewer"], manager: ["qc", "reviewer"], contributor: [] };

const BANDS = {
  all: { label: "All scores" },
  pass: { label: "Pass · ≥75", score_min: 75 },
  improve: { label: "Improve · 60–74", score_min: 60, score_max: 74 },
  retry: { label: "Retry · <60", score_max: 59 }
} as const;
type Band = keyof typeof BANDS;

function useFilter(role: Role): [QueueFilter & { band: Band }, (p: Record<string, string>) => void] {
  const [sp, setSp] = useSearchParams();
  const layer = (sp.get("layer") as Layer) || LAYERS[role][0];
  const band = (sp.get("band") as Band) || "all";
  const { label: _l, ...scores } = BANDS[band];
  const f = { layer, band, job_id: sp.get("job") || undefined, kind: (sp.get("kind") as QueueFilter["kind"]) || undefined, ...scores };
  const set = (p: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    Object.entries(p).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setSp(next, { replace: true });
  };
  return [f, set];
}

export function QcQueuePage({ role }: { role: Role }) {
  const [f, set] = useFilter(role);
  const { band: _b, ...filter } = f;
  const nav = useNavigate();
  const queue = usePaged(keys.queue(filter), (cursor) => api.queue({ ...filter, cursor }));
  const stats = (queue.first as QcQueue | undefined)?.stats ?? null;
  const [picked, setPicked] = useState<string[]>([]);
  const next = useAction(() => api.next(filter));
  const bulk = useAction((d: Decision) => api.bulk(picked, { decision: d, reasons: [], rubric: {}, comment: "" }), {
    invalidate: [["qc"], keys.overview],
    success: (r) => `${r.done.length} decided${Object.keys(r.failed).length ? `, ${Object.keys(r.failed).length} skipped` : ""}`
  });

  const start = () =>
    next.mutate(undefined, {
      onSuccess: (v) => (v ? nav(`/qc/${v.attempt.id}?${new URLSearchParams(location.search)}`) : toast("Queue is clear for this filter"))
    });

  return (
    <>
      <PageHead
        eyebrow="Quality"
        title="Review queue"
        sub="Oldest first. Start reviewing to get items one after another; each is reserved for you for 10 minutes so nobody reviews it twice."
        action={
          <button type="button" className="st-btn st-btn-primary" disabled={next.isPending || !stats?.pending} onClick={start}>
            Start reviewing <ArrowRight size={15} />
          </button>
        }
      />
      <div className="st-grid st-grid-3" style={{ marginBottom: 16 }}>
        <Stat icon={Inbox} label="Waiting" value={stats?.pending ?? "—"} foot="for this filter" />
        <Stat icon={Clock} label="Oldest" value={duration(stats?.oldest_age_s)} foot="since submit" />
        <Stat icon={Timer} label="Median wait" value={duration(stats?.p50_wait_s)} foot="shown to contributors as expected review time" />
      </div>
      <div className="st-row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        {LAYERS[role].length > 1 && (
          <Seg<Layer>
            value={f.layer!}
            options={LAYERS[role].map((l) => [l, l === "qc" ? "QC layer" : "Reviewer layer"])}
            onChange={(layer) => set({ layer })}
          />
        )}
        <Seg<Band> value={f.band} options={(Object.keys(BANDS) as Band[]).map((b) => [b, BANDS[b].label])} onChange={(band) => set({ band: band === "all" ? "" : band })} />
        <Seg value={f.kind ?? "any"} options={[["any", "Everything"], ["task", "Tasks"], ["assessment", "Assessments"]]} onChange={(k) => set({ kind: k === "any" ? "" : k })} />
      </div>

      {picked.length > 0 && (
        <div className="st-card st-card-pad st-row-between" style={{ marginBottom: 12, padding: "12px 16px" }}>
          <span>
            <b>{picked.length}</b> selected
          </span>
          <div className="st-row">
            <button type="button" className="st-btn st-btn-sm st-btn-ghost" onClick={() => setPicked([])}>
              Clear
            </button>
            <button type="button" className="st-btn st-btn-sm st-btn-green" disabled={bulk.isPending} onClick={() => bulk.mutate("accept", { onSuccess: () => setPicked([]) })}>
              <Check size={14} /> Accept {picked.length}
            </button>
          </div>
        </div>
      )}

      <div className="st-card">
        <table className="st-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input
                  type="checkbox"
                  aria-label="Select all shown"
                  checked={queue.items.length > 0 && picked.length === queue.items.length}
                  onChange={(e) => setPicked(e.target.checked ? queue.items.map((r) => r.attempt.id) : [])}
                />
              </th>
              <th>Type</th>
              <th>Job</th>
              <th>Auto score</th>
              <th>Waiting</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {queue.items.map((r) => (
              <tr key={r.attempt.id}>
                <td>
                  <input
                    type="checkbox"
                    aria-label="Select"
                    checked={picked.includes(r.attempt.id)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, r.attempt.id] : picked.filter((x) => x !== r.attempt.id))}
                  />
                </td>
                <td>
                  <span className={`st-badge ${r.attempt.kind === "assessment" ? "blue" : ""}`}>{r.attempt.kind}</span>
                </td>
                <td>{r.job_title}</td>
                <td className="st-mono">{r.attempt.auto_score ?? "—"}</td>
                <td className="st-muted">{duration(r.waited_s)}</td>
                <td style={{ textAlign: "right" }}>
                  {r.attempt.review_lease ? (
                    <span className="st-small st-muted">being reviewed</span>
                  ) : (
                    <Link className="st-btn st-btn-sm" to={`/qc/${r.attempt.id}`}>
                      Review
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {queue.isPending ? <Loading rows={4} /> : queue.items.length === 0 && <div className="st-card-pad st-muted" style={{ textAlign: "center" }}>Queue is clear.</div>}
        <MoreFooter shown={queue.items.length} hasMore={Boolean(queue.hasNextPage)} loading={queue.isFetchingNextPage} onMore={queue.more} />
      </div>
    </>
  );
}

const DECISION_UI: Record<Decision, { label: string; cls: string; icon: typeof Check; key: string }> = {
  accept: { label: "Accept", cls: "st-btn-green", icon: Check, key: "1" },
  rework: { label: "Send for rework", cls: "st-btn-amber", icon: CornerUpLeft, key: "2" },
  reject: { label: "Reject", cls: "st-btn-red", icon: X, key: "3" },
  escalate: { label: "Escalate to reviewer", cls: "", icon: ShieldAlert, key: "4" }
};

export function QcReviewPage({ role }: { role: Role }) {
  const { attemptId = "" } = useParams();
  const [f] = useFilter(role);
  const { band: _b, ...filter } = f;
  const nav = useNavigate();
  const qc = useQueryClient();
  const view = useQuery({ queryKey: keys.attempt(attemptId), queryFn: () => api.attempt(attemptId) });
  const [reasons, setReasons] = useState<string[]>([]);
  const [rubric, setRubric] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setReasons([]);
    setRubric({});
    setComment("");
  }, [attemptId]);

  const a = view.data?.attempt;
  const journey = view.data?.qc_journey;
  const decisions: Decision[] = a?.kind === "assessment" ? ["accept", "reject"] : (journey?.decisions ?? ["accept", "reject"]).filter((d) => d !== "escalate" || a?.stage === "qc");

  async function decide(d: Decision) {
    if (!a || busy) return;
    if ((d === "reject" || d === "rework") && journey?.comment_on_reject && !comment.trim()) {
      toast.error("Add a comment so the contributor knows what to fix");
      return;
    }
    setBusy(true);
    try {
      await api.review(a.id, { decision: d, reasons, rubric, comment });
      void qc.invalidateQueries({ queryKey: ["qc"] });
      void qc.invalidateQueries({ queryKey: keys.overview });
      const next = await api.next(filter);
      toast.success(`${DECISION_UI[d].label} · saved`, { description: next ? "Next item loaded" : "Queue is clear" });
      nav(next ? `/qc/${next.attempt.id}${location.search}` : `/qc${location.search}`);
    } catch (e) {
      const m = errorMessage(e);
      toast.error(m.title, { description: m.description });
    } finally {
      setBusy(false);
    }
  }

  // 1 accept · 2 rework · 3 reject · 4 escalate (when not typing)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
      const d = decisions.find((x) => DECISION_UI[x].key === e.key);
      if (d) void decide(d);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  if (view.isPending) return <Loading rows={8} />;
  if (!view.data || !a) return <Empty text="This item is no longer in the queue." action={<Link className="st-btn" to="/qc">Back to queue</Link>} />;
  const v = view.data;

  return (
    <div className="st-grid" style={{ gridTemplateColumns: "minmax(0,1fr) 340px", alignItems: "start" }}>
      <div>
        <div className="st-crumbs">
          <Link to={`/qc${location.search}`}>Review queue</Link>›<span>{v.job_title}</span>
        </div>
        <div className="st-row-between" style={{ marginBottom: 14, flexWrap: "wrap" }}>
          <h1>{a.kind === "assessment" ? "Assessment" : `Item #${v.item?.seq ?? ""}`}</h1>
          <div className="st-row st-small st-muted" style={{ flexWrap: "wrap" }}>
            <span className="st-badge accent">{a.stage === "reviewer" ? "Reviewer layer" : "QC layer"}</span>
            <span>{a.user_name ?? "Contributor hidden (blind review)"}</span>
            <span>· form v{a.form_version}</span>
            {a.auto_score != null && <span>· auto score {a.auto_score}</span>}
            <span>· submitted {dateTime(a.submitted_at)}</span>
          </div>
        </div>
        {journey && (
          <div className="st-row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
            {journey.views.map((x) => (
              <span key={x} className="st-chip">
                {QC_VIEW_LABEL[x]}
              </span>
            ))}
          </div>
        )}
        <div className="st-card st-card-pad">
          <div className="st-stack" style={{ gap: 24 }}>
            {v.blocks.map((b) => (
              <BlockField
                key={b.id}
                block={b}
                payload={v.item?.payload}
                value={a.answers[b.id]}
                onChange={() => undefined}
                readOnly
                showKey={a.kind === "assessment" || Boolean(journey?.views.includes("gold_compare"))}
              />
            ))}
          </div>
        </div>
      </div>

      <aside className="st-card st-card-pad" style={{ position: "sticky", top: 16 }}>
        <h3 style={{ marginBottom: 12 }}>Decision</h3>
        {a.kind === "task" && journey && journey.rubric.length > 0 && (
          <div className="st-stack" style={{ gap: 8, marginBottom: 14 }}>
            {journey.rubric.map((r) => (
              <div key={r.id} className="st-row-between">
                <span className="st-small">{r.label}</span>
                <div className="st-stars">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" className="st-star" style={{ width: 28, height: 28 }} aria-pressed={rubric[r.id] === n} onClick={() => setRubric({ ...rubric, [r.id]: n })}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="st-row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          {journey?.reasons.map((r) => (
            <button
              key={r}
              type="button"
              className="st-chip"
              aria-pressed={reasons.includes(r)}
              style={{ cursor: "pointer", borderColor: reasons.includes(r) ? "var(--st-accent)" : undefined, color: reasons.includes(r) ? "var(--st-accent)" : undefined }}
              onClick={() => setReasons(reasons.includes(r) ? reasons.filter((x) => x !== r) : [...reasons, r])}
            >
              {r}
            </button>
          ))}
        </div>
        <textarea className="st-textarea" placeholder="Comment for the contributor" value={comment} onChange={(e) => setComment(e.target.value)} />
        <div className="st-stack" style={{ gap: 8, marginTop: 12 }}>
          {decisions.map((d) => {
            const u = DECISION_UI[d];
            return (
              <button key={d} type="button" className={`st-btn ${u.cls}`} disabled={busy} onClick={() => void decide(d)}>
                <u.icon size={15} /> {u.label}
                <span className="st-mono" style={{ marginLeft: "auto", opacity: 0.6 }}>
                  {u.key}
                </span>
              </button>
            );
          })}
        </div>
        {v.reviews.length > 0 && (
          <div style={{ marginTop: 16, borderTop: "1px solid var(--st-line-2)", paddingTop: 12 }}>
            <div className="st-eyebrow">Earlier decisions</div>
            {v.reviews.map((r) => (
              <div key={r.id} className="st-small" style={{ padding: "4px 0" }}>
                <b>{r.layer.toUpperCase()}</b> {r.decision} · {r.reviewer_name}
                {r.comment && <span className="st-muted"> — “{r.comment}”</span>}
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
