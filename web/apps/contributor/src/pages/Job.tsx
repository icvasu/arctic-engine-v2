import { BlockField, DISPLAY_ONLY, isAnswered } from "@arctic/ui/blocks.tsx";
import { APPLICATION_STEP_LABEL } from "@arctic/ui/catalog.ts";
import { Empty, Field, Loading, Stat } from "@arctic/ui/components.tsx";
import { errorMessage } from "@arctic/ui/http.ts";
import type { ApplicationStepType, Block, ExploreDetail, JobCard, Stage } from "@arctic/ui/model.ts";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Check, CircleCheck, Clock, IndianRupee, Sparkles, XCircle } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { fetchers, type AssessmentResult } from "../api";
import { MicCheck } from "../MicCheck";
import { JobFacts } from "./Explore";
import { useExploreJob, useLanguages, useMe, useMyAttempts, useRefreshMine } from "../queries";

const UPI_RE = /^[\w.-]{2,256}@[a-zA-Z]{2,64}$/;

const toastError = (e: unknown) => toast.error(errorMessage(e).title, { description: errorMessage(e).description });

export function JobPage() {
  const { jobId = "" } = useParams();
  const q = useExploreJob(jobId);
  if (q.isPending) return <Loading rows={8} />;
  if (q.isError || !q.data) return <Empty title="Job not available" text="It may have closed." action={<Link className="st-btn" to="/explore">Back to jobs</Link>} />;
  const { job, enrollment } = q.data;

  return (
    <div style={{ maxWidth: 820, margin: "0 auto" }}>
      <div className="st-crumbs">
        <Link to="/explore">Jobs</Link>›<span>{job.title}</span>
      </div>
      <h1>{job.title}</h1>
      <div style={{ margin: "10px 0 18px" }}>
        <JobFacts job={job} />
      </div>
      <Funnel job={job} stage={enrollment?.stage ?? null} />
      <StageBody detail={q.data} />
    </div>
  );
}

function Funnel({ job, stage }: { job: JobCard; stage: Stage | null }) {
  // Steps the job actually uses, in order. The server decides the stage; this only draws it.
  const steps = useMemo(() => {
    const has = (word: string) => job.steps_to_qualify.some((s) => s.toLowerCase().includes(word));
    return [
      { key: "apply", label: "Apply", stages: [] as Stage[] },
      ...(has("test") || has("assess") ? [{ key: "test", label: "Test", stages: ["assessment", "assessment_review"] as Stage[] }] : []),
      ...(has("offer") ? [{ key: "offer", label: "Offer", stages: ["offered"] as Stage[] }] : []),
      { key: "work", label: "Work & earn", stages: ["active"] as Stage[] }
    ];
  }, [job.steps_to_qualify]);
  const now = stage ? steps.findIndex((s) => s.stages.includes(stage)) : 0;
  if (stage === "rejected" || stage === "removed") return null;

  return (
    <ol className="st-funnel" aria-label="Your progress" style={{ listStyle: "none", padding: 0, margin: "0 0 22px" }}>
      {steps.map((s, i) => (
        <li key={s.key} className={`st-funnel-step${i < now ? " done" : i === now ? " now" : ""}`} aria-current={i === now ? "step" : undefined}>
          {i < now ? <CircleCheck size={18} /> : <span className={`st-flow-num${i === now ? " on" : ""}`}>{i + 1}</span>}
          {s.label}
          {i < steps.length - 1 && <span aria-hidden style={{ width: 28, height: 1, background: "var(--st-line)", margin: "0 6px" }} />}
        </li>
      ))}
    </ol>
  );
}

function StageBody({ detail }: { detail: ExploreDetail }) {
  const { job, enrollment, assessment } = detail;
  switch (enrollment?.stage) {
    case undefined:
      return <ApplicationForm detail={detail} />;
    case "assessment":
      return assessment ? <AssessmentRunner jobId={job.id} blocks={assessment.blocks} estMinutes={job.est_minutes} /> : <Notice icon={<Clock />} title="Test opening soon" text="The test for this job isn't published yet. We'll notify you." />;
    case "assessment_review":
      return <Notice icon={<Clock />} title="Your test is with our reviewers" text="Most tests are reviewed within a day. We'll notify you the moment it's done." />;
    case "offered":
      return <OfferCard job={job} score={enrollment.assessment_score} />;
    case "active":
      return <ActiveJob job={job} />;
    case "rejected":
      return (
        <Notice
          icon={<XCircle />}
          title="Not selected this time"
          text={`${enrollment.assessment_score != null ? `You scored ${enrollment.assessment_score}%. ` : ""}New jobs open every week, and many have different tests.`}
          action={<Link className="st-btn" to="/explore">Explore other jobs</Link>}
        />
      );
    case "removed":
      return <Notice icon={<XCircle />} title="You no longer have access to this job" text="Contact support if you think this is a mistake." />;
  }
}

