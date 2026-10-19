"""gradeBlocks parity with the prototype."""

from app.services.grading import grade_blocks, word_similarity


def block(type_: str, correct: object, points: float = 1, id_: str = "b") -> dict[str, object]:
    return {"id": id_, "type": type_, "correct": correct, "points": points}


def test_word_similarity() -> None:
    assert word_similarity("this is a sample audio file", "This is a sample, audio file!") == 1
    assert word_similarity("this is a audio file", "this is a sample audio file") == 1 - 1 / 6
    assert word_similarity("", "") == 1


def test_choices_ranking_pairwise() -> None:
    assert grade_blocks([block("multi_choice", ["A", "B"])], {"b": ["B", "A"]}) == 100
    assert grade_blocks([block("multi_choice", ["A", "B"])], {"b": ["A"]}) == 0
    assert grade_blocks([block("ranking", ["x", "y"])], {"b": ["x", "y"]}) == 100
    assert grade_blocks([block("ranking", ["x", "y"])], {"b": ["y", "x"]}) == 0
    assert grade_blocks([block("pairwise", "A")], {"b": {"choice": "a"}}) == 100
    assert grade_blocks([block("single_choice", "Yes")], {"b": " yes "}) == 100


def test_partial_and_ungradable() -> None:
    blocks = [block("single_choice", "A", 1, "q1"), block("transcribe", "one two three four", 2, "q2")]
    assert grade_blocks(blocks, {"q1": "A", "q2": "one two three"}) == 83  # (1 + 2 * 0.75) / 3
    assert grade_blocks([block("long_text", "x"), block("image_prompt", None)], {}) is None
    assert grade_blocks([block("single_choice", None)], {"b": "A"}) is None


def test_devanagari_marks_are_kept() -> None:
    assert word_similarity("मेरा नाम", "मेरा नाम") == 1
    assert word_similarity("मरा नम", "मेरा नाम") == 0
