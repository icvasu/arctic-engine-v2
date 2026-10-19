import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BlockField } from "@arctic/ui/blocks.tsx";
import { BLOCKS, makeBlock, newBlockId, paletteFor } from "@arctic/ui/catalog.ts";
import { Loading, Switch } from "@arctic/ui/components.tsx";
import { errorMessage } from "@arctic/ui/http.ts";
import type { Block, BlockType, Form, Job, Template } from "@arctic/ui/model.ts";
import { Copy, Eye, GripVertical, PenSquare, Plus, Rocket, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../api";
import { keys, useAction } from "../queries";

// Drag ids: palette items are "new:<type>", canvas blocks use their block id, the canvas itself is "canvas".
const NEW = "new:";
const CANVAS = "canvas";

export function FormBuilder({ job, kind, templates }: { job: Job; kind: Form["kind"]; templates: Template[] }) {
  const form = useQuery({ queryKey: keys.form(job.id, kind), queryFn: () => api.form(job.id, kind) });
  if (form.isPending) return <Loading rows={6} />;
  if (!form.data) return null;
  return <Builder job={job} form={form.data} templates={templates} />;
}

function Builder({ job, form, templates }: { job: Job; form: Form; templates: Template[] }) {
  const qc = useQueryClient();
  const [blocks, setBlocks] = useState<Block[]>(form.blocks);
  const [saved, setSaved] = useState<"saved" | "saving" | "dirty">("saved");
  const [sel, setSel] = useState<string | null>(form.blocks[0]?.id ?? null);
  const [active, setActive] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [preview, setPreview] = useState(false);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const isAssessment = form.kind === "assessment";
  const first = useRef(true);
  const publish = useAction(() => api.publishForm(job.id, form.kind), {
    invalidate: [keys.checklist(job.id)],
    success: (f) => `${isAssessment ? "Assessment" : "Task"} published as v${f.version}. New attempts use it; in-flight ones keep theirs.`
  });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Autosave (debounced PUT). The server validates every block type against the job's templates.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved("dirty");
    const t = setTimeout(async () => {
      setSaved("saving");
      try {
        qc.setQueryData(keys.form(job.id, form.kind), await api.saveForm(job.id, form.kind, blocks));
        setSaved("saved");
      } catch (e) {
        const m = errorMessage(e);
        toast.error(m.title, { description: m.description });
        setSaved("dirty");
      }
    }, 600);
    return () => clearTimeout(t);
  }, [blocks, job.id, form.kind, qc]);

  const add = (type: BlockType, at = blocks.length) => {
    const b = makeBlock(type);
    setBlocks((bs) => [...bs.slice(0, at), b, ...bs.slice(at)]);
    setSel(b.id);
  };

  /** Where a drop lands: before or after the hovered block, depending on which half the pointer is in. */
  const dropTarget = ({ active: a, over }: DragOverEvent | DragEndEvent) => {
    if (!over) return null;
    const dragged = a.rect.current.translated;
    const after = Boolean(dragged) && dragged!.top + dragged!.height / 2 > over.rect.top + over.rect.height / 2;
    return { id: String(over.id), after };
  };

  const onStart = (e: DragStartEvent) => setActive(String(e.active.id));
  const onOver = (e: DragOverEvent) => setDrop(dropTarget(e));
  const onEnd = (e: DragEndEvent) => {
    setActive(null);
    setDrop(null);
    const t = dropTarget(e);
    if (!t) return;
    const id = String(e.active.id);
    if (id.startsWith(NEW)) {
      const i = blocks.findIndex((b) => b.id === t.id);
      return add(id.slice(NEW.length) as BlockType, t.id === CANVAS || i < 0 ? blocks.length : i + (t.after ? 1 : 0));
    }
    // Reordering: dnd-kit's sortable already resolves the slot from the hovered block's index.
    const from = blocks.findIndex((b) => b.id === id);
    const to = blocks.findIndex((b) => b.id === t.id);
    if (from >= 0 && to >= 0 && from !== to) setBlocks((bs) => arrayMove(bs, from, to));
  };

  const patch = (id: string, p: Partial<Block>) => setBlocks((bs) => bs.map((b) => (b.id === id ? { ...b, ...p } : b)));
  const selected = blocks.find((b) => b.id === sel) ?? null;
  const points = blocks.reduce((n, b) => n + (BLOCKS[b.type].gradable && hasKey(b) ? (b.points ?? 1) : 0), 0);
  // Subscribed copy of the server form: status/version update as soon as a save or publish lands.
  const { data: cached = form } = useQuery({ queryKey: keys.form(job.id, form.kind), queryFn: () => api.form(job.id, form.kind) });
  const dirty = cached.status === "draft" || saved !== "saved";
  const draggingNew = active?.startsWith(NEW) ? (active.slice(NEW.length) as BlockType) : null;
  const draggingBlock = active && !draggingNew ? blocks.find((b) => b.id === active) : null;

  return (
    <div className="st-stack" style={{ gap: 16 }}>
      <div className="st-row-between" style={{ flexWrap: "wrap" }}>
        <div className="st-row" style={{ flexWrap: "wrap" }}>
          <span className={`st-badge ${dirty ? "amber" : "green"}`}>{dirty ? (cached.version ? `Changes since v${cached.version}` : "Not published") : `Published · v${cached.version}`}</span>
          <span className="st-small st-muted">{saved === "saving" ? "Saving…" : saved === "dirty" ? "Unsaved" : "All changes saved"}</span>
          <span className="st-small st-muted">
            {blocks.length} blocks
            {isAssessment && ` · ${points} auto-graded points · pass at ${job.lifecycle.assessment.pass_score}%`}
          </span>
        </div>
        <div className="st-row">
          <div className="st-seg">
            <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
              <PenSquare size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
              Build
            </button>
            <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
              <Eye size={13} style={{ marginRight: 6, verticalAlign: -2 }} />
              Preview
            </button>
          </div>
          <button
            type="button"
            className="st-btn st-btn-primary"
            disabled={!dirty || saved !== "saved" || blocks.length === 0 || publish.isPending}
            onClick={() => publish.mutate(undefined, { onSuccess: (f) => qc.setQueryData(keys.form(job.id, form.kind), f) })}
          >
            <Rocket size={15} /> Publish
          </button>
        </div>
      </div>

      {preview ? (
        <div className="st-card st-card-pad" style={{ maxWidth: 760, margin: "0 auto", width: "100%" }}>
          <div className="st-eyebrow">Contributor preview</div>
          <div className="st-stack" style={{ gap: 22 }}>
            {blocks.map((b) => (
              <BlockField key={b.id} block={b} value={answers[b.id]} onChange={(v) => setAnswers((a) => ({ ...a, [b.id]: v }))} />
            ))}
          </div>
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => setActive(null)}>
          <div className="st-builder">
            <aside className="st-card st-palette" aria-label="Blocks">
              {paletteFor(templates).map((g, gi) => (
                <div key={g.group}>
                  <div className="st-palette-group">{g.group}</div>
                  {g.types.map((t) => (
                    <PaletteItem key={t} type={t} power={gi > 0} onAdd={() => add(t)} />
                  ))}
                </div>
              ))}
            </aside>

            <Canvas empty={blocks.length === 0} highlight={Boolean(draggingNew) && drop?.id === CANVAS} isAssessment={isAssessment}>
              <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
                {blocks.map((b, i) => (
                  <SortableBlock
                    key={b.id}
                    block={b}
                    selected={sel === b.id}
                    insertAt={draggingNew && drop?.id === b.id ? (drop.after ? "after" : "before") : null}
                    isAssessment={isAssessment}
                    onSelect={() => setSel(b.id)}
                    onDuplicate={() => setBlocks((bs) => [...bs.slice(0, i + 1), { ...structuredClone(b), id: newBlockId() }, ...bs.slice(i + 1)])}
                    onDelete={() => setBlocks((bs) => bs.filter((x) => x.id !== b.id))}
                  />
                ))}
              </SortableContext>
            </Canvas>

            <aside className="st-card st-inspector" aria-label="Block settings">
              {selected ? (
                <Inspector block={selected} isAssessment={isAssessment} onChange={(p) => patch(selected.id, p)} onClose={() => setSel(null)} />
              ) : (
                <div className="st-muted st-small">Select a block to edit its settings.</div>
              )}
            </aside>
          </div>
          <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }}>
            {draggingNew && <PaletteCard type={draggingNew} lifted />}
            {draggingBlock && (
              <div className="st-blk sel" style={{ boxShadow: "var(--st-shadow-lg)" }}>
                <BlockField block={draggingBlock} value={undefined} onChange={() => undefined} readOnly />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  );
}

