import { BlockField, isAnswered } from "@arctic/ui/blocks.tsx";
import { Empty, Loading, Modal } from "@arctic/ui/components.tsx";
import { duration, humanize } from "@arctic/ui/format.ts";
import { errorMessage } from "@arctic/ui/http.ts";
import type { ItemView } from "@arctic/ui/model.ts";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Check, Lock } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { fetchers } from "../api";
import { useExploreJob, useItem, useLanguageName, useRefreshMine } from "../queries";

const AUTOSAVE_MS = 800;

export function TaskPage() {
  const { itemId = "" } = useParams();
  const q = useItem(itemId);
  if (q.isPending) return <Loading rows={8} />;
  if (q.isError || !q.data)
    return <Empty title="This task isn't available" text="Its time may have run out, or it was reassigned." action={<Link className="st-btn" to="/tasks">Back to my tasks</Link>} />;
  // Remount per item so answers and timers never leak from the previous task.
  return <Runner key={itemId} view={q.data} />;
}

function Runner({ view }: { view: ItemView }) {
  const { item, blocks, draft, last_feedback } = view;
  const nav = useNavigate();
  const refresh = useRefreshMine();
  const langName = useLanguageName();
  // The job's task flow decides which steps show; defaults apply until it loads.
  const flow = useExploreJob(item.job_id).data?.job.task_flow;
  const on = (step: string) => flow?.steps.some((s) => s.type === step && s.enabled) ?? step !== "warmup";
  const autosave = flow?.autosave ?? true;
  const shortcuts = flow?.shortcuts ?? true;
  const [answers, setAnswers] = useState<Record<string, unknown>>(draft?.answers ?? {});
  const [saved, setSaved] = useState<{ at: number } | "saving" | "error" | null>(draft ? { at: Date.parse(draft.created_at) } : null);
  const [checking, setChecking] = useState(false);
  const dirty = useRef(false);

  // Debounced server autosave: a closed tab or dead phone battery loses at most 0.8 s of work.
  useEffect(() => {
    if (!dirty.current || !autosave) return;
    const t = setTimeout(() => {
      setSaved("saving");
      fetchers.saveDraft(item.id, answers).then(
        () => setSaved({ at: Date.now() }),
        () => setSaved("error")
      );
    }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [answers, item.id, autosave]);

  const change = (id: string, v: unknown) => {
    dirty.current = true;
    setAnswers((a) => ({ ...a, [id]: v }));
  };

  const guide = on("guidelines") ? blocks.find((b) => b.type === "instructions") : undefined;
  const work = blocks.filter((b) => b !== guide);
  const missing = work.filter((b) => !isAnswered(b, answers[b.id]));
  const params = (item.payload.params ?? null) as Record<string, unknown> | null;

  const submit = useMutation({
    mutationFn: async () => {
      const r = await fetchers.submit(item.id, answers);
      const next = await fetchers.claim(item.job_id).catch(() => null);
      return { r, next };
    },
    onSuccess: ({ r, next }) => {
      refresh(item.job_id);
      setChecking(false);
      toast.success(`Task #${item.seq} submitted`, {
        description: [r.expected_review_minutes != null && `Review expected in ~${duration(r.expected_review_minutes * 60)}`, next ? "Next task loaded" : "That was the last one for now"]
          .filter(Boolean)
          .join(" · ")
      });
      nav(next ? `/tasks/${next.id}` : `/jobs/${item.job_id}`, { replace: true });
    },
    onError: (e) => toast.error(errorMessage(e).title, { description: errorMessage(e).description })
  });

  const trySubmit = useCallback(() => {
    if (missing.length || submit.isPending) return;
    if (on("self_check")) setChecking(true);
    else submit.mutate();
  }, [missing.length, submit, flow]); // `on` derives from `flow`

  useEffect(() => {
    if (!shortcuts) return;
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        trySubmit();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [trySubmit, shortcuts]);

  return (
    <div style={{ maxWidth: 900, margin: "0 auto" }}>
      <div className="st-crumbs">
        <Link to={`/jobs/${item.job_id}`}>Job</Link>›<span>Task #{item.seq}</span>
      </div>
      <div className="st-row-between" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        <h1>Task #{item.seq}</h1>
        <span className="st-small st-muted" aria-live="polite">
          <SaveState saved={saved} />
          {shortcuts && <span className="st-hide-mobile"> · ⌘/Ctrl+Enter to submit</span>}
        </span>
      </div>

      {last_feedback && on("feedback") && (
        <div className="st-card st-card-pad" style={{ marginBottom: 14, background: "var(--st-amber-soft)", borderColor: "#e4d5b0" }} role="status">
          <b>Sent back for a fix.</b> {last_feedback.reasons.join(", ")}
          {last_feedback.comment && <div style={{ marginTop: 4 }}>“{last_feedback.comment}”</div>}
        </div>
      )}

      {params && Object.keys(params).length > 0 && (
        <div className="st-card st-card-pad" style={{ marginBottom: 14 }}>
          <div className="st-eyebrow">
            <Lock size={11} style={{ verticalAlign: -1 }} /> Set by the project
          </div>
          <div className="st-params">
            {Object.entries(params).map(([k, v]) => (
              <span key={k} className="st-chip" title="Fixed for this task">
                <span className="st-muted">{humanize(k)}:</span> {k === "language" ? langName(String(v)) : String(v)}
              </span>
            ))}
          </div>
        </div>
      )}

      {guide && (
        <details className="st-card st-card-pad" style={{ marginBottom: 14 }} open={item.seq <= 1}>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>{guide.label || "Guidelines"}</summary>
          <div className="st-q-help" style={{ marginTop: 10, marginBottom: 0 }}>
            {guide.help}
          </div>
        </details>
      )}

      <div className="st-card st-card-pad">
        <div className="st-stack" style={{ gap: 26 }}>
          {work.map((b) => (
            <BlockField key={b.id} block={b} payload={item.payload} value={answers[b.id]} onChange={(v) => change(b.id, v)} />
          ))}
        </div>
        <div className="st-row-between" style={{ marginTop: 26, flexWrap: "wrap" }}>
          <span className="st-small st-muted">{missing.length ? `${missing.length} required left` : "Ready to submit"}</span>
          <button type="button" className="st-btn st-btn-primary st-btn-lg" disabled={missing.length > 0 || submit.isPending} onClick={trySubmit}>
            {submit.isPending ? "Submitting…" : "Submit"} <ArrowRight size={16} />
          </button>
        </div>
      </div>

      {checking && (
        <Modal title="Quick check before you submit" onClose={() => setChecking(false)}>
          <SelfCheck pending={submit.isPending} onCancel={() => setChecking(false)} onConfirm={() => submit.mutate()} />
        </Modal>
      )}
    </div>
  );
}

function SelfCheck({ pending, onCancel, onConfirm }: { pending: boolean; onCancel: () => void; onConfirm: () => void }) {
  const items = ["I followed the guidelines", "I checked my answer once", "I listened to or watched the whole clip"];
  const [ticked, setTicked] = useState<string[]>([]);
  return (
    <>
      <div className="st-modal-body st-stack" style={{ gap: 10 }}>
        {items.map((c) => (
          <label key={c} className="st-row" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              style={{ width: 18, height: 18, accentColor: "var(--st-accent)" }}
              checked={ticked.includes(c)}
              onChange={(e) => setTicked(e.target.checked ? [...ticked, c] : ticked.filter((x) => x !== c))}
            />
            {c}
          </label>
        ))}
      </div>
      <div className="st-modal-foot">
        <button type="button" className="st-btn st-btn-ghost" onClick={onCancel}>
          Keep editing
        </button>
        <button type="button" className="st-btn st-btn-primary" disabled={ticked.length < items.length || pending} onClick={onConfirm}>
          {pending ? "Submitting…" : "Submit and next"}
        </button>
      </div>
    </>
  );
}

function SaveState({ saved }: { saved: { at: number } | "saving" | "error" | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, []);
  if (saved === null) return <>Autosave on</>;
  if (saved === "saving") return <>Saving…</>;
  if (saved === "error") return <span style={{ color: "var(--st-red)" }}>Not saved, retrying on your next change</span>;
  const ago = Math.max(0, Math.round((Date.now() - saved.at) / 1000));
  return (
    <>
      <Check size={12} style={{ verticalAlign: -1 }} /> Saved · {ago < 5 ? "just now" : `${duration(ago)} ago`}
    </>
  );
}
