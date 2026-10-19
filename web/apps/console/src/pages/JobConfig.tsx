import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ClipboardCheck,
  FileSignature,
  Hammer,
  IndianRupee,
  ShieldCheck,
  UserPlus,
  X,
  type LucideIcon
} from "lucide-react";
import { QC_VIEW_LABEL, qcViewsFor } from "@arctic/ui/catalog.ts";
import { Seg, Switch } from "@arctic/ui/components.tsx";
import type { Decision, Distribution, FlowStep, Job, Lifecycle, Template } from "@arctic/ui/model.ts";
import { useState } from "react";
import type { EditJob } from "./Job";

function Setting({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="st-setting">
      <div>
        <div className="st-setting-title">{title}</div>
        {help && <div className="st-setting-help">{help}</div>}
      </div>
      {children}
    </div>
  );
}

function Num({ value, onChange, min = 0, max, suffix }: { value: number; onChange: (n: number) => void; min?: number; max?: number; suffix?: string }) {
  return (
    <span className="st-row" style={{ gap: 6 }}>
      <input
        className="st-input"
        style={{ width: 86, textAlign: "right" }}
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {suffix && <span className="st-small st-muted">{suffix}</span>}
    </span>
  );
}

// ── Job lifecycle ──────────────────────────────────────────────────────────

type Stage = "application" | "assessment" | "offer" | "tasks" | "qc" | "payment";
const STAGES: { id: Stage; label: string; icon: LucideIcon }[] = [
  { id: "application", label: "Application", icon: UserPlus },
  { id: "assessment", label: "Assessment", icon: ClipboardCheck },
  { id: "offer", label: "Offer", icon: FileSignature },
  { id: "tasks", label: "Tasks", icon: Hammer },
  { id: "qc", label: "QC", icon: ShieldCheck },
  { id: "payment", label: "Payment", icon: IndianRupee }
];

