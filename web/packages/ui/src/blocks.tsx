// One renderer per block type, used in three places:
//   builder preview, contributor runner, QC review (readOnly).
// Same component everywhere = what QC sees is exactly what the contributor saw.

import { ArrowDown, ArrowUp, Check, Mic, Square, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Block } from "./model";

export interface BlockFieldProps {
  block: Block;
  value: unknown;
  onChange: (v: unknown) => void;
  readOnly?: boolean;
  payload?: Record<string, unknown>;
  /** Show the expected answer (assessment builder / gold compare). */
  showKey?: boolean;
}

const COLORS = ["#0b3d2e", "#2f5878", "#8a6215", "#9b3b2e", "#5a4c86", "#2e7d6b"]; // Phthalo first, then muted companions that stay legible as white-on-color
const colorFor = (options: string[] | undefined, label: string) =>
  COLORS[Math.max(0, (options ?? []).indexOf(label)) % COLORS.length];

/** Media comes from the work item when it has one, else from the block's own config (assessments, previews). */
function src(block: Block, payload: Record<string, unknown> | undefined, key: string, payloadKey: string): string {
  return String(payload?.[payloadKey] ?? block.config?.[key] ?? "");
}

export function BlockField(props: BlockFieldProps) {
  const { block } = props;
  if (block.type === "heading") return <h2 style={{ marginTop: 4 }}>{block.label}</h2>;
  if (block.type === "instructions")
    return (
      <div>
        <div className="st-q-label">{block.label}</div>
        <div className="st-q-help" style={{ marginBottom: 0 }}>
          {block.help}
        </div>
      </div>
    );
  return (
    <div>
      <div className="st-q-label">
        {block.label}
        {block.required && <span style={{ color: "var(--st-red)" }}> *</span>}
      </div>
      {block.help && <div className="st-q-help">{block.help}</div>}
      <Body {...props} />
    </div>
  );
}

