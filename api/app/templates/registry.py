"""Template catalog and block registry, ported from web/src/studio/catalog.ts.

Adding a new kind of work = add a row to TEMPLATES (plus a renderer in web/). Bump `version`
to change an existing template; `python -m app.db.migrate` upserts rows by (key, version).
"""

from typing import Any

SAMPLE = {
    "audio": "/samples/sample.mp3",
    "audio2": "/samples/opossum-talk-1.mp3",
    "video": "/samples/opossum_snow.mp4",
    "image": "/samples/sample.jpg",
}

CATEGORIES = ("voice", "physical_ai", "llm_rl", "vision")

TEMPLATES: list[dict[str, Any]] = [
    {
        "key": "stt_transcription",
        "version": 3,
        "name": "Speech-to-Text Transcription",
        "category": "voice",
        "description": "Correct ASR output segment by segment with speaker and time bounds.",
        "blocks": ["audio_prompt", "transcribe", "stt_segments"],
        "qc_views": ["audio_waveform", "transcript_diff", "segment_timeline"],
        "metric": "WER / CER vs gold",
        "exports": ["NeMo manifest (JSONL)", "Label Studio JSON", "CSV"],
        "item_fields": ["audio_url", "asr_json_url", "language"],
    },
    {
        "key": "tts_evaluation",
        "version": 2,
        "name": "TTS Evaluation (MOS)",
        "category": "voice",
        "description": "Rate synthetic speech for naturalness, accent, pacing and audio quality.",
        "blocks": ["audio_prompt", "mos_rating", "ab_voice"],
        "qc_views": ["audio_waveform", "rubric_scores"],
        "metric": "Inter-rater agreement (Krippendorff α)",
        "exports": ["CSV", "JSONL"],
        "item_fields": ["audio_url", "text", "voice_id"],
    },
    {
        "key": "voice_cloning",
        "version": 1,
        "name": "Voice Cloning Collection",
        "category": "voice",
        "description": "Contributors read scripted lines in their own voice for cloning datasets.",
        "blocks": ["audio_prompt", "audio_record"],
        "qc_views": ["audio_waveform", "rubric_scores"],
        "metric": "SNR + script match (ASR CER)",
        "exports": ["WAV + JSONL", "HF Datasets"],
        "item_fields": ["script_text", "reference_audio_url"],
    },
    {
        "key": "speech_collection",
        "version": 2,
        "name": "Speech Data Collection",
        "category": "voice",
        "description": "Free or prompted recording with automatic audio-quality gates.",
        "blocks": ["audio_record"],
        "qc_views": ["audio_waveform"],
        "metric": "Audio gate (SNR, clipping, VAD)",
        "exports": ["WAV + JSONL"],
        "item_fields": ["prompt_text"],
    },
    {
        "key": "conversational_calling",
        "version": 1,
        "name": "Voice-Agent Calling QA",
        "category": "voice",
        "description": "Contributors call a voice agent and grade the conversation.",
        "blocks": ["audio_prompt", "mos_rating", "rubric_grade"],
        "qc_views": ["audio_waveform", "transcript_diff", "rubric_scores"],
        "metric": "Rubric agreement",
        "exports": ["CSV", "JSONL"],
        "item_fields": ["agent_id", "scenario"],
    },
    {
        "key": "video_segmentation",
        "version": 2,
        "name": "Video Temporal Segmentation",
        "category": "physical_ai",
        "description": "Mark start/end of actions on a timeline with a label taxonomy (CVAT-style tracks).",
        "blocks": ["video_segments"],
        "qc_views": ["video_timeline"],
        "metric": "Temporal IoU vs gold",
        "exports": ["CVAT XML", "COCO-Video", "JSONL"],
        "item_fields": ["video_url", "fps"],
    },
    {
        "key": "egocentric_actions",
        "version": 1,
        "name": "Egocentric Action Labelling",
        "category": "physical_ai",
        "description": "First-person video of hands and tools, labelled into atomic actions for robot learning.",
        "blocks": ["video_segments", "trajectory_rating"],
        "qc_views": ["video_timeline", "rubric_scores"],
        "metric": "Temporal IoU + label accuracy",
        "exports": ["LeRobot / RLDS", "JSONL"],
        "item_fields": ["video_url", "task_description"],
    },
    {
        "key": "trajectory_review",
        "version": 1,
        "name": "Robot Trajectory Review",
        "category": "physical_ai",
        "description": "Grade teleoperation or policy rollouts for success, smoothness and safety.",
        "blocks": ["trajectory_rating"],
        "qc_views": ["video_timeline", "rubric_scores"],
        "metric": "Rubric agreement",
        "exports": ["RLDS", "CSV"],
        "item_fields": ["video_url", "episode_id"],
    },
    {
        "key": "rlhf_pairwise",
        "version": 2,
        "name": "RLHF Pairwise Preference",
        "category": "llm_rl",
        "description": "Pick the better of two model responses and say why.",
        "blocks": ["pairwise", "rubric_grade"],
        "qc_views": ["side_by_side", "gold_compare"],
        "metric": "Agreement with gold / majority",
        "exports": ["DPO JSONL", "CSV"],
        "item_fields": ["prompt", "response_a", "response_b"],
    },
    {
        "key": "sft_writing",
        "version": 1,
        "name": "SFT Prompt & Response Writing",
        "category": "llm_rl",
        "description": "Experts write prompts and ideal responses for fine-tuning.",
        "blocks": ["prompt_write"],
        "qc_views": ["answers", "rubric_scores"],
        "metric": "Rubric score",
        "exports": ["Chat JSONL"],
        "item_fields": ["topic", "persona"],
    },
    {
        "key": "response_ranking",
        "version": 1,
        "name": "Response Ranking",
        "category": "llm_rl",
        "description": "Order N model responses from best to worst.",
        "blocks": ["ranking"],
        "qc_views": ["side_by_side", "gold_compare"],
        "metric": "Kendall τ vs gold",
        "exports": ["JSONL"],
        "item_fields": ["prompt", "responses_json"],
    },
    {
        "key": "bounding_box",
        "version": 2,
        "name": "Bounding Boxes",
        "category": "vision",
        "description": "Draw labelled boxes on images (CVAT/LS rectangle).",
        "blocks": ["bbox"],
        "qc_views": ["bbox_overlay"],
        "metric": "IoU ≥ 0.5 vs gold",
        "exports": ["COCO", "YOLO", "Pascal VOC"],
        "item_fields": ["image_url"],
    },
    {
        "key": "image_classification",
        "version": 1,
        "name": "Image Classification",
        "category": "vision",
        "description": "Pick one or more labels per image.",
        "blocks": ["image_classify"],
        "qc_views": ["answers", "gold_compare"],
        "metric": "Accuracy vs gold",
        "exports": ["CSV", "JSONL"],
        "item_fields": ["image_url"],
    },
]

