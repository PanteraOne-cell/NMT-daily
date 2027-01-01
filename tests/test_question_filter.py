from question_filter import is_answerable


def q(**kw):
    return {"text": "Скільки?", "options": {"A": "1", "B": "2", "C": "—"}, "answer": "A", **kw}


def test_plain_question():
    assert is_answerable(q(), "math")


def test_letter_options_need_an_image():
    letters = q(options={"A": "А", "B": "Б", "C": "В"})
    assert not is_answerable(letters, "history")
    assert is_answerable({**letters, "image": "https://e.com/1.png"}, "history")


def test_lost_formatting_matters_only_in_ukrainian():
    lost = q(text="Літеру виділено правильно в рядку")
    assert not is_answerable(lost, "ukrainian")
    assert is_answerable(lost, "biology")


def test_placeholder_answer():
    assert not is_answerable(q(answer="C"), "math")
