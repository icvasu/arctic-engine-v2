import {
  AudioLines,
  BarChart3,
  Bot,
  Box,
  CheckSquare,
  CircleDot,
  Clapperboard,
  FileText,
  Gauge,
  Heading,
  Image,
  ListOrdered,
  Mic,
  MessageSquareText,
  PenLine,
  ScanLine,
  ShieldCheck,
  SplitSquareHorizontal,
  Star,
  Text,
  Type,
  Volume2,
  Waves,
  type LucideIcon
} from "lucide-react";
import type { ApplicationStepType, Block, BlockType, CategoryId, QcView, Template } from "./model";

export const SAMPLE = {
  audio: "/samples/sample.mp3",
  audio2: "/samples/opossum-talk-1.mp3",
  video: "/samples/opossum_snow.mp4",
  image: "/samples/sample.jpg"
};

export const CATEGORIES: { id: CategoryId; name: string; blurb: string; icon: LucideIcon }[] = [
  { id: "voice", name: "Voice & Speech", blurb: "STT, TTS, cloning, calling, speech collection", icon: AudioLines },
  { id: "physical_ai", name: "Video & Physical AI", blurb: "Segmentation, egocentric actions, robot trajectories", icon: Clapperboard },
  { id: "llm_rl", name: "LLM & RL", blurb: "Preference pairs, SFT writing, ranking, rubric grading", icon: Bot },
  { id: "vision", name: "Image & Vision", blurb: "Classification and bounding boxes", icon: Image }
];

// ── Block registry ──────────────────────────────────────────────────────────

export interface BlockMeta {
  type: BlockType;
  name: string;
  icon: LucideIcon;
  /** Can be auto-graded against `correct` in an assessment. */
  gradable: boolean;
  defaults: Omit<Block, "id" | "type">;
}

export const BASIC_BLOCKS: BlockType[] = [
  "heading",
  "instructions",
  "short_text",
  "long_text",
  "single_choice",
  "multi_choice",
  "rating",
  "consent",
  "image_prompt",
  "video_prompt",
  "audio_prompt"
];