export function LifecycleTab({ job, edit: save }: { job: Job; edit: EditJob }) {
  const [sel, setSel] = useState<Stage>("tasks");
  const lc = job.lifecycle;
  const set = <K extends keyof Lifecycle>(k: K, p: Partial<Lifecycle[K]>) => save({ lifecycle: { ...lc, [k]: { ...lc[k], ...p } } });

  const on: Record<Stage, boolean> = {
    application: true,
    assessment: lc.assessment.enabled,
    offer: lc.offer.enabled,
    tasks: true,
    qc: lc.qc.layers.length > 0,
    payment: lc.payment.enabled
  };
  const summary: Record<Stage, string> = {
    application: `${job.application_flow.filter((s) => s.enabled).length} steps`,
    assessment: lc.assessment.enabled ? `Pass ≥ ${lc.assessment.pass_score}%` : "Skipped",
    offer: lc.offer.enabled ? (lc.offer.auto_send ? "Auto-send" : "Manual") : "Skipped",
    tasks: lc.tasks.distribution === "consensus" ? `Consensus ×${lc.tasks.consensus_k}` : lc.tasks.distribution === "open" ? "Open to all" : "Exclusive",
    qc: lc.qc.layers.length ? `${lc.qc.layers.map((l) => (l === "qc" ? "QC" : "Reviewer")).join(" → ")} · ${lc.qc.sample_rate}%` : "No QC",
    payment: lc.payment.enabled ? `₹${lc.payment.rate_inr}/${lc.payment.unit.replace("_", " ")}` : "Unpaid"
  };

  return (
    <div className="st-stack" style={{ gap: 16 }}>
      <div className="st-card st-card-pad">
        <div className="st-row-between" style={{ marginBottom: 12 }}>
          <h3>How a contributor moves through this job</h3>
          <span className="st-small st-muted">Click a stage to configure it</span>
        </div>
        <div className="st-pipe">
          {STAGES.map((s, i) => (
            <div key={s.id} style={{ display: "flex" }}>
              {i > 0 && (
                <div className="st-pipe-arrow">
                  <ChevronRight size={18} />
                </div>
              )}
              <button type="button" className={`st-pipe-node${on[s.id] ? "" : " off"}`} aria-pressed={sel === s.id} onClick={() => setSel(s.id)}>
                <span className="st-pipe-icon">
                  <s.icon size={16} />
                </span>
                <b>{s.label}</b>
                <span className="st-small st-muted">{summary[s.id]}</span>
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="st-card st-card-pad" style={{ maxWidth: 820 }}>
        {sel === "application" && (
          <Setting title="Application" help="Always on. Steps are configured in the Application flow tab.">
            <span className="st-badge green">Always on</span>
          </Setting>
        )}
        {sel === "assessment" && (
          <>
            <Setting title="Require an assessment" help="Contributors must pass before they see paid tasks.">
              <Switch on={lc.assessment.enabled} onChange={(v) => set("assessment", { enabled: v })} />
            </Setting>
            {lc.assessment.enabled && (
              <>
                <Setting title="Pass score" help="Auto-graded blocks decide pass/fail instantly.">
                  <Num value={lc.assessment.pass_score} max={100} suffix="%" onChange={(n) => set("assessment", { pass_score: n })} />
                </Setting>
                <Setting title="Attempts allowed">
                  <Num value={lc.assessment.max_attempts} min={1} onChange={(n) => set("assessment", { max_attempts: n })} />
                </Setting>
                <Setting title="Human review of assessments" help="Send every attempt to QC instead of auto-deciding (use for recordings).">
                  <Switch on={lc.assessment.manual_review} onChange={(v) => set("assessment", { manual_review: v })} />
                </Setting>
              </>
            )}
          </>
        )}
        {sel === "offer" && (
          <>
            <Setting title="Send an offer" help="Contributor accepts terms before starting work.">
              <Switch on={lc.offer.enabled} onChange={(v) => set("offer", { enabled: v })} />
            </Setting>
            {lc.offer.enabled && (
              <>
                <Setting title="Send automatically on pass">
                  <Switch on={lc.offer.auto_send} onChange={(v) => set("offer", { auto_send: v })} />
                </Setting>
                <div className="st-field" style={{ marginTop: 12 }}>
                  <label className="st-label">Offer terms</label>
                  <textarea className="st-textarea" value={lc.offer.terms} onChange={(e) => set("offer", { terms: e.target.value })} />
                </div>
              </>
            )}
          </>
        )}
        {sel === "tasks" && (
          <>
            <Setting title="Distribution" help="Exclusive: one person per item. Open: anyone eligible. Consensus: k people per item, answers merged.">
              <Seg<Distribution>
                value={lc.tasks.distribution}
                options={[
                  ["exclusive", "Exclusive"],
                  ["open", "Open to all"],
                  ["consensus", "Consensus"]
                ]}
                onChange={(v) => set("tasks", { distribution: v })}
              />
            </Setting>
            {lc.tasks.distribution === "consensus" && (
              <Setting title="People per item (k)">
                <Num value={lc.tasks.consensus_k} min={2} onChange={(n) => set("tasks", { consensus_k: n })} />
              </Setting>
            )}
            <Setting title="Claim timeout" help="An untouched claimed item returns to the queue after this.">
              <Num value={lc.tasks.claim_ttl_hours} min={1} suffix="hours" onChange={(n) => set("tasks", { claim_ttl_hours: n })} />
            </Setting>
            <Setting title="Daily cap per contributor">
              <Num value={lc.tasks.daily_cap} min={1} suffix="items" onChange={(n) => set("tasks", { daily_cap: n })} />
            </Setting>
            <Setting title="Hidden gold rate" help="Share of items that are secret test items, scored automatically to keep trust scores honest.">
              <Num value={lc.tasks.gold_rate} max={50} suffix="%" onChange={(n) => set("tasks", { gold_rate: n })} />
            </Setting>
          </>
        )}
        {sel === "qc" && (
          <>
            <Setting title="External QC layer" help="First check by the QC vendor team.">
              <Switch
                on={lc.qc.layers.includes("qc")}
                onChange={(v) => set("qc", { layers: v ? ["qc", ...lc.qc.layers.filter((l) => l !== "qc")] : lc.qc.layers.filter((l) => l !== "qc") })}
              />
            </Setting>
            <Setting title="Internal reviewer layer" help="Second check by our own reviewers, after QC accepts.">
              <Switch
                on={lc.qc.layers.includes("reviewer")}
                onChange={(v) => set("qc", { layers: v ? [...lc.qc.layers.filter((l) => l !== "reviewer"), "reviewer"] : lc.qc.layers.filter((l) => l !== "reviewer") })}
              />
            </Setting>
            <Setting title="Sample rate" help="100% reviews everything. Lower it once trust scores are stable to cut QC cost.">
              <Num value={lc.qc.sample_rate} max={100} suffix="%" onChange={(n) => set("qc", { sample_rate: n })} />
            </Setting>
            <Setting title="Automatic checks first" help="Audio gates, schema checks and gold scoring run before a human sees it.">
              <Switch on={lc.qc.auto_checks} onChange={(v) => set("qc", { auto_checks: v })} />
            </Setting>
          </>
        )}
        {sel === "payment" && (
          <>
            <Setting title="Paid job">
              <Switch on={lc.payment.enabled} onChange={(v) => set("payment", { enabled: v })} />
            </Setting>
            {lc.payment.enabled && (
              <>
                <Setting title="Pay unit">
                  <Seg
                    value={lc.payment.unit}
                    options={[
                      ["task", "Per task"],
                      ["audio_minute", "Per audio minute"],
                      ["hour", "Per hour"]
                    ]}
                    onChange={(v) => set("payment", { unit: v })}
                  />
                </Setting>
                <Setting title="Rate">
                  <Num value={lc.payment.rate_inr} suffix="₹" onChange={(n) => set("payment", { rate_inr: n })} />
                </Setting>
                <Setting title="Release" help="On accept: money is approved the moment the last QC layer accepts. Weekly: finance approves in a batch.">
                  <Seg
                    value={lc.payment.release}
                    options={[
                      ["on_accept", "On accept"],
                      ["weekly", "Weekly batch"]
                    ]}
                    onChange={(v) => set("payment", { release: v })}
                  />
                </Setting>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── QC journey ─────────────────────────────────────────────────────────────

const DECISIONS: { id: Decision; label: string; help: string }[] = [
  { id: "accept", label: "Accept", help: "Moves to the next layer, or to payment." },
  { id: "rework", label: "Send for rework", help: "Back to the same contributor with comments." },
  { id: "reject", label: "Reject", help: "Item goes back to the pool; contributor can't take it again." },
  { id: "escalate", label: "Escalate", help: "Skips to the internal reviewer." }
];

export function QcJourneyTab({ job, edit: save, templates }: { job: Job; edit: EditJob; templates: Template[] }) {
  const q = job.qc_journey;
  const set = (p: Partial<typeof q>) => save({ qc_journey: { ...q, ...p } });
  const [reason, setReason] = useState("");
  const [rubric, setRubric] = useState("");
  const allViews = qcViewsFor(templates);

  return (
    <div className="st-grid st-grid-2" style={{ alignItems: "start" }}>
      <div className="st-stack">
        <div className="st-card st-card-pad">
          <h3 style={{ marginBottom: 6 }}>Decisions QC can take</h3>
          {DECISIONS.map((d) => (
            <Setting key={d.id} title={d.label} help={d.help}>
              <Switch
                on={q.decisions.includes(d.id)}
                onChange={(v) => set({ decisions: v ? [...q.decisions, d.id] : q.decisions.filter((x) => x !== d.id) })}
              />
            </Setting>
          ))}
        </div>
        <div className="st-card st-card-pad">
          <h3 style={{ marginBottom: 4 }}>Screens on the QC page</h3>
          <div className="st-small st-muted" style={{ marginBottom: 6 }}>
            Offered by this job's templates.
          </div>
          {allViews.map((v) => (
            <Setting key={v} title={QC_VIEW_LABEL[v]}>
              <Switch on={q.views.includes(v)} onChange={(on) => set({ views: on ? [...q.views, v] : q.views.filter((x) => x !== v) })} />
            </Setting>
          ))}
        </div>
        <div className="st-card st-card-pad">
          <Setting title="Blind review" help="Hide contributor name and history from QC.">
            <Switch on={q.blind} onChange={(v) => set({ blind: v })} />
          </Setting>
          <Setting title="Comment required on reject / rework">
            <Switch on={q.comment_on_reject} onChange={(v) => set({ comment_on_reject: v })} />
          </Setting>
        </div>
      </div>

      <div className="st-stack">
        <div className="st-card st-card-pad">
          <h3 style={{ marginBottom: 10 }}>Reason chips</h3>
          <div className="st-row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            {q.reasons.map((r) => (
              <span key={r} className="st-chip">
                {r}
                <button type="button" className="st-icon-btn" style={{ padding: 1 }} aria-label={`Remove ${r}`} onClick={() => set({ reasons: q.reasons.filter((x) => x !== r) })}>
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
          <form
            className="st-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim()) set({ reasons: [...q.reasons, reason.trim()] });
              setReason("");
            }}
          >
            <input className="st-input" placeholder="Add a reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button className="st-btn">Add</button>
          </form>
        </div>
        <div className="st-card st-card-pad">
          <h3 style={{ marginBottom: 10 }}>Rubric (1–5 each)</h3>
          {q.rubric.map((r) => (
            <div key={r.id} className="st-row-between" style={{ padding: "6px 0" }}>
              {r.label}
              <button type="button" className="st-icon-btn" aria-label={`Remove ${r.label}`} onClick={() => set({ rubric: q.rubric.filter((x) => x.id !== r.id) })}>
                <X size={14} />
              </button>
            </div>
          ))}
          <form
            className="st-row"
            style={{ marginTop: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (rubric.trim()) set({ rubric: [...q.rubric, { id: rubric.trim().toLowerCase().replace(/\s+/g, "_"), label: rubric.trim() }] });
              setRubric("");
            }}
          >
            <input className="st-input" placeholder="Add a dimension" value={rubric} onChange={(e) => setRubric(e.target.value)} />
            <button className="st-btn">Add</button>
          </form>
        </div>
        <div className="st-card st-card-pad">
          <div className="st-eyebrow">Live preview · QC decision bar</div>
          <div className="st-row" style={{ flexWrap: "wrap", marginBottom: 10 }}>
            {q.reasons.map((r) => (
              <span key={r} className="st-chip">
                {r}
              </span>
            ))}
          </div>
          <div className="st-row" style={{ flexWrap: "wrap" }}>
            {q.decisions.includes("accept") && <span className="st-btn st-btn-green st-btn-sm">Accept</span>}
            {q.decisions.includes("rework") && <span className="st-btn st-btn-amber st-btn-sm">Rework</span>}
            {q.decisions.includes("reject") && <span className="st-btn st-btn-red st-btn-sm">Reject</span>}
            {q.decisions.includes("escalate") && <span className="st-btn st-btn-sm">Escalate</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Application flow & task flow ───────────────────────────────────────────

function StepList<T extends string>({ steps, onChange, locked = [] }: { steps: FlowStep<T>[]; onChange: (s: FlowStep<T>[]) => void; locked?: T[] }) {
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  let n = 0;
  return (
    <div>
      {steps.map((s, i) => (
        <div key={s.id} className={`st-flow-step${s.enabled ? "" : " off"}`}>
          <span className={`st-flow-num${s.enabled ? " on" : ""}`}>{s.enabled ? ++n : "–"}</span>
          <input
            className="st-input"
            style={{ border: "none", padding: 4, fontWeight: 600, background: "transparent" }}
            value={s.label}
            onChange={(e) => onChange(steps.map((x) => (x.id === s.id ? { ...x, label: e.target.value } : x)))}
          />
          <button type="button" className="st-icon-btn" aria-label="Move up" onClick={() => move(i, -1)}>
            <ArrowUp size={14} />
          </button>
          <button type="button" className="st-icon-btn" aria-label="Move down" onClick={() => move(i, 1)}>
            <ArrowDown size={14} />
          </button>
          {locked.includes(s.type) ? (
            <span className="st-badge">Required</span>
          ) : (
            <Switch on={s.enabled} label={s.label} onChange={(v) => onChange(steps.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)))} />
          )}
        </div>
      ))}
    </div>
  );
}

function Phone({ title, steps }: { title: string; steps: string[] }) {
  return (
    <div className="st-phone">
      <div className="st-phone-screen">
        <div className="st-eyebrow">Contributor view</div>
        <h3 style={{ marginBottom: 14 }}>{title}</h3>
        {steps.map((s, i) => (
          <div key={s + i} className="st-row" style={{ padding: "10px 0", borderBottom: "1px solid var(--st-line-2)" }}>
            <span className={`st-flow-num${i === 0 ? " on" : ""}`}>
              {i + 1}
            </span>
            <span style={{ fontWeight: i === 0 ? 600 : 400 }}>{s}</span>
          </div>
        ))}
        <button type="button" className="st-btn st-btn-primary" style={{ width: "100%", justifyContent: "center", marginTop: 18 }}>
          Start
        </button>
      </div>
    </div>
  );
}

export function ApplicationFlowTab({ job, edit: save }: { job: Job; edit: EditJob }) {
  const lc = job.lifecycle;
  const tail = [lc.assessment.enabled && "Assessment", lc.offer.enabled && "Offer", "Start tasks"].filter(Boolean) as string[];
  return (
    <div className="st-grid st-grid-2" style={{ alignItems: "start" }}>
      <div className="st-card st-card-pad">
        <h3 style={{ marginBottom: 4 }}>Application steps</h3>
        <div className="st-small st-muted" style={{ marginBottom: 14 }}>
          What we collect before the assessment. Reorder, rename or switch off.
        </div>
        <StepList steps={job.application_flow} locked={["profile", "consent"]} onChange={(s) => save({ application_flow: s })} />
      </div>
      <Phone title={job.title} steps={[...job.application_flow.filter((s) => s.enabled).map((s) => s.label), ...tail]} />
    </div>
  );
}

export function TaskFlowTab({ job, edit: save }: { job: Job; edit: EditJob }) {
  const tf = job.task_flow;
  return (
    <div className="st-grid st-grid-2" style={{ alignItems: "start" }}>
      <div className="st-stack">
        <div className="st-card st-card-pad">
          <h3 style={{ marginBottom: 4 }}>Task steps</h3>
          <div className="st-small st-muted" style={{ marginBottom: 14 }}>
            What a contributor goes through for every item.
          </div>
          <StepList steps={tf.steps} locked={["work"]} onChange={(s) => save({ task_flow: { ...tf, steps: s } })} />
        </div>
        <div className="st-card st-card-pad">
          <Setting title="Autosave drafts" help="Every change is saved; closing the tab loses nothing.">
            <Switch on={tf.autosave} onChange={(v) => save({ task_flow: { ...tf, autosave: v } })} />
          </Setting>
          <Setting title="Keyboard shortcuts" help="Ctrl/⌘ + Enter submits.">
            <Switch on={tf.shortcuts} onChange={(v) => save({ task_flow: { ...tf, shortcuts: v } })} />
          </Setting>
          <Setting title="Time limit per item" help="0 = no limit.">
            <Num value={tf.time_limit_min} suffix="min" onChange={(n) => save({ task_flow: { ...tf, time_limit_min: n } })} />
          </Setting>
        </div>
      </div>
      <Phone title="Item #12" steps={tf.steps.filter((s) => s.enabled).map((s) => s.label)} />
    </div>
  );
}