function Notice({ icon, title, text, action }: { icon?: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="st-card st-card-pad st-row" style={{ alignItems: "flex-start", gap: 14 }}>
      <span style={{ color: "var(--st-accent)", flexShrink: 0 }}>{icon}</span>
      <div>
        <h3>{title}</h3>
        <div className="st-muted" style={{ marginTop: 4 }}>
          {text}
        </div>
        {action && <div style={{ marginTop: 14 }}>{action}</div>}
      </div>
    </div>
  );
}

// ── Apply ───────────────────────────────────────────────────────────────────

function ApplicationForm({ detail }: { detail: ExploreDetail }) {
  const { job, prefill } = detail;
  const langs = useLanguages();
  const refresh = useRefreshMine();
  const str = (k: string) => (typeof prefill[k] === "string" ? (prefill[k] as string) : "");
  // Initialised from the server's prefill (built from the profile), so nobody types their name twice (audit C9).
  const [v, setV] = useState<Record<string, string>>(() => ({ name: str("name"), city: str("city"), email: str("email"), upi_id: str("upi_id") }));
  const [languages, setLanguages] = useState<string[]>(() => {
    const known = Array.isArray(prefill.languages) ? (prefill.languages as string[]) : [];
    return known.length ? known : [job.language];
  });
  const [micOk, setMicOk] = useState(false);
  const [consent, setConsent] = useState(false);

  const steps = job.application_flow.filter((s) => s.enabled);
  const needs = (t: ApplicationStepType) => steps.some((s) => s.type === t);
  const ready = Boolean(v.name?.trim()) && (!needs("consent") || consent) && (!needs("device_check") || micOk) && (!needs("languages") || languages.length > 0);
  const apply = useMutation({
    mutationFn: () => fetchers.apply(job.id, { application: { ...v, consent }, languages, dialects: [] }),
    onSuccess: () => {
      toast.success("Application sent");
      refresh(job.id);
    },
    onError: toastError
  });

  const input = (k: string, label: string, ph = "", type = "text") => (
    <Field label={label}>
      <input className="st-input" type={type} value={v[k] ?? ""} placeholder={ph} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
    </Field>
  );
  const body: Record<ApplicationStepType, ReactNode> = {
    profile: (
      <>
        {input("name", "Full name")}
        {input("city", "City", "e.g. Lucknow")}
      </>
    ),
    languages: (
      <Field group label="Languages you speak fluently" hint="Pick all that apply. We use this to match you to more jobs.">
        <div className="st-row" style={{ flexWrap: "wrap", gap: 6 }}>
          {Object.entries(langs.data ?? {})
            .sort((a, b) => Number(languages.includes(b[0])) - Number(languages.includes(a[0])) || a[1].localeCompare(b[1]))
            .map(([code, name]) => {
              const on = languages.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  className={`st-badge${on ? " solid" : ""}`}
                  style={{ cursor: "pointer", textTransform: "none", letterSpacing: 0, fontSize: 13, padding: "4px 12px" }}
                  aria-pressed={on}
                  onClick={() => setLanguages(on ? languages.filter((l) => l !== code) : [...languages, code])}
                >
                  {on && <Check size={12} />} {name}
                </button>
              );
            })}
        </div>
      </Field>
    ),
    device_check: <MicCheck ok={micOk} onOk={() => setMicOk(true)} />,
    screening: (
      <Field label="Have you done transcription, recording or labelling work before?">
        <textarea className="st-textarea" style={{ minHeight: 70 }} value={v.experience ?? ""} onChange={(e) => setV({ ...v, experience: e.target.value })} />
      </Field>
    ),
    documents: input("upi_id", "UPI ID for payouts (optional now)", "name@bank"),
    consent: (
      <label className="st-row" style={{ alignItems: "flex-start", cursor: "pointer" }}>
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 4, width: 18, height: 18, accentColor: "var(--st-accent)" }} />
        <span className="st-small">I agree to the contributor terms. My work may be used to train AI models, and I'll follow the job's guidelines.</span>
      </label>
    )
  };

  return (
    <div className="st-card st-card-pad">
      {steps.map((s, i) => (
        <section key={s.id} style={{ marginBottom: 22 }}>
          <div className="st-row" style={{ marginBottom: 12 }}>
            <span className="st-flow-num">{i + 1}</span>
            <h3>{s.label || APPLICATION_STEP_LABEL[s.type]}</h3>
          </div>
          {body[s.type]}
        </section>
      ))}
      <div className="st-row-between" style={{ flexWrap: "wrap" }}>
        <span className="st-small st-muted">{ready ? "All set" : "Fill the steps above to continue"}</span>
        <button type="button" className="st-btn st-btn-primary st-btn-lg" disabled={!ready || apply.isPending} onClick={() => apply.mutate()}>
          {apply.isPending ? "Sending…" : "Submit application"} <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}