# ── Block registry ─────────────────────────────────────────────────────────

BASIC_BLOCKS: tuple[str, ...] = (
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
    "audio_prompt",
)

# Blocks that can be auto-graded against `correct` (catalog.ts `gradable: true`).
GRADABLE_BLOCKS = frozenset(
    {
        "short_text",
        "single_choice",
        "multi_choice",
        "transcribe",
        "ab_voice",
        "image_classify",
        "pairwise",
        "ranking",
    }
)

# Blocks that only show something (media from `config.src` or the item's payload *_url).
# They are never graded and never need an answer.
DISPLAY_BLOCKS = frozenset({"heading", "instructions", "image_prompt", "video_prompt", "audio_prompt"})

# Defaults for a freshly added block (catalog.ts BLOCKS[type].defaults).
BLOCK_DEFAULTS: dict[str, dict[str, Any]] = {
    "heading": {"label": "New section", "required": False},
    "instructions": {"label": "Read carefully", "help": "Write the guideline text here.", "required": False},
    "short_text": {"label": "Your answer", "required": True, "correct": None, "points": 1},
    "long_text": {"label": "Explain", "required": True},
    "single_choice": {
        "label": "Pick one",
        "required": True,
        "options": ["Option A", "Option B", "Option C"],
        "correct": None,
        "points": 1,
    },
    "multi_choice": {
        "label": "Pick all that apply",
        "required": True,
        "options": ["Option A", "Option B", "Option C"],
        "correct": [],
        "points": 1,
    },
    "rating": {"label": "How confident are you?", "required": False},
    "consent": {"label": "I agree that my recordings may be used to train AI models.", "required": True},
    "image_prompt": {"label": "Look at the image", "required": False, "config": {"src": SAMPLE["image"]}},
    "video_prompt": {"label": "Watch the video", "required": False, "config": {"src": SAMPLE["video"]}},
    "audio_prompt": {
        "label": "Listen to the clip",
        "required": False,
        "config": {"src": SAMPLE["audio"], "listen_to_end": False},
    },
    "audio_record": {
        "label": "Read this line aloud",
        "help": "मेरा नाम आरव है और मैं बेंगलुरु में रहता हूँ।",
        "required": True,
        "config": {"min_seconds": 2, "max_seconds": 30},
    },
    "transcribe": {
        "label": "Type exactly what you hear",
        "required": True,
        "correct": None,
        "points": 2,
        "config": {"src": SAMPLE["audio"]},
    },
    "stt_segments": {
        "label": "Split the audio into speaker turns",
        "required": True,
        "options": ["Agent", "Customer"],
        "config": {"src": SAMPLE["audio"]},
    },
    "mos_rating": {
        "label": "Rate this voice",
        "required": True,
        "options": ["Naturalness", "Pronunciation", "Pacing", "Audio quality"],
        "config": {"src": SAMPLE["audio"]},
    },
    "ab_voice": {
        "label": "Which clip sounds more like the reference speaker?",
        "required": True,
        "options": ["A", "B", "Same"],
        "correct": None,
        "points": 1,
        "config": {"src_a": SAMPLE["audio"], "src_b": SAMPLE["audio2"]},
    },
    "video_segments": {
        "label": "Mark every action on the timeline",
        "required": True,
        "options": ["Walk", "Sniff", "Dig", "Look around"],
        "config": {"src": SAMPLE["video"]},
    },
    "trajectory_rating": {
        "label": "Grade this rollout",
        "required": True,
        "options": ["Task success", "Smoothness", "Safety"],
        "config": {"src": SAMPLE["video"]},
    },
    "bbox": {
        "label": "Draw a box around every object",
        "required": True,
        "options": ["Person", "Vehicle", "Building"],
        "config": {"src": SAMPLE["image"]},
    },
    "image_classify": {
        "label": "What best describes this image?",
        "required": True,
        "options": ["Street", "Indoor", "Nature"],
        "correct": None,
        "points": 1,
        "config": {"src": SAMPLE["image"]},
    },
    "pairwise": {
        "label": "Which response is better?",
        "required": True,
        "options": ["A", "B", "Tie"],
        "correct": None,
        "points": 1,
        "config": {
            "prompt": "Explain UPI to my grandmother in two sentences.",
            "response_a": "UPI lets you send money from your bank using just your phone, like handing cash but "
            "through an app. You type a PIN and the money reaches the other person instantly.",
            "response_b": "UPI is a real-time payment system developed by NPCI operating on IMPS "
            "infrastructure with VPA-based addressing.",
        },
    },
    "prompt_write": {
        "label": "Write a prompt and the ideal response",
        "required": True,
        "config": {"topic": "Personal finance for first-time earners"},
    },
    "ranking": {
        "label": "Drag responses from best to worst",
        "required": True,
        "options": [
            "Response 1: concise and correct",
            "Response 2: correct but verbose",
            "Response 3: contains an error",
        ],
        "correct": None,
        "points": 2,
    },
    "rubric_grade": {
        "label": "Tick every rubric item the response meets",
        "required": True,
        "options": ["Factually correct", "Follows instructions", "Safe and polite", "Right length"],
    },
}

ALL_BLOCK_TYPES = frozenset(BLOCK_DEFAULTS)
