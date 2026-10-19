"""`python -m app.seed [--reset]`: the demo workspace from web/src/studio/store.ts seed(), plus a few
more live jobs so explore has one per category. Built through the real services, so it emits the
same events and obeys the same rules as the API. Without --reset it refuses to touch a seeded DB.

Local demo credentials: console users sign in with password `arctic-demo-2026`;
contributors sign in by OTP (local code 000000).
"""

import argparse
import asyncio
from typing import Any

from app.auth import hash_password
from app.config import get_settings
from app.db import collections as c
from app.db.client import Db, Doc, connect
from app.db.migrate import migrate
from app.domain.common import utcnow
from app.domain.forms import Block
from app.domain.jobs import JobCreate, JobPatch, Lifecycle, PaymentIn, Section
from app.domain.projects import ProjectCreate, ProjectPatch
from app.domain.work import ImportRow
from app.ids import new_id
from app.services import forms, items, jobs, projects, work
from app.services.users import new_user_doc
from app.templates.registry import SAMPLE

DEMO_PASSWORD = "arctic-demo-2026"

USERS = [
    ("Aditi Rao", "aditi@arctic.ai", "admin", ["en"], 100),
    ("Rohan Mehta", "rohan@arctic.ai", "manager", ["en", "hi"], 100),
    ("Meera Iyer", "meera@vendor.qc", "qc", ["hi", "ta"], 94),
    ("Kabir Shah", "kabir@arctic.ai", "reviewer", ["hi", "en"], 97),
    ("Sana Qureshi", "sana@gmail.com", "contributor", ["hi", "ur"], 0),
    ("Arjun Nair", "arjun@gmail.com", "contributor", ["hi", "ml"], 88),
]


async def make_users(db: Db) -> dict[str, Doc]:
    people = {}
    for name, email, role, languages, trust in USERS:
        doc = new_user_doc(role=role, name=name, email=email)
        doc.update(languages=languages, trust=trust)
        if role != "contributor":
            doc["password_hash"] = hash_password(DEMO_PASSWORD)
        await db[c.USERS].insert_one(doc)
        people[name.split()[0].lower()] = doc
    await db[c.USERS].update_one(
        {"_id": people["arjun"]["_id"]}, {"$set": {"phone": "+919800000002", "upi_id": "arjun@okaxis"}}
    )
    await db[c.USERS].update_one({"_id": people["sana"]["_id"]}, {"$set": {"phone": "+919800000001"}})
    return people


async def template_ids(db: Db, *keys: str) -> list[str]:
    by_key = {t["key"]: t["_id"] async for t in db[c.TEMPLATES].find({"key": {"$in": list(keys)}})}
    return [by_key[k] for k in keys]


async def set_form(db: Db, actor: Doc, job: Doc, kind: str, blocks: list[Doc], publish: bool) -> list[Doc]:
    await forms.save_draft(db, actor, job, kind, [Block.model_validate(b) for b in blocks])
    if publish:
        await forms.publish(db, actor, job, kind)
    return blocks


async def configure(db: Db, actor: Doc, job: Doc, **changes: Any) -> Doc:
    fresh = await jobs.get_job(db, job["_id"])
    return await jobs.patch_job(db, actor, fresh, JobPatch(rev=fresh["rev"], **changes))


def overview(what: str, how: str, pay: str) -> list[Section]:
    return [
        Section(title="What you'll do", body=what),
        Section(title="How it works", body=how),
        Section(title="Pay", body=pay),
    ]


async def new_job(db: Db, actor: Doc, project: Doc, keys: tuple[str, ...], **fields: Any) -> Doc:
    payment = fields.pop("payment", None)
    body = JobCreate(template_ids=await template_ids(db, *keys), payment=payment, **fields)
    return await jobs.create_job(db, actor, project["_id"], body)


def rows(count: int, payload: Any, gold_every: int = 0) -> list[ImportRow]:
    return [
        ImportRow(payload=payload(seq), is_gold=bool(gold_every) and seq % gold_every == 0)
        for seq in range(1, count + 1)
    ]


def call_clip(seq: int) -> dict[str, str]:
    return {"item": f"#{seq}", "audio_url": SAMPLE["audio"] if seq % 2 else SAMPLE["audio2"], "language": "hi-IN"}


