"""Auto-grading, ported from gradeBlocks in web/src/studio/store.ts."""

import unicodedata
from typing import Any

from app.templates.registry import GRADABLE_BLOCKS


def norm(value: Any) -> str:
    """Lowercase, drop punctuation, collapse whitespace.

    Unlike the prototype we keep combining marks (Unicode category M): stripping them would
    erase Devanagari vowel signs and make different Hindi words compare equal.
    """
    text = "" if value is None else str(value)
    kept = "".join(ch for ch in text.lower() if ch.isspace() or unicodedata.category(ch)[0] in "LNM")
    return " ".join(kept.split())


def word_similarity(answer: str, reference: str) -> float:
    """1 − word error rate, clipped to [0, 1]."""
    x = norm(answer).split()
    y = norm(reference).split()
    if not y:
        return 0.0 if x else 1.0
    prev = list(range(len(y) + 1))
    for i, xw in enumerate(x, 1):
        cur = [i] + [0] * len(y)
        for j, yw in enumerate(y, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (xw != yw))
        prev = cur
    return max(0.0, 1 - prev[len(y)] / len(y))


def has_key(correct: Any) -> bool:
    if isinstance(correct, list):
        return len(correct) > 0
    return correct is not None and correct != ""


def block_score(block: dict[str, Any], answer: Any) -> float:
    """Fraction 0..1 of the block's points earned."""
    kind, correct = block["type"], block.get("correct")
    if kind == "multi_choice":
        have = set(answer) if isinstance(answer, list) else set()
        return 1.0 if have == set(correct or []) else 0.0
    if kind == "transcribe":
        return word_similarity(str(answer or ""), str(correct))
    if kind == "ranking":
        return 1.0 if answer == correct else 0.0
    if kind == "pairwise":
        answer = answer.get("choice") if isinstance(answer, dict) else None
    return 1.0 if norm(answer) == norm(correct) else 0.0


def grade_blocks(blocks: list[dict[str, Any]], answers: dict[str, Any]) -> int | None:
    """Score 0–100 over gradable blocks that carry an answer key; None if nothing is gradable."""
    total = got = 0.0
    for block in blocks:
        if block["type"] not in GRADABLE_BLOCKS or not has_key(block.get("correct")):
            continue
        points = block.get("points") or 1
        total += points
        got += points * block_score(block, answers.get(block["id"]))
    if not total:
        return None
    return int(got / total * 100 + 0.5)  # Math.round semantics (half up)


def with_gold(blocks: list[dict[str, Any]], gold_answers: dict[str, Any]) -> list[dict[str, Any]]:
    """Task blocks with a gold item's answers used as the answer key."""
    return [{**b, "correct": gold_answers[b["id"]]} if b["id"] in gold_answers else b for b in blocks]