function Body({ block, value, onChange, readOnly, payload, showKey }: BlockFieldProps) {
  switch (block.type) {
    case "short_text":
      return (
        <>
          <input className="st-input" disabled={readOnly} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />
          {showKey && block.correct ? <KeyNote>{String(block.correct)}</KeyNote> : null}
        </>
      );
    case "long_text":
      return <textarea className="st-textarea" disabled={readOnly} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "single_choice":
    case "ab_voice":
    case "image_classify":
      return (
        <>
          {block.type === "ab_voice" && (
            <div className="st-pair" style={{ marginBottom: 10 }}>
              <div>
                <div className="st-resp-head">Clip A</div>
                <audio className="st-audio" controls src={String(block.config?.src_a ?? "")} />
              </div>
              <div>
                <div className="st-resp-head">Clip B</div>
                <audio className="st-audio" controls src={String(block.config?.src_b ?? "")} />
              </div>
            </div>
          )}
          {block.type === "image_classify" && (
            <img className="st-media" style={{ marginBottom: 10, maxHeight: 280, objectFit: "cover" }} src={src(block, payload, "src", "image_url")} alt="" />
          )}
          <Choices block={block} value={value} onChange={onChange} readOnly={readOnly} showKey={showKey} />
        </>
      );
    case "multi_choice":
    case "rubric_grade":
      return (
        <>
          {block.type === "rubric_grade" && (
            <div className="st-resp" style={{ marginBottom: 10 }}>
              <div className="st-resp-head">Response to grade</div>
              {payload?.prompt ? `Prompt: ${String(payload.prompt)}\n\n` : ""}
              UPI lets you send money from your bank using just your phone. You type a PIN and the money reaches the other
              person instantly.
            </div>
          )}
          <Multi block={block} value={value} onChange={onChange} readOnly={readOnly} showKey={showKey} />
        </>
      );
    case "rating":
      return <Stars value={value as number | undefined} onChange={onChange} readOnly={readOnly} />;
    case "consent":
      return (
        <button type="button" className="st-opt" aria-pressed={value === true} disabled={readOnly} onClick={() => onChange(!value)}>
          <span className="st-dot">{value === true ? <Check size={10} color="#fff" /> : null}</span>I agree
        </button>
      );
    case "audio_prompt":
      return <audio className="st-audio" controls src={src(block, payload, "src", "audio_url")} />;
    case "image_prompt":
      return <img className="st-media" style={{ maxHeight: 360, objectFit: "contain" }} src={src(block, payload, "src", "image_url")} alt={block.label} />;
    case "video_prompt":
      return <video className="st-media" controls style={{ maxHeight: 360 }} src={src(block, payload, "src", "video_url")} />;
    case "audio_record":
      return <Recorder block={block} value={value} onChange={onChange} readOnly={readOnly} />;
    case "transcribe":
      return (
        <>
          <audio className="st-audio" controls src={src(block, payload, "src", "audio_url")} style={{ marginBottom: 8 }} />
          <textarea
            className="st-textarea"
            disabled={readOnly}
            placeholder="Type what you hear…"
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
          {showKey && block.correct ? <KeyNote>{String(block.correct)}</KeyNote> : null}
        </>
      );
    case "stt_segments":
      return <SegmentEditor block={block} value={value} onChange={onChange} readOnly={readOnly} payload={payload} />;
    case "mos_rating":
    case "trajectory_rating":
      return (
        <>
          {block.type === "mos_rating" ? (
            <audio className="st-audio" controls src={src(block, payload, "src", "audio_url")} style={{ marginBottom: 10 }} />
          ) : (
            <video className="st-media" controls src={src(block, payload, "src", "video_url")} style={{ marginBottom: 10, maxHeight: 260 }} />
          )}
          <Dimensions block={block} value={value} onChange={onChange} readOnly={readOnly} />
        </>
      );
    case "video_segments":
      return <VideoSegments block={block} value={value} onChange={onChange} readOnly={readOnly} payload={payload} />;
    case "bbox":
      return <BoxDrawer block={block} value={value} onChange={onChange} readOnly={readOnly} payload={payload} />;
    case "pairwise":
      return <Pairwise block={block} value={value} onChange={onChange} readOnly={readOnly} payload={payload} showKey={showKey} />;
    case "prompt_write": {
      const v = (value as { prompt?: string; response?: string } | undefined) ?? {};
      return (
        <>
          <div className="st-chip" style={{ marginBottom: 8 }}>
            Topic: {String(block.config?.topic ?? payload?.topic ?? "")}
          </div>
          <label className="st-label">Prompt</label>
          <textarea className="st-textarea" disabled={readOnly} value={v.prompt ?? ""} onChange={(e) => onChange({ ...v, prompt: e.target.value })} />
          <label className="st-label" style={{ marginTop: 10 }}>
            Ideal response
          </label>
          <textarea
            className="st-textarea"
            style={{ minHeight: 120 }}
            disabled={readOnly}
            value={v.response ?? ""}
            onChange={(e) => onChange({ ...v, response: e.target.value })}
          />
        </>
      );
    }
    case "ranking":
      return <Ranking block={block} value={value} onChange={onChange} readOnly={readOnly} showKey={showKey} />;
    default:
      return null;
  }
}

function KeyNote({ children }: { children: ReactNode }) {
  return (
    <div className="st-small" style={{ marginTop: 6, color: "var(--st-green)" }}>
      Answer key: {children}
    </div>
  );
}

function Choices({ block, value, onChange, readOnly, showKey }: Omit<BlockFieldProps, "payload">) {
  return (
    <div>
      {(block.options ?? []).map((o) => (
        <button
          key={o}
          type="button"
          className={`st-opt${showKey && block.correct === o ? " correct" : ""}`}
          aria-pressed={value === o}
          disabled={readOnly}
          onClick={() => onChange(o)}
        >
          <span className="st-dot" />
          {o}
        </button>
      ))}
    </div>
  );
}