async def hindi_stt(db: Db, admin: Doc, voice: Doc, arjun: Doc) -> Doc:
    """The flagship live job: 2-layer QC, paid per audio minute, Arjun has one task waiting in QC."""
    job = await new_job(
        db,
        admin,
        voice,
        ("stt_transcription", "tts_evaluation"),
        title="Hindi call-centre transcription",
        summary="Correct machine transcripts of customer-support calls. 2–4 minute clips, flexible hours.",
        language="hi",
        overview=overview(
            "Listen to short customer-support calls and fix the machine transcript turn by turn.",
            "Pass a 5-minute test, accept the offer, then claim clips one at a time. Every clip is checked twice.",
            "₹18 per audio minute, released as soon as QC accepts your work.",
        ),
        requirements=["Fluent Hindi (Devanagari typing)", "Headphones", "Laptop or desktop with Chrome"],
        est_minutes=12,
        location="Remote (India)",
        payment=PaymentIn(rate_inr=18, unit="audio_minute"),
    )
    lifecycle = Lifecycle.model_validate(job["lifecycle"])
    lifecycle.qc.layers = ["qc", "reviewer"]
    await configure(db, admin, job, lifecycle=lifecycle)
    await set_form(
        db,
        admin,
        job,
        "assessment",
        [
            forms.make_block("heading", label="Hindi transcription test"),
            forms.make_block(
                "instructions",
                label="How this test works",
                help="Listen to each clip and type exactly what is said. Use Devanagari. "
                "Mark unclear words as [inaudible]. You need 70% to pass.",
            ),
            forms.make_block(
                "single_choice",
                label="A speaker says “umm” in the middle of a sentence. What do you do?",
                options=["Delete it", "Type it as [filler]", "Type it as umm"],
                correct="Type it as [filler]",
            ),
            forms.make_block("transcribe", label="Clip 1: type what you hear", correct="this is a sample audio file"),
            forms.make_block("mos_rating", label="Rate the voice in this clip"),
        ],
        publish=True,
    )
    task_blocks = await set_form(
        db,
        admin,
        job,
        "task",
        [
            forms.make_block(
                "instructions",
                label="Guidelines",
                help="Correct the ASR text for each turn. Keep timestamps tight to speech. Tag background noise.",
            ),
            forms.make_block("stt_segments", label="Split and transcribe the conversation"),
            forms.make_block(
                "single_choice", label="Overall audio quality", options=["Clean", "Some noise", "Unusable"]
            ),
        ],
        publish=True,
    )
    await items.insert_rows(db, admin["_id"], job, rows(12, call_clip, gold_every=5))
    job = await configure(db, admin, job, status="live")

    # Arjun already qualified (score 86) and has handed in item #1, so QC has work on first load.
    now = utcnow()
    await db[c.ENROLLMENTS].insert_one(
        {
            "_id": new_id("enr"),
            "job_id": job["_id"],
            "user_id": arjun["_id"],
            "stage": "active",
            "application": {},
            "assessment_score": 86,
            "assessment_attempts": 1,
            "created_at": now,
            "updated_at": now,
            "rev": 0,
        }
    )
    item = await work.claim(db, arjun, job)
    assert item is not None
    segments, quality = task_blocks[1]["id"], task_blocks[2]["id"]
    answers = {
        segments: [
            {"start": 0.4, "end": 3.1, "speaker": "Agent", "text": "नमस्ते, मैं आपकी कैसे मदद कर सकती हूँ?"},
            {"start": 3.4, "end": 7.9, "speaker": "Customer", "text": "मेरा रिफंड अभी तक नहीं आया है।"},
        ],
        quality: "Some noise",
    }
    await work.submit(db, arjun, item["_id"], answers)

    # Two older money rows for Arjun (from attempts before this demo began).
    for amount, status, day in ((5400, "paid", 14), (7200, "approved", 17)):
        at = now.replace(day=day, hour=10, minute=0, second=0, microsecond=0)
        await db[c.LEDGER].insert_one(
            {
                "_id": new_id("led"),
                "user_id": arjun["_id"],
                "job_id": job["_id"],
                "attempt_id": new_id("att"),
                "units": amount / 1800,
                "rate_inr": 18,
                "amount_paise": amount,
                "status": status,
                "payout_ref": "stub_seed" if status == "paid" else None,
                "created_at": at,
                "updated_at": at,
                "rev": 0,
            }
        )
    return job