function PaletteCard({ type, power, lifted }: { type: BlockType; power?: boolean; lifted?: boolean }) {
  const M = BLOCKS[type];
  return (
    <span className={`st-palette-item${power ? " power" : ""}`} style={lifted ? { boxShadow: "var(--st-shadow-lg)", width: 220 } : undefined}>
      <M.icon size={15} />
      {M.name}
      <Plus size={13} style={{ marginLeft: "auto", color: "var(--st-muted)" }} />
    </span>
  );
}

function PaletteItem({ type, power, onAdd }: { type: BlockType; power: boolean; onAdd: () => void }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: NEW + type });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role="button"
      aria-label={`Add ${BLOCKS[type].name}`}
      title="Drag onto the canvas, or click to add at the end"
      style={{ opacity: isDragging ? 0.4 : 1, touchAction: "none" }}
      onClick={onAdd}
      onKeyDown={(e) => e.key === "Enter" && onAdd()}
    >
      <PaletteCard type={type} power={power} />
    </div>
  );
}

function Canvas({ empty, highlight, isAssessment, children }: { empty: boolean; highlight: boolean; isAssessment: boolean; children: React.ReactNode }) {
  const { setNodeRef } = useDroppable({ id: CANVAS });
  return (
    <section ref={setNodeRef} className="st-card st-canvas" aria-label="Canvas" style={highlight ? { boxShadow: "0 0 0 3px var(--st-tint)" } : undefined}>
      {empty ? (
        <div className={`st-canvas-empty${highlight ? " st-drop over" : ""}`}>Drag blocks here to build the {isAssessment ? "assessment" : "task"}.</div>
      ) : (
        <div className="st-stack" style={{ gap: 10 }}>
          {children}
        </div>
      )}
    </section>
  );
}