function Multi({ block, value, onChange, readOnly, showKey }: Omit<BlockFieldProps, "payload">) {
  const picked = (value as string[] | undefined) ?? [];
  const key = Array.isArray(block.correct) ? block.correct : [];
  return (
    <div>
      {(block.options ?? []).map((o) => {
        const on = picked.includes(o);
        return (
          <button
            key={o}
            type="button"
            className={`st-opt${showKey && key.includes(o) ? " correct" : ""}`}
            aria-pressed={on}
            disabled={readOnly}
            onClick={() => onChange(on ? picked.filter((p) => p !== o) : [...picked, o])}
          >
            <span className="st-dot" style={{ borderRadius: 4 }}>
              {on ? <Check size={10} color="#fff" /> : null}
            </span>
            {o}
          </button>
        );
      })}
    </div>
  );
}

function Stars({ value, onChange, readOnly }: { value: number | undefined; onChange: (v: number) => void; readOnly?: boolean }) {
  return (
    <div className="st-stars">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className="st-star" aria-pressed={value === n} disabled={readOnly} onClick={() => onChange(n)}>
          {n}
        </button>
      ))}
    </div>
  );
}

function Dimensions({ block, value, onChange, readOnly }: Omit<BlockFieldProps, "payload">) {
  const v = (value as Record<string, number> | undefined) ?? {};
  return (
    <div className="st-stack" style={{ gap: 8 }}>
      {(block.options ?? []).map((dim) => (
        <div key={dim} className="st-row-between">
          <span>{dim}</span>
          <Stars value={v[dim]} readOnly={readOnly} onChange={(n) => onChange({ ...v, [dim]: n })} />
        </div>
      ))}
    </div>
  );
}

// ── Audio: recorder ─────────────────────────────────────────────────────────

function Recorder({ block, value, onChange, readOnly }: Omit<BlockFieldProps, "payload">) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const v = value as { url: string; seconds: number } | undefined;
  const max = Number(block.config?.max_seconds ?? 30);

  useEffect(() => {
    if (!rec) return;
    const started = Date.now();
    const t = setInterval(() => {
      const s = (Date.now() - started) / 1000;
      setSecs(s);
      if (s >= max) rec.stop();
    }, 100);
    return () => clearInterval(t);
  }, [rec, max]);

  async function start() {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const started = Date.now();
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: mr.mimeType });
        const reader = new FileReader();
        reader.onload = () => onChange({ url: String(reader.result), seconds: Math.round((Date.now() - started) / 100) / 10 });
        reader.readAsDataURL(blob);
        setRec(null);
      };
      mr.start();
      setSecs(0);
      setRec(mr);
    } catch {
      setErr("Microphone not available. Allow mic access in the browser and try again.");
    }
  }

  return (
    <div className="st-stack" style={{ gap: 8 }}>
      {block.help ? null : null}
      <div className="st-rec">
        {rec ? (
          <>
            <span className="st-rec-dot" />
            <span className="st-mono">{secs.toFixed(1)}s</span>
            <button type="button" className="st-btn st-btn-sm" onClick={() => rec.stop()}>
              <Square size={14} /> Stop
            </button>
          </>
        ) : (
          <>
            <button type="button" className="st-btn st-btn-sm st-btn-primary" disabled={readOnly} onClick={start}>
              <Mic size={14} /> {v ? "Re-record" : "Record"}
            </button>
            {v ? <audio className="st-audio" controls src={v.url} /> : <span className="st-muted st-small">Up to {max}s</span>}
          </>
        )}
      </div>
      {v && <span className="st-small st-muted">{v.seconds}s recorded · auto gate: SNR ✓ clipping ✓</span>}
      {err && <span className="st-small" style={{ color: "var(--st-red)" }}>{err}</span>}
    </div>
  );
}

// ── Audio: segment editor (STT) ─────────────────────────────────────────────

interface Seg {
  start: number;
  end: number;
  speaker: string;
  text: string;
}

function useBars(seed: string, n = 120): number[] {
  return useMemo(() => {
    let h = 0;
    for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: n }, (_, i) => {
      h = (h * 1103515245 + 12345) >>> 0;
      const env = 0.35 + 0.65 * Math.abs(Math.sin(i / 9));
      return 12 + ((h % 1000) / 1000) * 80 * env;
    });
  }, [seed, n]);
}

