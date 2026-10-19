import { useQueryClient } from "@tanstack/react-query";
import { Empty, Loading, MoreFooter, PageHead, StatusBadge } from "@arctic/ui/components.tsx";
import { dateTime, humanize } from "@arctic/ui/format.ts";
import { errorMessage } from "@arctic/ui/http.ts";
import type { Job, Template } from "@arctic/ui/model.ts";
import { Check, CircleDashed, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import { toast } from "sonner";
import { api, type JobPatch } from "../api";
import { FormBuilder } from "../builder/FormBuilder";
import { keys, useAction, useChecklist, useJob, usePaged, useProject, useTemplates } from "../queries";
import { ApplicationFlowTab, LifecycleTab, QcJourneyTab, TaskFlowTab } from "./JobConfig";

const TABS = [
  ["overview", "Overview"],
  ["assessment", "Assessment"],
  ["task", "Task"],
  ["lifecycle", "Lifecycle"],
  ["qc", "QC journey"],
  ["application", "Application"],
  ["taskflow", "Task flow"],
  ["data", "Data"],
  ["people", "Contributors"]
] as const;

export function JobPage() {
  const { jobId = "", tab = "overview" } = useParams();
  const job = useJob(jobId);
  const project = useProject(job.data?.project_id ?? "");
  const templates = useTemplates();
  const draft = useJobDraft(job.data);
  if (job.isPending) return <Loading rows={6} />;
  if (!job.data || !draft.job) return <Empty text="Job not found." />;
  const j = draft.job;
  const jobTemplates = (templates.data ?? []).filter((t) => j.template_ids.includes(t.id));

  return (
    <>
      <div className="st-crumbs">
        <Link to="/projects">Projects</Link>›<Link to={`/projects/${j.project_id}`}>{project.data?.name ?? "…"}</Link>›<span>{j.title}</span>
      </div>
      <PageHead
        eyebrow={jobTemplates.map((t) => t.name).join(" · ")}
        title={j.title}
        sub={j.summary}
        action={
          <div className="st-row">
            <span className="st-small st-muted">{draft.state}</span>
            <StatusBadge status={j.status} />
            <GoLive job={j} onChange={draft.replace} />
          </div>
        }
      />
      <nav className="st-tabs" aria-label="Job sections">
        {TABS.map(([id, label], i) => (
          <NavLink key={id} to={`/jobs/${j.id}/${id}`} className={() => (tab === id ? "active" : "")}>
            {i > 0 && i < 7 && <span className="st-tab-step">{i}</span>}
            {label}
          </NavLink>
        ))}
      </nav>
      {tab === "overview" && <Overview job={j} />}
      {tab === "assessment" &&
        (j.lifecycle.assessment.enabled ? (
          <FormBuilder key="assessment" job={j} kind="assessment" templates={jobTemplates} />
        ) : (
          <Empty text="The assessment is switched off in Job lifecycle." action={<Link className="st-btn" to={`/jobs/${j.id}/lifecycle`}>Open lifecycle</Link>} />
        ))}
      {tab === "task" && <FormBuilder key="task" job={j} kind="task" templates={jobTemplates} />}
      {tab === "lifecycle" && <LifecycleTab job={j} edit={draft.edit} />}
      {tab === "qc" && <QcJourneyTab job={j} edit={draft.edit} templates={jobTemplates} />}
      {tab === "application" && <ApplicationFlowTab job={j} edit={draft.edit} />}
      {tab === "taskflow" && <TaskFlowTab job={j} edit={draft.edit} />}
      {tab === "data" && <DataTab job={j} templates={jobTemplates} />}
      {tab === "people" && <PeopleTab job={j} />}
    </>
  );
}

export type EditJob = (patch: Omit<JobPatch, "rev">) => void;

/**
 * Local copy of the job that edits apply to instantly; a debounced PATCH saves them.
 * Saves are serialized and always send the latest server `rev`, so rapid toggles never 409 against ourselves.
 */
function useJobDraft(server: Job | undefined) {
  const qc = useQueryClient();
  const [job, setJob] = useState(server);
  const [state, setState] = useState<"" | "Saving…" | "Saved">("");
  const pending = useRef<Omit<JobPatch, "rev">>({});
  const rev = useRef(server?.rev ?? 0);
  const chain = useRef(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (server && Object.keys(pending.current).length === 0) {
      setJob(server);
      rev.current = server.rev;
    }
  }, [server]);

  const flush = () => {
    const patch = pending.current;
    pending.current = {};
    if (!job || Object.keys(patch).length === 0) return;
    setState("Saving…");
    chain.current = chain.current.then(async () => {
      try {
        const saved = await api.patchJob(job.id, { ...patch, rev: rev.current });
        rev.current = saved.rev;
        qc.setQueryData(keys.job(saved.id), saved);
        void qc.invalidateQueries({ queryKey: keys.checklist(saved.id) });
        setState("Saved");
      } catch (e) {
        const m = errorMessage(e);
        toast.error(m.title, { description: m.description });
        setState("");
        void qc.invalidateQueries({ queryKey: keys.job(job.id) });
      }
    });
  };

  const edit: EditJob = (patch) => {
    setJob((j) => (j ? { ...j, ...patch } : j));
    pending.current = { ...pending.current, ...patch };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  };

  return { job, state, edit, replace: (j: Job) => (setJob(j), (rev.current = j.rev)) };
}