async def simple_live_job(
    db: Db,
    admin: Doc,
    project: Doc,
    keys: tuple[str, ...],
    payload: Any,
    *,
    assessment: list[Doc] | None,
    **fields: Any,
) -> Doc:
    """A live job with a one-block task form and 8 items. `assessment=None` disables the test."""
    job = await new_job(db, admin, project, keys, **fields)
    templates = await forms.job_templates(db, job)
    main_block = next(b for b in templates[0]["blocks"] if b != "audio_prompt")
    await set_form(
        db,
        admin,
        job,
        "task",
        [
            forms.make_block("instructions", label="Guidelines", help="Read the item, then answer."),
            forms.make_block(main_block),
        ],
        publish=True,
    )
    if assessment is None:
        lifecycle = Lifecycle.model_validate(job["lifecycle"])
        lifecycle.assessment.enabled = False
        await configure(db, admin, job, lifecycle=lifecycle)
    else:
        await set_form(db, admin, job, "assessment", assessment, publish=True)
    await items.insert_rows(db, admin["_id"], job, rows(8, payload))
    return await configure(db, admin, job, status="live")


async def more_jobs(db: Db, admin: Doc, voice: Doc, robot: Doc, llm: Doc) -> None:
    await simple_live_job(
        db,
        admin,
        voice,
        ("tts_evaluation",),
        lambda seq: {
            "audio_url": SAMPLE["audio"],
            "text": "வணக்கம்",
            "voice_id": f"v{seq % 3}",
            "params": {"emotion": "neutral", "language": "ta"},
        },
        assessment=None,
        title="Tamil TTS naturalness rating",
        summary="Rate synthetic Tamil voices for naturalness, pronunciation and pacing.",
        language="ta",
        overview=overview(
            "Listen to a generated voice clip and rate it on four scales.",
            "No test. Rate up to 200 clips a day.",
            "₹6 per clip.",
        ),
        requirements=["Native Tamil speaker", "Headphones"],
        est_minutes=3,
        payment=PaymentIn(rate_inr=6, unit="task"),
    )
    await simple_live_job(
        db,
        admin,
        robot,
        ("trajectory_review",),
        lambda seq: {"video_url": SAMPLE["video"], "episode_id": f"ep-{seq:04d}"},
        assessment=[
            forms.make_block("instructions", label="Quick check", help="One question about robot safety."),
            forms.make_block(
                "single_choice",
                label="A robot arm hits the table. Safety score?",
                options=["Safe", "Unsafe"],
                correct="Unsafe",
            ),
        ],
        title="Robot rollout grading",
        summary="Watch short robot-arm rollouts and grade success, smoothness and safety.",
        language="en",
        overview=overview(
            "Watch 20–40 second clips of a robot arm doing kitchen tasks and grade each rollout.",
            "One-question check, then grade clips.",
            "₹12 per rollout.",
        ),
        requirements=["Good English reading", "Desktop browser"],
        est_minutes=4,
        payment=PaymentIn(rate_inr=12, unit="task"),
    )
    await simple_live_job(
        db,
        admin,
        llm,
        ("rlhf_pairwise",),
        lambda seq: {
            "prompt": "Explain UPI to my grandmother in two sentences.",
            "response_a": "Short and kind.",
            "response_b": "Technical.",
            "item": f"#{seq}",
        },
        assessment=[
            forms.make_block("pairwise", label="Which response is better for a grandmother?", correct="A"),
        ],
        title="Hinglish chatbot preference pairs",
        summary="Pick the better of two chatbot answers and say why.",
        language="hi",
        overview=overview(
            "Read a user prompt and two AI answers, pick the better one and tick the reasons.",
            "Pass a 1-question check, then work at your pace.",
            "₹15 per pair.",
        ),
        requirements=["Comfortable reading Hinglish", "Attention to detail"],
        est_minutes=5,
        payment=PaymentIn(rate_inr=15, unit="task"),
    )
    await simple_live_job(
        db,
        admin,
        llm,
        ("image_classification",),
        lambda seq: {"image_url": SAMPLE["image"], "item": f"#{seq}"},
        assessment=None,
        title="Street-scene image labels",
        summary="Tag photos as street, indoor or nature.",
        language="en",
        category="vision",
        overview=overview(
            "Look at a photo and pick the label that fits best.", "No test. Short, simple tasks.", "₹2 per image."
        ),
        requirements=["Any smartphone or laptop"],
        est_minutes=1,
        payment=PaymentIn(rate_inr=2, unit="task"),
    )


