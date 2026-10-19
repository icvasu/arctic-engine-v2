import { BLOCKS, CATEGORIES, QC_VIEW_LABEL } from "@arctic/ui/catalog.ts";
import { Empty, Field, Loading, Modal, MoreFooter, PageHead, StatusBadge, Switch } from "@arctic/ui/components.tsx";
import type { CategoryId, Lifecycle, Section } from "@arctic/ui/model.ts";
import { ArrowRight, Check, FolderPlus, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { keys, useAction, useLanguages, usePaged, useProject, useTemplates } from "../queries";

export function ProjectsPage() {
  const [q, setQ] = useState("");
  const [includeTest, setIncludeTest] = useState(false);
  const [open, setOpen] = useState(false);
  const list = usePaged(keys.projects({ q, includeTest }), (cursor) => api.projects({ q, include_test: includeTest, cursor }));

  return (
    <>
      <PageHead
        eyebrow="Work"
        title="Projects"
        sub="One project per client engagement. Jobs inside it carry templates, builders and the full lifecycle."
        action={
          <button type="button" className="st-btn st-btn-primary" onClick={() => setOpen(true)}>
            <FolderPlus size={16} /> New project
          </button>
        }
      />
      <div className="st-row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        <div className="st-row" style={{ position: "relative", flex: "1 1 260px", maxWidth: 360 }}>
          <Search size={15} style={{ position: "absolute", left: 11, color: "var(--st-muted)" }} />
          <input className="st-input" style={{ paddingLeft: 32 }} placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="st-row st-small st-muted">
          <Switch on={includeTest} onChange={setIncludeTest} label="Show test projects" /> Show test projects
        </label>
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.items.length === 0 ? (
        <Empty title="No projects yet" text="Create one per client engagement." />
      ) : (
        <div className="st-card">
          <table className="st-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Client</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link to={`/projects/${p.id}`} style={{ fontWeight: 600, color: "var(--st-ink)", textDecoration: "none" }}>
                      {p.name}
                    </Link>{" "}
                    {p.is_test && <span className="st-badge amber">test</span>}
                    {p.description && <div className="st-small st-muted">{p.description}</div>}
                  </td>
                  <td>{p.client}</td>
                  <td>
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="st-muted">{new Date(p.created_at).toLocaleDateString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <MoreFooter shown={list.items.length} hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onMore={list.more} />
        </div>
      )}
      {open && <NewProject onClose={() => setOpen(false)} />}
    </>
  );
}

function NewProject({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [v, setV] = useState({ name: "", client: "", description: "", is_test: false });
  const create = useAction(api.createProject, { invalidate: [["projects"]], success: "Project created" });
  return (
    <Modal title="New project" onClose={onClose}>
      <div className="st-modal-body">
        <Field label="Project name">
          <input className="st-input" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Tamil voice agent evaluation" />
        </Field>
        <Field label="Client">
          <input className="st-input" value={v.client} onChange={(e) => setV({ ...v, client: e.target.value })} />
        </Field>
        <Field label="Description">
          <textarea className="st-textarea" style={{ minHeight: 64 }} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </Field>
        <label className="st-row st-small">
          <Switch on={v.is_test} onChange={(is_test) => setV({ ...v, is_test })} label="Test project" />
          Test project: its jobs never appear to contributors
        </label>
      </div>
      <div className="st-modal-foot">
        <button type="button" className="st-btn st-btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="st-btn st-btn-primary"
          disabled={!v.name.trim() || create.isPending}
          onClick={() => create.mutate(v, { onSuccess: (p) => nav(`/projects/${p.id}`) })}
        >
          Create project
        </button>
      </div>
    </Modal>
  );
}

export function ProjectPage() {
  const { projectId = "" } = useParams();
  const project = useProject(projectId);
  const templates = useTemplates();
  const jobs = usePaged(keys.jobs({ projectId }), (cursor) => api.jobs({ project_id: projectId, cursor }));
  const [wizard, setWizard] = useState(false);
  if (project.isPending) return <Loading />;
  if (!project.data) return <Empty text="Project not found." />;
  const p = project.data;
  const tname = (id: string) => templates.data?.find((t) => t.id === id)?.name ?? id;

  return (
    <>
      <div className="st-crumbs">
        <Link to="/projects">Projects</Link>›<span>{p.name}</span>
      </div>
      <PageHead
        eyebrow={p.client || "Internal"}
        title={p.name}
        sub={
          <>
            {p.description} {p.is_test && <span className="st-badge amber">test project · hidden from contributors</span>}
          </>
        }
        action={
          <button type="button" className="st-btn st-btn-primary" onClick={() => setWizard(true)}>
            <Plus size={16} /> New job
          </button>
        }
      />
      {jobs.isPending ? (
        <Loading />
      ) : jobs.items.length === 0 ? (
        <Empty title="No jobs yet" text="A job is where you pick templates, build the assessment and task, and set the lifecycle." />
      ) : (
        <div className="st-card">
          <table className="st-table">
            <thead>
              <tr>
                <th>Job</th>
                <th>Templates</th>
                <th>Status</th>
                <th>Contributors</th>
                <th>Progress</th>
              </tr>
            </thead>
            <tbody>
              {jobs.items.map((j) => (
                <tr key={j.id}>
                  <td>
                    <Link to={`/jobs/${j.id}`} style={{ fontWeight: 600, color: "var(--st-ink)", textDecoration: "none" }}>
                      {j.title}
                    </Link>
                    <div className="st-small st-muted">{j.language}</div>
                  </td>
                  <td>
                    <div className="st-row" style={{ flexWrap: "wrap", gap: 4 }}>
                      {j.template_ids.map((t) => (
                        <span key={t} className="st-chip">
                          {tname(t)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={j.status} />
                  </td>
                  <td>{j.stats.active} active</td>
                  <td style={{ minWidth: 150 }}>
                    <div className="st-progress">
                      <span style={{ width: `${j.stats.items ? (j.stats.accepted / j.stats.items) * 100 : 0}%` }} />
                    </div>
                    <div className="st-small st-muted">
                      {j.stats.accepted} of {j.stats.items} accepted
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <MoreFooter shown={jobs.items.length} hasMore={Boolean(jobs.hasNextPage)} loading={jobs.isFetchingNextPage} onMore={jobs.more} />
        </div>
      )}
      {wizard && <CreateJobWizard projectId={p.id} onClose={() => setWizard(false)} />}
    </>
  );
}

// ── Create job: basics → templates → contributor page → review ─────────────

const STEPS = ["Basics", "Templates", "Contributor page", "Review"];

function CreateJobWizard({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const nav = useNavigate();
  const templates = useTemplates();
  const languages = useLanguages();
  const [step, setStep] = useState(0);
  const [cat, setCat] = useState<CategoryId>("voice");
  const [v, setV] = useState({
    title: "",
    summary: "",
    language: "hi",
    est_minutes: 10,
    location: "Remote",
    rate_inr: 25,
    unit: "task" as Lifecycle["payment"]["unit"],
    template_ids: [] as string[],
    overview: [
      { title: "What you'll do", body: "" },
      { title: "Who we're looking for", body: "" }
    ] as Section[],
    requirements: [""]
  });
  const create = useAction(api.createJob, { invalidate: [["jobs"]], success: "Job created. Next: build the assessment." });
  const picked = (templates.data ?? []).filter((t) => v.template_ids.includes(t.id));
  const overview = v.overview.filter((s) => s.title.trim() && s.body.trim());
  const ok = [
    v.title.trim().length > 2 && v.rate_inr > 0 && v.est_minutes > 0,
    v.template_ids.length > 0,
    overview.length > 0 && v.summary.trim().length > 0,
    true
  ];

  return (
    <Modal title="Create a job" onClose={onClose} wide>
      <div className="st-modal-head" style={{ paddingTop: 0 }}>
        <div className="st-steps">
          {STEPS.map((_, i) => (
            <span key={i} className={i <= step ? "on" : ""} />
          ))}
        </div>
        <div className="st-small st-muted" style={{ marginTop: 8 }}>
          Step {step + 1} of {STEPS.length} · {STEPS[step]}
        </div>
      </div>

      <div className="st-modal-body">
        {step === 0 && (
          <div className="st-grid st-grid-2">
            <Field label="Job title">
              <input className="st-input" autoFocus value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Tamil TTS naturalness rating" />
            </Field>
            <Field label="Language">
              <select className="st-select" value={v.language} onChange={(e) => setV({ ...v, language: e.target.value })}>
                {Object.entries(languages.data ?? { hi: "Hindi" }).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Pay (₹)" hint="Shown on Explore. A job cannot go live without pay.">
              <input className="st-input" type="number" min={1} value={v.rate_inr} onChange={(e) => setV({ ...v, rate_inr: Number(e.target.value) })} />
            </Field>
            <Field label="Per">
              <select className="st-select" value={v.unit} onChange={(e) => setV({ ...v, unit: e.target.value as typeof v.unit })}>
                <option value="task">Task</option>
                <option value="audio_minute">Audio minute</option>
                <option value="hour">Hour</option>
              </select>
            </Field>
            <Field label="Minutes per task (estimate)">
              <input className="st-input" type="number" min={1} value={v.est_minutes} onChange={(e) => setV({ ...v, est_minutes: Number(e.target.value) })} />
            </Field>
            <Field label="Location">
              <input className="st-input" value={v.location} onChange={(e) => setV({ ...v, location: e.target.value })} />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div style={{ display: "grid", gridTemplateColumns: "220px 1fr", gap: 18 }}>
            <div className="st-cat-list">
              {CATEGORIES.map((c) => {
                const n = picked.filter((t) => t.category === c.id).length;
                return (
                  <button key={c.id} type="button" className="st-cat" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
                    <c.icon size={18} style={{ marginTop: 2, color: "var(--st-accent)" }} />
                    <span>
                      <span style={{ fontWeight: 600, display: "block" }}>
                        {c.name} {n > 0 && <span className="st-badge solid">{n}</span>}
                      </span>
                      <span className="st-small st-muted">{c.blurb}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div>
              {templates.isPending ? (
                <Loading />
              ) : (
                <div className="st-grid st-grid-2">
                  {(templates.data ?? [])
                    .filter((t) => t.category === cat && t.active)
                    .map((t) => {
                      const on = v.template_ids.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          className="st-tpl"
                          aria-pressed={on}
                          onClick={() => setV({ ...v, template_ids: on ? v.template_ids.filter((x) => x !== t.id) : [...v.template_ids, t.id] })}
                        >
                          <span className="st-tpl-check">{on && <Check size={12} />}</span>
                          <span style={{ fontWeight: 600, paddingRight: 24 }}>{t.name}</span>
                          <span className="st-small st-muted">{t.description}</span>
                          <span className="st-row" style={{ flexWrap: "wrap", gap: 4 }}>
                            {t.blocks.map((b) => (
                              <span key={b} className="st-chip">
                                {BLOCKS[b]?.name ?? b}
                              </span>
                            ))}
                          </span>
                          <span className="st-mono st-muted">Metric · {t.metric}</span>
                        </button>
                      );
                    })}
                </div>
              )}
              <div className="st-small st-muted" style={{ marginTop: 12 }}>
                <Sparkles size={13} style={{ verticalAlign: -2 }} /> Pick one or more, across categories. Each template unlocks its blocks in both builders, its QC screens and its
                export formats.
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div style={{ maxWidth: 720 }}>
            <Field label="One-line pitch" hint="The first line contributors read on the card.">
              <input className="st-input" value={v.summary} onChange={(e) => setV({ ...v, summary: e.target.value })} placeholder="Correct machine transcripts of short Hindi calls. Flexible hours." />
            </Field>
            {v.overview.map((s, i) => (
              <div key={i} className="st-card st-card-pad" style={{ marginBottom: 10, padding: 14 }}>
                <div className="st-row" style={{ marginBottom: 8 }}>
                  <input
                    className="st-input"
                    style={{ fontWeight: 600 }}
                    value={s.title}
                    onChange={(e) => setV({ ...v, overview: v.overview.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })}
                  />
                  <button type="button" className="st-icon-btn" aria-label="Remove section" onClick={() => setV({ ...v, overview: v.overview.filter((_, j) => j !== i) })}>
                    <Trash2 size={15} />
                  </button>
                </div>
                <textarea
                  className="st-textarea"
                  style={{ minHeight: 70 }}
                  value={s.body}
                  onChange={(e) => setV({ ...v, overview: v.overview.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)) })}
                />
              </div>
            ))}
            <button type="button" className="st-btn st-btn-sm" onClick={() => setV({ ...v, overview: [...v.overview, { title: "New section", body: "" }] })}>
              <Plus size={14} /> Add section
            </button>
            <Field label="Requirements (one per line)">
              <textarea
                className="st-textarea"
                style={{ marginTop: 6 }}
                value={v.requirements.join("\n")}
                onChange={(e) => setV({ ...v, requirements: e.target.value.split("\n") })}
                placeholder={"Fluent Hindi reading and typing\nQuiet room and headphones"}
              />
            </Field>
          </div>
        )}

        {step === 3 && (
          <div className="st-grid st-grid-2">
            <div className="st-card st-card-pad">
              <div className="st-eyebrow">As contributors will see it</div>
              <h2>{v.title}</h2>
              <div className="st-row" style={{ margin: "8px 0 12px", flexWrap: "wrap" }}>
                <span className="st-badge accent">
                  ₹{v.rate_inr} / {v.unit.replace("_", " ")}
                </span>
                <span className="st-badge">{v.est_minutes} min per task</span>
                <span className="st-badge">{languages.data?.[v.language] ?? v.language}</span>
              </div>
              <p className="st-small" style={{ marginTop: 0 }}>
                {v.summary}
              </p>
              {overview.map((s) => (
                <div key={s.title} style={{ marginBottom: 10 }}>
                  <h3>{s.title}</h3>
                  <div className="st-small st-muted">{s.body}</div>
                </div>
              ))}
            </div>
            <div className="st-card st-card-pad">
              <div className="st-eyebrow">Powers unlocked</div>
              <p className="st-small">
                <b>Builder blocks:</b> {[...new Set(picked.flatMap((t) => t.blocks))].map((b) => BLOCKS[b]?.name ?? b).join(", ")}
              </p>
              <p className="st-small">
                <b>QC screens:</b> {[...new Set(picked.flatMap((t) => t.qc_views))].map((q) => QC_VIEW_LABEL[q]).join(", ")}
              </p>
              <p className="st-small">
                <b>Exports:</b> {[...new Set(picked.flatMap((t) => t.exports))].join(", ")}
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="st-modal-foot">
        <button type="button" className="st-btn st-btn-ghost" onClick={() => (step ? setStep(step - 1) : onClose())}>
          {step ? "Back" : "Cancel"}
        </button>
        {step < STEPS.length - 1 ? (
          <button type="button" className="st-btn st-btn-primary" disabled={!ok[step]} onClick={() => setStep(step + 1)}>
            Continue <ArrowRight size={15} />
          </button>
        ) : (
          <button
            type="button"
            className="st-btn st-btn-primary"
            disabled={create.isPending}
            onClick={() =>
              create.mutate(
                {
                  projectId,
                  body: {
                    title: v.title.trim(),
                    summary: v.summary.trim(),
                    language: v.language,
                    template_ids: v.template_ids,
                    est_minutes: v.est_minutes,
                    location: v.location,
                    overview,
                    requirements: v.requirements.map((r) => r.trim()).filter(Boolean),
                    payment: { rate_inr: v.rate_inr, unit: v.unit }
                  }
                },
                { onSuccess: (j) => nav(`/jobs/${j.id}/assessment`) }
              )
            }
          >
            Create job
          </button>
        )}
      </div>
    </Modal>
  );
}