function SortableBlock(p: {
  block: Block;
  selected: boolean;
  insertAt: "before" | "after" | null;
  isAssessment: boolean;
  onSelect: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { block: b } = p;
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: b.id });
  const Icon = BLOCKS[b.type].icon;
  const stop = (fn: () => void) => (e: React.MouseEvent) => (e.stopPropagation(), fn());
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}>
      {p.insertAt === "before" && <div className="st-drop over" style={{ marginBottom: 10 }} />}
      <div
        className={`st-blk${p.selected ? " sel" : ""}${isDragging ? " dragging" : ""}`}
        onClick={p.onSelect}
        {...listeners}
        {...attributes}
        aria-label={`${BLOCKS[b.type].name}: ${b.label}. Drag to reorder.`}
        style={{ touchAction: "none" }}
      >
        <div className="st-blk-bar">
          <GripVertical size={14} className="st-blk-grip" />
          <Icon size={13} />
          {BLOCKS[b.type].name}
          {p.isAssessment && BLOCKS[b.type].gradable && (
            <span className={`st-badge ${hasKey(b) ? "green" : ""}`}>{hasKey(b) ? `${b.points ?? 1} pt auto-graded` : "No answer key"}</span>
          )}
          <div className="st-blk-tools">
            <button type="button" className="st-icon-btn" aria-label="Duplicate" onClick={stop(p.onDuplicate)}>
              <Copy size={14} />
            </button>
            <button type="button" className="st-icon-btn" aria-label="Delete" onClick={stop(p.onDelete)}>
              <Trash2 size={14} />
            </button>
          </div>
        </div>
        <div style={{ pointerEvents: "none" }}>
          <BlockField block={b} value={undefined} onChange={() => undefined} readOnly showKey={p.isAssessment} />
        </div>
      </div>
      {p.insertAt === "after" && <div className="st-drop over" style={{ marginTop: 10 }} />}
    </div>
  );
}

function hasKey(b: Block) {
  return Array.isArray(b.correct) ? b.correct.length > 0 : b.correct != null && b.correct !== "";
}

const HAS_OPTIONS: BlockType[] = [
  "single_choice",
  "multi_choice",
  "stt_segments",
  "mos_rating",
  "ab_voice",
  "video_segments",
  "trajectory_rating",
  "bbox",
  "image_classify",
  "pairwise",
  "ranking",
  "rubric_grade"
];

const OPTION_LABEL: Partial<Record<BlockType, string>> = {
  stt_segments: "Speakers",
  mos_rating: "Rubric dimensions",
  trajectory_rating: "Rubric dimensions",
  video_segments: "Action labels",
  bbox: "Box labels",
  rubric_grade: "Rubric items",
  ranking: "Responses (in shown order)"
};

