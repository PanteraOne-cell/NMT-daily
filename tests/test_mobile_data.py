import importlib.util
from pathlib import Path

_PATH = Path(__file__).parent.parent / "mobile" / "scripts" / "build_data.py"
_spec = importlib.util.spec_from_file_location("build_data", _PATH)
build_data = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(build_data)


def make_q(**kw):
    q = {
        "id": "x", "text": "Скільки?", "answer": "C",
        "options": {"A": "1", "B": "—", "C": "3", "D": "—", "E": "—"},
    }
    q.update(kw)
    return q


def test_convert_drops_placeholders_and_keeps_answer():
    out = build_data.convert(make_q())
    assert out["options"] == ["1", "3"]
    assert out["options"][out["answer"]] == "3"


def test_letter_options_need_an_image():
    q = make_q(options={"A": "А", "B": "Б", "C": "В", "D": "Г", "E": "—"})
    assert not build_data.is_usable(q, "history")
    assert build_data.is_usable({**q, "image": "https://e.com/1.png"}, "history")


def test_lost_formatting_is_rejected_only_for_ukrainian():
    q = make_q(text="Правильно виділено букви у рядку")
    assert not build_data.is_usable(q, "ukrainian")
    assert build_data.is_usable(q, "biology")


def test_placeholder_answer_is_rejected():
    assert not build_data.is_usable(make_q(answer="B"), "math")