export const BLOCKS: Record<BlockType, BlockMeta> = {
  heading: { type: "heading", name: "Section heading", icon: Heading, gradable: false, defaults: { label: "New section", required: false } },
  instructions: {
    type: "instructions",
    name: "Instructions",
    icon: FileText,
    gradable: false,
    defaults: { label: "Read carefully", help: "Write the guideline text here.", required: false }
  },
  short_text: { type: "short_text", name: "Short answer", icon: Type, gradable: true, defaults: { label: "Your answer", required: true, correct: null, points: 1 } },
  long_text: { type: "long_text", name: "Paragraph", icon: Text, gradable: false, defaults: { label: "Explain", required: true } },
  single_choice: {
    type: "single_choice",
    name: "Single choice",
    icon: CircleDot,
    gradable: true,
    defaults: { label: "Pick one", required: true, options: ["Option A", "Option B", "Option C"], correct: null, points: 1 }
  },
  multi_choice: {
    type: "multi_choice",
    name: "Multiple choice",
    icon: CheckSquare,
    gradable: true,
    defaults: { label: "Pick all that apply", required: true, options: ["Option A", "Option B", "Option C"], correct: [], points: 1 }
  },
  rating: { type: "rating", name: "Rating 1–5", icon: Star, gradable: false, defaults: { label: "How confident are you?", required: false } },
  consent: {
    type: "consent",
    name: "Consent",
    icon: ShieldCheck,
    gradable: false,
    defaults: { label: "I agree that my recordings may be used to train AI models", required: true }
  },
  image_prompt: {
    type: "image_prompt",
    name: "Image",
    icon: Image,
    gradable: false,
    defaults: { label: "Look at this image", required: false, config: { src: SAMPLE.image } }
  },
  video_prompt: {
    type: "video_prompt",
    name: "Video clip",
    icon: Clapperboard,
    gradable: false,
    defaults: { label: "Watch this clip", required: false, config: { src: SAMPLE.video } }
  },
  audio_prompt: {
    type: "audio_prompt",
    name: "Audio player",
    icon: Volume2,
    gradable: false,
    defaults: { label: "Listen to the clip", required: false, config: { src: SAMPLE.audio, listen_to_end: false } }
  },
  audio_record: {
    type: "audio_record",
    name: "Voice recorder",
    icon: Mic,
    gradable: false,
    defaults: {
      label: "Read this line aloud",
      help: "मेरा नाम आरव है और मैं बेंगलुरु में रहता हूँ।",
      required: true,
      config: { min_seconds: 2, max_seconds: 30 }
    }
  },
  transcribe: {
    type: "transcribe",
    name: "Transcribe clip",
    icon: PenLine,
    gradable: true,
    defaults: { label: "Type exactly what you hear", required: true, correct: null, points: 2, config: { src: SAMPLE.audio } }
  },
  stt_segments: {
    type: "stt_segments",
    name: "Segment editor",
    icon: Waves,
    gradable: false,
    defaults: {
      label: "Split the audio into speaker turns",
      required: true,
      options: ["Agent", "Customer"],
      config: { src: SAMPLE.audio }
    }
  },
  mos_rating: {
    type: "mos_rating",
    name: "MOS rubric",
    icon: Gauge,
    gradable: false,
    defaults: {
      label: "Rate this voice",
      required: true,
      options: ["Naturalness", "Pronunciation", "Pacing", "Audio quality"],
      config: { src: SAMPLE.audio }
    }
  },
  ab_voice: {
    type: "ab_voice",
    name: "A/B voice match",
    icon: SplitSquareHorizontal,
    gradable: true,
    defaults: {
      label: "Which clip sounds more like the reference speaker?",
      required: true,
      options: ["A", "B", "Same"],
      correct: null,
      points: 1,
      config: { src_a: SAMPLE.audio, src_b: SAMPLE.audio2 }
    }
  },
  video_segments: {
    type: "video_segments",
    name: "Video timeline",
    icon: Clapperboard,
    gradable: false,
    defaults: {
      label: "Mark every action on the timeline",
      required: true,
      options: ["Walk", "Sniff", "Dig", "Look around"],
      config: { src: SAMPLE.video }
    }
  },
  trajectory_rating: {
    type: "trajectory_rating",
    name: "Trajectory grade",
    icon: BarChart3,
    gradable: false,
    defaults: {
      label: "Grade this rollout",
      required: true,
      options: ["Task success", "Smoothness", "Safety"],
      config: { src: SAMPLE.video }
    }
  },
  bbox: {
    type: "bbox",
    name: "Bounding boxes",
    icon: ScanLine,
    gradable: false,
    defaults: { label: "Draw a box around every object", required: true, options: ["Person", "Vehicle", "Building"], config: { src: SAMPLE.image } }
  },
  image_classify: {
    type: "image_classify",
    name: "Image label",
    icon: Box,
    gradable: true,
    defaults: {
      label: "What best describes this image?",
      required: true,
      options: ["Street", "Indoor", "Nature"],
      correct: null,
      points: 1,
      config: { src: SAMPLE.image }
    }
  },
  pairwise: {
    type: "pairwise",
    name: "Pairwise preference",
    icon: SplitSquareHorizontal,
    gradable: true,
    defaults: {
      label: "Which response is better?",
      required: true,
      options: ["A", "B", "Tie"],
      correct: null,
      points: 1,
      config: {
        prompt: "Explain UPI to my grandmother in two sentences.",
        response_a: "UPI lets you send money from your bank using just your phone, like handing cash but through an app. You type a PIN and the money reaches the other person instantly.",
        response_b: "UPI is a real-time payment system developed by NPCI operating on IMPS infrastructure with VPA-based addressing."
      }
    }
  },
  prompt_write: {
    type: "prompt_write",
    name: "Prompt + ideal answer",
    icon: MessageSquareText,
    gradable: false,
    defaults: { label: "Write a prompt and the ideal response", required: true, config: { topic: "Personal finance for first-time earners" } }
  },
  ranking: {
    type: "ranking",
    name: "Rank responses",
    icon: ListOrdered,
    gradable: true,
    defaults: {
      label: "Drag responses from best to worst",
      required: true,
      options: ["Response 1: concise and correct", "Response 2: correct but verbose", "Response 3: contains an error"],
      correct: null,
      points: 2
    }
  },
  rubric_grade: {
    type: "rubric_grade",
    name: "Rubric checklist",
    icon: CheckSquare,
    gradable: false,
    defaults: {
      label: "Tick every rubric item the response meets",
      required: true,
      options: ["Factually correct", "Follows instructions", "Safe and polite", "Right length"]
    }
  }
};

export function newBlockId(): string {
  return `blk_${Math.random().toString(36).slice(2, 9)}`;
}

export function makeBlock(type: BlockType, overrides: Partial<Block> = {}): Block {
  const d = BLOCKS[type].defaults;
  return {
    id: newBlockId(),
    type,
    ...structuredClone(d),
    ...overrides
  };
}

/** Builder palette = Basics + the union of the job's templates' blocks: "the template gives the job its powers".
 *  The server enforces the same rule when a form is saved. */
export function paletteFor(templates: Template[]): { group: string; types: BlockType[] }[] {
  const groups: { group: string; types: BlockType[] }[] = [{ group: "Basics", types: BASIC_BLOCKS }];
  const seen = new Set<BlockType>(BASIC_BLOCKS);
  for (const t of templates) {
    const types = t.blocks.filter((b) => b in BLOCKS && !seen.has(b));
    types.forEach((b) => seen.add(b));
    if (types.length) groups.push({ group: t.name, types });
  }
  return groups;
}

export function qcViewsFor(templates: Template[]): QcView[] {
  return [...new Set<QcView>(["answers", ...templates.flatMap((t) => t.qc_views)])];
}

export const QC_VIEW_LABEL: Record<QcView, string> = {
  answers: "Answer sheet",
  audio_waveform: "Waveform player",
  transcript_diff: "ASR vs final diff",
  segment_timeline: "Segment timeline",
  video_timeline: "Video timeline",
  bbox_overlay: "Box overlay",
  side_by_side: "Side-by-side responses",
  rubric_scores: "Rubric scores",
  gold_compare: "Compare with gold answer"
};

export const APPLICATION_STEP_LABEL: Record<ApplicationStepType, string> = {
  profile: "Basic profile",
  languages: "Languages & dialects",
  device_check: "Device & mic check",
  screening: "Screening questions",
  documents: "ID & payout details",
  consent: "Consent"
};