function GoLive({ job, onChange }: { job: Job; onChange: (j: Job) => void }) {
  const qc = useQueryClient();
  const setStatus = useAction((status: Job["status"]) => api.patchJob(job.id, { rev: job.rev, status }), {
    success: (j) => (j.status === "live" ? "Job is live on Explore" : `Job ${j.status}`),
    invalidate: [keys.checklist(job.id), ["jobs"]]
  });
  const go = (status: Job["status"]) =>
    setStatus.mutate(status, {
      onSuccess: (j) => {
        qc.setQueryData(keys.job(j.id), j);
        onChange(j);
      }
    });
  return job.status === "live" ? (
    <button type="button" className="st-btn" disabled={setStatus.isPending} onClick={() => go("paused")}>
      Pause
    </button>
  ) : (
    <button type="button" className="st-btn st-btn-primary" disabled={setStatus.isPending} onClick={() => go("live")}>
      Go live
    </button>
  );
}

function Overview({ job }: { job: Job }) {
  const checklist = useChecklist(job.id);
  const s = job.stats;
  return (
    <div className="st-stack" style={{ gap: 16 }}>
      <div className="st-grid st-grid-4">
        <Tile label="Applicants" value={s.applicants} />
        <Tile label="Active contributors" value={s.active} />
        <Tile label="Waiting for QC" value={s.in_qc} />
        <Tile label="Accepted" value={`${s.accepted} / ${s.items}`} />
      </div>
      <div className="st-grid st-grid-2">
        <div className="st-card st-card-pad">
          <h3 style={{ marginBottom: 4 }}>Launch checklist</h3>
          <div className="st-small st-muted" style={{ marginBottom: 10 }}>
            The server runs the same checks on Go live, so nothing empty reaches contributors.
          </div>
          {checklist.isPending ? (
            <Loading rows={3} />
          ) : (
            checklist.data?.checks.map((c) => (
              <div key={c.key} className="st-row" style={{ padding: "6px 0" }}>
                {c.ok ? <Check size={16} color="var(--st-green)" /> : <CircleDashed size={16} color="var(--st-faint)" />}
                <span style={{ color: c.ok ? "var(--st-ink)" : "var(--st-muted)" }}>{c.label}</span>
              </div>
            ))
          )}
        </div>
        <div className="st-card st-card-pad">
          <h3 style={{ marginBottom: 12 }}>Contributor page</h3>
          <div className="st-row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
            <span className="st-badge accent">
              ₹{job.lifecycle.payment.rate_inr} / {humanize(job.lifecycle.payment.unit)}
            </span>
            <span className="st-badge">{job.est_minutes} min</span>
            <span className="st-badge">{job.location}</span>
          </div>
          {job.overview.map((sec) => (
            <div key={sec.title} style={{ marginBottom: 10 }}>
              <b>{sec.title}</b>
              <div className="st-small st-muted">{sec.body}</div>
            </div>
          ))}
          {job.requirements.length > 0 && (
            <ul className="st-small" style={{ paddingLeft: 18, margin: 0 }}>
              {job.requirements.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="st-card st-stat">
      <div className="st-stat-label">{label}</div>
      <div className="st-stat-num">{value}</div>
    </div>
  );
}

function DataTab({ job, templates }: { job: Job; templates: Template[] }) {
  const [state, setState] = useState("");
  const items = usePaged(keys.items(job.id, { state }), (cursor) => api.items(job.id, { state, cursor }));
  const fields = [...new Set(templates.flatMap((t) => t.item_fields))];
  const [text, setText] = useState("");
  const rows = parseRows(text);
  const importItems = useAction(() => api.importItems(job.id, rows), {
    invalidate: [["job", job.id]],
    success: (r) => `${r.inserted} items imported`
  });

  return (
    <div className="st-stack" style={{ gap: 16 }}>
      <div className="st-card st-card-pad">
        <div className="st-row-between" style={{ marginBottom: 10, flexWrap: "wrap" }}>
          <div>
            <h3>Import work items</h3>
            <div className="st-small st-muted">
              One JSON object per line. Columns for these templates: <span className="st-mono">{fields.join(", ") || "any"}</span>. Up to 1,000 per paste; bigger
              files go through a manifest URL processed by the import worker.
            </div>
          </div>
          <button
            type="button"
            className="st-btn st-btn-primary"
            disabled={rows.length === 0 || importItems.isPending}
            onClick={() => importItems.mutate(undefined, { onSuccess: () => setText("") })}
          >
            <Upload size={15} /> Import {rows.length || ""}
          </button>
        </div>
        <textarea
          className="st-textarea st-mono"
          style={{ minHeight: 110 }}
          placeholder={`{"audio_url": "/samples/sample.mp3", "params": {"language": "hi"}}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {text && rows.length === 0 && <div className="st-small" style={{ color: "var(--st-red)" }}>No valid JSON lines yet.</div>}
      </div>
      <div className="st-row">
        <select className="st-select" style={{ width: 200 }} value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter by state">
          <option value="">All states</option>
          {["ready", "in_progress", "in_qc", "in_review", "rework", "accepted"].map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </select>
      </div>
      <div className="st-card">
        <table className="st-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Payload</th>
              <th>State</th>
              <th>Attempts</th>
            </tr>
          </thead>
          <tbody>
            {items.items.map((w) => (
              <tr key={w.id}>
                <td>
                  {w.seq} {w.is_gold && <span className="st-badge accent">gold</span>}
                </td>
                <td className="st-mono st-muted" style={{ maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {JSON.stringify(w.payload)}
                </td>
                <td>
                  <StatusBadge status={w.state} />
                </td>
                <td>{w.attempt_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.isPending ? <Loading rows={3} /> : items.items.length === 0 && <div className="st-card-pad st-muted">No items.</div>}
        <MoreFooter shown={items.items.length} hasMore={Boolean(items.hasNextPage)} loading={items.isFetchingNextPage} onMore={items.more} />
      </div>
    </div>
  );
}

function parseRows(text: string): { payload: Record<string, unknown> }[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .flatMap((l) => {
      try {
        const v: unknown = JSON.parse(l);
        return v && typeof v === "object" && !Array.isArray(v) ? [{ payload: v as Record<string, unknown> }] : [];
      } catch {
        return [];
      }
    });
}

function PeopleTab({ job }: { job: Job }) {
  const [stage, setStage] = useState("");
  const list = usePaged(keys.enrollments(job.id, { stage }), (cursor) => api.enrollments(job.id, { stage, cursor }));
  return (
    <div className="st-stack">
      <select className="st-select" style={{ width: 220 }} value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Filter by stage">
        <option value="">All stages</option>
        {["assessment", "assessment_review", "offered", "active", "rejected", "removed"].map((s) => (
          <option key={s} value={s}>
            {humanize(s)}
          </option>
        ))}
      </select>
      <div className="st-card">
        <table className="st-table">
          <thead>
            <tr>
              <th>Contributor</th>
              <th>Stage</th>
              <th>Assessment</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((e) => (
              <tr key={e.id}>
                <td style={{ fontWeight: 500 }}>{e.user_name}</td>
                <td>
                  <StatusBadge status={e.stage} />
                </td>
                <td>{e.assessment_score == null ? "—" : `${e.assessment_score}%`}</td>
                <td className="st-muted">{dateTime(e.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.isPending ? <Loading rows={3} /> : list.items.length === 0 && <div className="st-card-pad st-muted">No one yet.</div>}
        <MoreFooter shown={list.items.length} hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onMore={list.more} />
      </div>
    </div>
  );
}
