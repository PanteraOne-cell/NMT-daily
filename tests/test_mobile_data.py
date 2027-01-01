import importlib.util
from pathlib import Path

_SCRIPTS = Path(__file__).parent.parent / "mobile" / "scripts"


def _load(name):
    spec = importlib.util.spec_from_file_location(name, _SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


build_data = _load("build_data")
import_nmt = _load("import_nmt")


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


def test_sanitize_keeps_only_safe_markup():
    raw = '<p onclick="x()">Слово <strong>так</strong> &lt;5</p><script>1</script><img src="/doc/images/a.png" onerror="x">'
    out = import_nmt.sanitize(raw)
    assert out.startswith("Слово <b>так</b> &lt;5")
    assert '<img src="https://zno.osvita.ua/doc/images/a.png">' in out
    assert "onclick" not in out and "onerror" not in out and "<script" not in out


def test_sanitize_drops_foreign_images_and_closes_tags():
    assert import_nmt.sanitize('<img src="https://evil.example/a.png">текст <i>далі') == "текст <i>далі</i>"


def test_past_paper_replaces_bank_copy_with_same_id():
    data = build_data.build()
    for subject in data["subjects"]:
        ids = [q["id"] for q in subject["questions"]]
        assert len(ids) == len(set(ids))
    known = {q["id"] for s in data["subjects"] for q in s["questions"]}
    assert all(i in known for t in data["tests"] for i in t["questions"])