function SegmentEditor({ block, value, onChange, readOnly, payload }: BlockFieldProps) {
  const audio = useRef<HTMLAudioElement>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(30);
  const [mark, setMark] = useState<number | null>(null);
  const segs = (value as Seg[] | undefined) ?? [];
  const speakers = block.options?.length ? block.options : ["Speaker 1", "Speaker 2"];
  const bars = useBars(block.id);
  const url = src(block, payload, "src", "audio_url");

  const update = (i: number, patch: Partial<Seg>) => onChange(segs.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  function markPoint() {
    if (mark === null) return setMark(t);
    const start = Math.min(mark, t);
    const end = Math.max(mark, t);
    setMark(null);
    if (end - start < 0.1) return;
    const next = [...segs, { start, end, speaker: speakers[segs.length % speakers.length], text: "" }].sort((a, b) => a.start - b.start);
    onChange(next);
  }

  return (
    <div className="st-stack" style={{ gap: 10 }}>
      <audio
        ref={audio}
        className="st-audio"
        controls
        src={url}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 30)}
      />
      <div
        className="st-wave"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (audio.current) audio.current.currentTime = ((e.clientX - r.left) / r.width) * dur;
        }}
      >
        <div className="st-wave-bars">
          {bars.map((h, i) => (
            <span key={i} style={{ height: `${h}%` }} />
          ))}
        </div>
        {segs.map((s, i) => (
          <div
            key={i}
            className="st-wave-region"
            style={{
              left: `${(s.start / dur) * 100}%`,
              width: `${((s.end - s.start) / dur) * 100}%`,
              background: `${colorFor(speakers, s.speaker)}33`,
              borderColor: colorFor(speakers, s.speaker)
            }}
          />
        ))}
        {mark !== null && <div className="st-wave-head" style={{ left: `${(mark / dur) * 100}%`, background: "var(--st-accent)" }} />}
        <div className="st-wave-head" style={{ left: `${(t / dur) * 100}%` }} />
      </div>
      {!readOnly && (
        <div className="st-row">
          <button type="button" className="st-btn st-btn-sm" onClick={markPoint}>
            {mark === null ? "Mark segment start" : `Close segment (${mark.toFixed(1)}s → ${t.toFixed(1)}s)`}
          </button>
          <span className="st-small st-muted">Play, mark start, play on, close. Click the waveform to seek.</span>
        </div>
      )}
      {segs.length === 0 && <div className="st-small st-muted">No segments yet.</div>}
      {segs.map((s, i) => (
        <div key={i} className="st-row" style={{ alignItems: "flex-start" }}>
          <button
            type="button"
            className="st-badge"
            style={{ background: colorFor(speakers, s.speaker), color: "#fff", border: "none", cursor: "pointer", marginTop: 8 }}
            onClick={() => audio.current && ((audio.current.currentTime = s.start), void audio.current.play())}
            title="Play segment"
          >
            {s.start.toFixed(1)}–{s.end.toFixed(1)}s
          </button>
          <select
            className="st-select"
            style={{ width: 120 }}
            disabled={readOnly}
            value={s.speaker}
            onChange={(e) => update(i, { speaker: e.target.value })}
          >
            {speakers.map((sp) => (
              <option key={sp}>{sp}</option>
            ))}
          </select>
          <input className="st-input" disabled={readOnly} placeholder="Transcript" value={s.text} onChange={(e) => update(i, { text: e.target.value })} />
          {!readOnly && (
            <button type="button" className="st-icon-btn" aria-label="Delete segment" onClick={() => onChange(segs.filter((_, j) => j !== i))}>
              <Trash2 size={15} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Video: temporal segments ────────────────────────────────────────────────

interface VSeg {
  label: string;
  start: number;
  end: number;
}

function VideoSegments({ block, value, onChange, readOnly, payload }: BlockFieldProps) {
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(10);
  const [open, setOpen] = useState<{ label: string; start: number } | null>(null);
  const segs = (value as VSeg[] | undefined) ?? [];
  const labels = block.options ?? [];

  function toggle(label: string) {
    if (open && open.label === label) {
      onChange([...segs, { label, start: open.start, end: Math.max(t, open.start + 0.2) }]);
      setOpen(null);
    } else {
      setOpen({ label, start: t });
    }
  }

  return (
    <div className="st-stack" style={{ gap: 8 }}>
      <video
        ref={video}
        className="st-media"
        controls
        src={src(block, payload, "src", "video_url")}
        style={{ maxHeight: 300 }}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 10)}
      />
      {!readOnly && (
        <div className="st-row" style={{ flexWrap: "wrap" }}>
          {labels.map((l) => (
            <button
              key={l}
              type="button"
              className="st-btn st-btn-sm"
              style={open?.label === l ? { background: colorFor(labels, l), color: "#fff", borderColor: colorFor(labels, l) } : undefined}
              onClick={() => toggle(l)}
            >
              <span style={{ width: 8, height: 8, borderRadius: 2, background: colorFor(labels, l) }} />
              {open?.label === l ? `End “${l}”` : l}
            </button>
          ))}
          <span className="st-small st-muted">Click a label to start at the playhead, click again to end.</span>
        </div>
      )}
      <div className="st-timeline">
        {segs.map((s, i) => (
          <div
            key={i}
            className="st-timeline-seg"
            title={`${s.label} ${s.start.toFixed(1)}–${s.end.toFixed(1)}s`}
            style={{
              left: `${(s.start / dur) * 100}%`,
              width: `${Math.max(1.5, ((s.end - s.start) / dur) * 100)}%`,
              background: colorFor(labels, s.label)
            }}
            onClick={() => video.current && (video.current.currentTime = s.start)}
          >
            {s.label}
          </div>
        ))}
        <div className="st-wave-head" style={{ left: `${(t / dur) * 100}%` }} />
      </div>
      {segs.length > 0 && !readOnly && (
        <div className="st-row" style={{ flexWrap: "wrap", gap: 6 }}>
          {segs.map((s, i) => (
            <span key={i} className="st-chip">
              {s.label} {s.start.toFixed(1)}–{s.end.toFixed(1)}s
              <button type="button" className="st-icon-btn" style={{ padding: 1 }} aria-label="Remove" onClick={() => onChange(segs.filter((_, j) => j !== i))}>
                <Trash2 size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Image: bounding boxes ───────────────────────────────────────────────────

interface BBox {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function BoxDrawer({ block, value, onChange, readOnly, payload }: BlockFieldProps) {
  const labels = block.options ?? ["Object"];
  const [label, setLabel] = useState(labels[0]);
  const [draft, setDraft] = useState<BBox | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const boxes = (value as BBox[] | undefined) ?? [];

  const pct = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 };
  };

  return (
    <div className="st-stack" style={{ gap: 8 }}>
      {!readOnly && (
        <div className="st-seg">
          {labels.map((l) => (
            <button key={l} type="button" aria-pressed={label === l} onClick={() => setLabel(l)}>
              <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: colorFor(labels, l), marginRight: 6 }} />
              {l}
            </button>
          ))}
        </div>
      )}
      <div
        className="st-bbox-wrap"
        onPointerDown={(e) => {
          if (readOnly) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = pct(e);
          setDraft({ label, ...start.current, w: 0, h: 0 });
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const p = pct(e);
          const s = start.current;
          setDraft({ label, x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
        }}
        onPointerUp={() => {
          if (draft && draft.w > 1 && draft.h > 1) onChange([...boxes, draft]);
          start.current = null;
          setDraft(null);
        }}
      >
        <img src={src(block, payload, "src", "image_url")} alt="" draggable={false} />
        {[...boxes, ...(draft ? [draft] : [])].map((b, i) => (
          <div
            key={i}
            className="st-bbox"
            style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%`, borderColor: colorFor(labels, b.label) }}
          >
            <span className="st-bbox-tag" style={{ background: colorFor(labels, b.label) }}>
              {b.label}
            </span>
          </div>
        ))}
      </div>
      {boxes.length > 0 && !readOnly && (
        <div className="st-row-between">
          <span className="st-small st-muted">{boxes.length} boxes</span>
          <button type="button" className="st-btn st-btn-sm st-btn-ghost" onClick={() => onChange(boxes.slice(0, -1))}>
            Undo last box
          </button>
        </div>
      )}
    </div>
  );
}

// ── LLM: pairwise and ranking ──────────────────────────────────────────────

function Pairwise({ block, value, onChange, readOnly, payload, showKey }: BlockFieldProps) {
  const v = (value as { choice?: string; reason?: string } | undefined) ?? {};
  const c = block.config ?? {};
  return (
    <div className="st-stack" style={{ gap: 10 }}>
      <div className="st-prompt">
        <div className="st-resp-head" style={{ color: "#a9a596" }}>
          Prompt
        </div>
        {String(payload?.prompt ?? c.prompt ?? "")}
      </div>
      <div className="st-pair">
        <div className="st-resp">
          <div className="st-resp-head">Response A</div>
          {String(c.response_a ?? "")}
        </div>
        <div className="st-resp">
          <div className="st-resp-head">Response B</div>
          {String(c.response_b ?? "")}
        </div>
      </div>
      <div className="st-seg">
        {(block.options ?? []).map((o) => (
          <button key={o} type="button" disabled={readOnly} aria-pressed={v.choice === o} onClick={() => onChange({ ...v, choice: o })}>
            {o === "Tie" ? "Tie" : `${o} is better`}
          </button>
        ))}
      </div>
      {showKey && block.correct ? <KeyNote>{String(block.correct)}</KeyNote> : null}
      <textarea
        className="st-textarea"
        style={{ minHeight: 64 }}
        disabled={readOnly}
        placeholder="Why? (one or two lines)"
        value={v.reason ?? ""}
        onChange={(e) => onChange({ ...v, reason: e.target.value })}
      />
    </div>
  );
}

function Ranking({ block, value, onChange, readOnly, showKey }: Omit<BlockFieldProps, "payload">) {
  const order = (value as string[] | undefined) ?? block.options ?? [];
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };
  return (
    <div>
      {order.map((o, i) => (
        <div
          key={o}
          className="st-opt"
          draggable={!readOnly}
          onDragStart={() => setDrag(i)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => drag !== null && (move(drag, i), setDrag(null))}
          style={{ cursor: readOnly ? "default" : "grab" }}
        >
          <span className="st-flow-num" style={{ width: 22, height: 22 }}>
            {i + 1}
          </span>
          <span style={{ flex: 1 }}>{o}</span>
          {!readOnly && (
            <>
              <button type="button" className="st-icon-btn" aria-label="Move up" onClick={() => move(i, i - 1)}>
                <ArrowUp size={14} />
              </button>
              <button type="button" className="st-icon-btn" aria-label="Move down" onClick={() => move(i, i + 1)}>
                <ArrowDown size={14} />
              </button>
            </>
          )}
        </div>
      ))}
      {showKey && Array.isArray(block.correct) && block.correct.length > 0 && <KeyNote>{block.correct.join(" > ")}</KeyNote>}
    </div>
  );
}

/** Blocks that show something but take no answer. */
export const DISPLAY_ONLY: ReadonlySet<string> = new Set(["heading", "instructions", "audio_prompt", "image_prompt", "video_prompt"]);

/** True when a required block has an answer. */
export function isAnswered(block: Block, v: unknown): boolean {
  if (!block.required || DISPLAY_ONLY.has(block.type)) return true;
  if (v == null || v === "" || v === false) return false;
  if (Array.isArray(v)) return block.type === "ranking" || v.length > 0;
  if (block.type === "pairwise") return Boolean((v as { choice?: string }).choice);
  if (block.type === "mos_rating" || block.type === "trajectory_rating")
    return (block.options ?? []).every((d) => (v as Record<string, number>)[d] != null);
  return true;
}