function Inspector({
  block,
  isAssessment,
  onChange,
  onClose
}: {
  block: Block;
  isAssessment: boolean;
  onChange: (p: Partial<Block>) => void;
  onClose: () => void;
}) {
  const meta = BLOCKS[block.type];
  const options = block.options ?? [];
  return (
    <div>
      <div className="st-row-between" style={{ marginBottom: 14 }}>
        <div className="st-row">
          <meta.icon size={16} color="var(--st-accent)" />
          <h3>{meta.name}</h3>
        </div>
        <button type="button" className="st-icon-btn" aria-label="Close" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <div className="st-field">
        <label className="st-label">{block.type === "heading" ? "Heading" : "Question / title"}</label>
        <input className="st-input" value={block.label} onChange={(e) => onChange({ label: e.target.value })} />
      </div>
      {block.type !== "heading" && (
        <div className="st-field">
          <label className="st-label">{block.type === "audio_record" ? "Script to read" : "Help text"}</label>
          <textarea className="st-textarea" style={{ minHeight: 64 }} value={block.help ?? ""} onChange={(e) => onChange({ help: e.target.value })} />
        </div>
      )}

      {HAS_OPTIONS.includes(block.type) && (
        <div className="st-field">
          <label className="st-label">{OPTION_LABEL[block.type] ?? "Options"}</label>
          <textarea
            className="st-textarea st-mono"
            style={{ minHeight: 90 }}
            value={options.join("\n")}
            onChange={(e) => onChange({ options: e.target.value.split("\n") })}
            onBlur={(e) => onChange({ options: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })}
          />
          <div className="st-small st-muted">One per line.</div>
        </div>
      )}

      {block.type !== "heading" && block.type !== "instructions" && (
        <div className="st-setting">
          <div className="st-setting-title">Required</div>
          <Switch on={block.required} onChange={(v) => onChange({ required: v })} />
        </div>
      )}

      {isAssessment && meta.gradable && (
        <div style={{ borderTop: "1px solid var(--st-line-2)", paddingTop: 14, marginTop: 4 }}>
          <div className="st-eyebrow">Auto-grading</div>
          <AnswerKey block={block} onChange={onChange} />
          <div className="st-field" style={{ marginTop: 10 }}>
            <label className="st-label">Points</label>
            <input
              className="st-input"
              type="number"
              min={0}
              value={block.points ?? 1}
              onChange={(e) => onChange({ points: Number(e.target.value) })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function AnswerKey({ block, onChange }: { block: Block; onChange: (p: Partial<Block>) => void }) {
  const options = (block.options ?? []).filter(Boolean);
  if (block.type === "short_text" || block.type === "transcribe")
    return (
      <div className="st-field">
        <label className="st-label">{block.type === "transcribe" ? "Gold transcript (graded by word accuracy)" : "Expected answer"}</label>
        <textarea
          className="st-textarea"
          style={{ minHeight: 60 }}
          value={String(block.correct ?? "")}
          onChange={(e) => onChange({ correct: e.target.value })}
        />
      </div>
    );
  if (block.type === "multi_choice") {
    const key = Array.isArray(block.correct) ? block.correct : [];
    return (
      <div className="st-field">
        <label className="st-label">Correct options</label>
        {options.map((o) => (
          <label key={o} className="st-row st-small" style={{ marginBottom: 4 }}>
            <input
              type="checkbox"
              checked={key.includes(o)}
              onChange={() => onChange({ correct: key.includes(o) ? key.filter((k) => k !== o) : [...key, o] })}
            />
            {o}
          </label>
        ))}
      </div>
    );
  }
  if (block.type === "ranking")
    return (
      <div className="st-row-between st-small">
        <span className="st-muted">{Array.isArray(block.correct) && block.correct.length ? "Gold order set" : "Gold order = list order"}</span>
        <button type="button" className="st-btn st-btn-sm" onClick={() => onChange({ correct: [...options] })}>
          Use current order
        </button>
      </div>
    );
  return (
    <div className="st-field">
      <label className="st-label">Correct answer</label>
      <select className="st-select" value={String(block.correct ?? "")} onChange={(e) => onChange({ correct: e.target.value || null })}>
        <option value="">Not graded</option>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </div>
  );
}