async def test_project_job(db: Db, admin: Doc) -> None:
    """A job that went live and whose project was later marked as a test: explore must hide it."""
    sandbox = await projects.create_project(
        db, admin, ProjectCreate(name="QA Sandbox", client="Internal", description="Smoke tests.")
    )
    await simple_live_job(
        db,
        admin,
        sandbox,
        ("image_classification",),
        lambda seq: {"image_url": SAMPLE["image"]},
        assessment=None,
        title="[TEST] Do not show on explore",
        summary="Internal smoke-test job.",
        language="en",
        overview=overview("Testing.", "Testing.", "Testing."),
        payment=PaymentIn(rate_inr=1, unit="task"),
    )
    await projects.patch_project(db, admin, sandbox["_id"], ProjectPatch(rev=sandbox["rev"], is_test=True))


async def seed(db: Db) -> None:
    await migrate(db)
    people = await make_users(db)
    admin = people["aditi"]
    voice = await projects.create_project(
        db,
        admin,
        ProjectCreate(
            name="Bharat Voice",
            client="Sarvam-class speech lab",
            description="Hindi + Tamil conversational speech: transcription and TTS evaluation.",
        ),
    )
    robot = await projects.create_project(
        db,
        admin,
        ProjectCreate(
            name="Atlas Egocentric",
            client="Humanoid robotics startup",
            description="First-person kitchen and workshop video, labelled into atomic actions.",
        ),
    )
    llm = await projects.create_project(
        db,
        admin,
        ProjectCreate(
            name="Sutra Evaluations",
            client="Indic LLM lab",
            description="Preference data and image labels for multilingual models.",
        ),
    )
    await projects.set_members(
        db, admin, voice["_id"], [people["rohan"]["_id"], people["meera"]["_id"], people["kabir"]["_id"]]
    )
    await projects.set_members(db, admin, robot["_id"], [people["rohan"]["_id"], people["kabir"]["_id"]])
    await projects.set_members(db, admin, llm["_id"], [people["rohan"]["_id"], people["kabir"]["_id"]])

    await hindi_stt(db, admin, voice, people["arjun"])

    ego = await new_job(
        db,
        admin,
        robot,
        ("egocentric_actions",),
        title="Kitchen action segmentation",
        summary="Mark every hand action in first-person cooking videos.",
        language="en",
        overview=overview(
            "Mark the start and end of every hand action in cooking videos.",
            "Draft — not hiring yet.",
            "To be decided.",
        ),
        requirements=["Desktop browser", "Patience with video timelines"],
        est_minutes=20,
    )
    lifecycle = Lifecycle.model_validate(ego["lifecycle"])
    lifecycle.tasks.distribution = "consensus"
    await configure(db, admin, ego, lifecycle=lifecycle)
    await set_form(db, admin, ego, "assessment", [forms.make_block("video_segments")], publish=False)
    await set_form(
        db,
        admin,
        ego,
        "task",
        [forms.make_block("instructions"), forms.make_block("video_segments"), forms.make_block("trajectory_rating")],
        publish=False,
    )

    await more_jobs(db, admin, voice, robot, llm)
    await test_project_job(db, admin)


async def main(reset: bool) -> None:
    settings = get_settings()
    client = connect(settings.mongodb_uri)
    try:
        db = client[settings.mongodb_db]
        if reset:
            # Empty every collection but keep its indexes, so APIs and workers can stay running during a reset.
            for name in c.ALL:
                await db[name].delete_many({})
        elif await db[c.USERS].find_one({}):
            print("seed: database already has users; pass --reset to wipe and reseed")
            return
        await seed(db)
        counts = {name: await db[name].count_documents({}) for name in c.ALL}
        print("seed: done", counts)
        print(f"seed: console password for all staff is {DEMO_PASSWORD!r}; contributor OTP is 000000")
    finally:
        await client.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m app.seed")
    parser.add_argument("--reset", action="store_true", help="empty every collection first (indexes are kept)")
    asyncio.run(main(parser.parse_args().reset))