// ── Assessment ──────────────────────────────────────────────────────────────

function AssessmentRunner({ jobId, blocks, estMinutes }: { jobId: string; blocks: Block[]; estMinutes: number }) {
  const key = `arctic.assessment.${jobId}`;
  const refresh = useRefreshMine();
  const [answers, setAnswers] = useState<Record<string, unknown>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    } catch {
      return {};
    }
  });
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [result, setResult] = useState<AssessmentResult | null>(null);

  // Visible autosave (audit C11): a dropped connection or closed tab never loses answers.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(key, JSON.stringify(answers));
        setSavedAt(Date.now());
      } catch {
        /* storage full or blocked: answers stay in memory */
      }
    }, 600);
    return () => clearTimeout(t);
  }, [answers, key]);

  // Blocks that need an answer (display-only blocks like instructions count as answered).
  const required = blocks.filter((b) => b.required && !DISPLAY_ONLY.has(b.type));
  const done = required.filter((b) => isAnswered(b, answers[b.id])).length;
  const submit = useMutation({
    mutationFn: () => fetchers.submitAssessment(jobId, answers),
    onSuccess: (r) => {
      localStorage.removeItem(key);
      setResult(r);
    },
    onError: toastError
  });

  if (result) return <AssessmentResultCard result={result} onContinue={() => refresh(jobId)} />;

  return (
    <div className="st-card st-card-pad">
      <div className="st-row-between" style={{ marginBottom: 6, flexWrap: "wrap" }}>
        <span className="st-small st-muted">About {estMinutes} minutes</span>
        <span className="st-small st-muted" aria-live="polite">
          {savedAt ? (
            <>
              <Check size={12} style={{ verticalAlign: -1 }} /> Progress saved
            </>
          ) : (
            "Answers save as you go"
          )}
        </span>
      </div>
      <div className="st-progress" style={{ marginBottom: 22 }} role="progressbar" aria-valuenow={done} aria-valuemax={required.length} aria-label="Questions answered">
        <span style={{ width: `${required.length ? (done / required.length) * 100 : 100}%` }} />
      </div>
      <div className="st-stack" style={{ gap: 26 }}>
        {blocks.map((b) => (
          <BlockField key={b.id} block={b} value={answers[b.id]} onChange={(val) => setAnswers((a) => ({ ...a, [b.id]: val }))} />
        ))}
      </div>
      <div className="st-row-between" style={{ marginTop: 26, flexWrap: "wrap" }}>
        <span className="st-small st-muted">
          {done}/{required.length} required answered
        </span>
        <button type="button" className="st-btn st-btn-primary st-btn-lg" disabled={done < required.length || submit.isPending} onClick={() => submit.mutate()}>
          {submit.isPending ? "Submitting…" : "Submit test"}
        </button>
      </div>
    </div>
  );
}

function AssessmentResultCard({ result, onContinue }: { result: AssessmentResult; onContinue: () => void }) {
  const { passed, score, enrollment } = result;
  if (passed === null)
    return <Notice icon={<Clock />} title="Submitted for review" text="A reviewer will grade your test, usually within a day. We'll let you know." action={<button className="st-btn" onClick={onContinue}>Done</button>} />;
  if (passed)
    return (
      <Notice
        icon={<Sparkles />}
        title={`You passed${score != null ? ` with ${score}%` : ""}`}
        text={enrollment.stage === "offered" ? "Your offer is ready. Review it and add your UPI ID to start earning." : "You can start working right away."}
        action={
          <button className="st-btn st-btn-primary" onClick={onContinue}>
            Continue <ArrowRight size={15} />
          </button>
        }
      />
    );
  const retry = enrollment.stage === "assessment";
  return (
    <Notice
      icon={<XCircle />}
      title={`You scored ${score ?? 0}%`}
      text={retry ? "That's below the pass mark, but you have another attempt. Review the guidelines and try again." : "That's below the pass mark for this job. Other jobs have different tests."}
      action={
        retry ? (
          <button className="st-btn st-btn-primary" onClick={onContinue}>
            Try again
          </button>
        ) : (
          <Link className="st-btn" to="/explore">
            Explore other jobs
          </Link>
        )
      }
    />
  );
}

// ── Offer & work ────────────────────────────────────────────────────────────

function OfferCard({ job, score }: { job: JobCard; score: number | null }) {
  const me = useMe();
  const refresh = useRefreshMine();
  const [upi, setUpi] = useState("");
  useEffect(() => setUpi(me.data?.upi_id ?? ""), [me.data?.upi_id]);
  const valid = UPI_RE.test(upi.trim());
  const accept = useMutation({
    mutationFn: () => fetchers.acceptOffer(job.id, upi.trim()),
    onSuccess: () => {
      toast.success("Welcome aboard", { description: "Your first task is ready." });
      refresh(job.id);
    },
    onError: toastError
  });

  return (
    <div className="st-card st-card-pad st-next">
      <div className="st-eyebrow">
        <Sparkles size={12} style={{ verticalAlign: -1 }} /> Offer{score != null ? ` · you scored ${score}%` : ""}
      </div>
      <h2>{job.title}</h2>
      <div className="st-row" style={{ gap: 18, margin: "12px 0 18px", flexWrap: "wrap" }}>
        <span className="st-row" style={{ gap: 4, fontWeight: 600, color: "var(--st-accent)" }}>
          <IndianRupee size={15} />
          {job.pay.label}
        </span>
        <span className="st-muted">Paid to UPI after QC accepts your work</span>
      </div>
      <Field label="UPI ID for payouts" hint="Payments go here. You can change it later in your profile.">
        <input className="st-input" placeholder="name@bank" value={upi} onChange={(e) => setUpi(e.target.value)} aria-invalid={upi !== "" && !valid} />
      </Field>
      {upi !== "" && !valid && (
        <div className="st-small" style={{ color: "var(--st-red)", marginTop: -8, marginBottom: 12 }}>
          That doesn't look like a UPI ID (for example, priya@okaxis).
        </div>
      )}
      <button type="button" className="st-btn st-btn-primary st-btn-lg" disabled={!valid || accept.isPending} onClick={() => accept.mutate()}>
        {accept.isPending ? "Accepting…" : "Accept offer"}
      </button>
    </div>
  );
}

function ActiveJob({ job }: { job: JobCard }) {
  const nav = useNavigate();
  const attempts = useMyAttempts();
  const mine = (attempts.data?.pages.flatMap((p) => p.items) ?? []).filter((a) => a.attempt.job_id === job.id && a.attempt.kind === "task");
  const rework = mine.filter((a) => a.attempt.state === "rework");
  const [empty, setEmpty] = useState(false);
  const claim = useMutation({
    mutationFn: () => fetchers.claim(job.id),
    onSuccess: (item) => (item ? nav(`/tasks/${item.id}`) : setEmpty(true)),
    onError: toastError
  });

  return (
    <div className="st-stack" style={{ gap: 16 }}>
      <div className="st-grid st-grid-3">
        <Stat label="Submitted" value={mine.length} />
        <Stat label="Accepted" value={mine.filter((a) => a.attempt.state === "accepted").length} />
        <Stat label="In review" value={mine.filter((a) => a.attempt.state === "submitted").length} />
      </div>
      {rework.length > 0 && (
        <div className="st-card st-card-pad" style={{ background: "var(--st-amber-soft)", borderColor: "#e4d5b0" }}>
          <b>{rework.length} item(s) sent back for a fix.</b> They open first when you start.
        </div>
      )}
      {empty ? (
        <Notice icon={<Check />} title="You've done every task available right now" text="New items arrive regularly. Check back soon or try another job." action={<Link className="st-btn" to="/explore">Explore jobs</Link>} />
      ) : (
        <div>
          <button type="button" className="st-btn st-btn-primary st-btn-lg" disabled={claim.isPending} onClick={() => claim.mutate()}>
            {claim.isPending ? "Finding your next task…" : "Start next task"} <ArrowRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
