import json
import pytest


def test_no_image_needed_without_url(monkeypatch, tmp_path):
    """Questions requiring an image but lacking one are filtered out."""
    from send_telegram import load_question

    questions = [
        {"id": "q1", "text": "на рисунку показано схему", "options": {"A": "так"}, "answer": "A"},
        {"id": "q2", "text": "Яка формула правильна?",    "options": {"A": "x²"},  "answer": "A"},
        {
            "id": "q3",
            "text": "на рисунку показано графік",
            "options": {"A": "так"},
            "answer": "A",
            "image_url": "https://example.com/img.png",
        },
    ]
    bank_dir = tmp_path / "bank"
    bank_dir.mkdir()
    (bank_dir / "math.json").write_text(json.dumps({"questions": questions}), encoding="utf-8")
    monkeypatch.chdir(tmp_path)

    selected_ids = {load_question("math")["id"] for _ in range(60)}
    assert "q1" not in selected_ids, "question needing image without url must be filtered"
    assert selected_ids <= {"q2", "q3"}


def test_image_options_filtered(monkeypatch, tmp_path):
    """Questions whose answer options are image URLs must be excluded."""
    from send_telegram import load_question

    questions = [
        {
            "id": "img_opts",
            "text": "Позначте зображення човна",
            "options": {
                "A": "https://zno.osvita.ua/doc/images/1.png",
                "B": "https://zno.osvita.ua/doc/images/2.png",
                "C": "https://zno.osvita.ua/doc/images/3.png",
                "D": "https://zno.osvita.ua/doc/images/4.png",
            },
            "answer": "A",
            "image": "https://zno.osvita.ua/doc/images/task.png",
        },
        {"id": "normal", "text": "Звичайне питання", "options": {"A": "так"}, "answer": "A"},
    ]
    bank_dir = tmp_path / "bank"
    bank_dir.mkdir()
    (bank_dir / "math.json").write_text(json.dumps({"questions": questions}), encoding="utf-8")
    monkeypatch.chdir(tmp_path)

    selected_ids = {load_question("math")["id"] for _ in range(40)}
    assert "img_opts" not in selected_ids, "question with image-URL options must be filtered"
    assert selected_ids == {"normal"}


def test_zображення_kw_filtered_without_image(monkeypatch, tmp_path):
    """Questions with 'зображення' in text and no image must be filtered."""
    from send_telegram import load_question

    questions = [
        {
            "id": "blind",
            "text": "Позначте зображення, на якому показано...",
            "options": {"A": "варіант"},
            "answer": "A",
        },
        {"id": "ok", "text": "Звичайне питання", "options": {"A": "так"}, "answer": "A"},
    ]
    bank_dir = tmp_path / "bank"
    bank_dir.mkdir()
    (bank_dir / "math.json").write_text(json.dumps({"questions": questions}), encoding="utf-8")
    monkeypatch.chdir(tmp_path)

    selected_ids = {load_question("math")["id"] for _ in range(40)}
    assert "blind" not in selected_ids
    assert selected_ids == {"ok"}


def test_sent_tracking_excludes_recent(monkeypatch, tmp_path):
    """load_question skips questions that appear in data/sent.json."""
    from send_telegram import load_question

    questions = [
        {"id": "q1", "text": "Питання 1", "options": {"A": "варіант"}, "answer": "A"},
        {"id": "q2", "text": "Питання 2", "options": {"A": "варіант"}, "answer": "A"},
    ]
    bank_dir = tmp_path / "bank"
    bank_dir.mkdir()
    (bank_dir / "math.json").write_text(json.dumps({"questions": questions}), encoding="utf-8")

    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "sent.json").write_text(json.dumps({"sent": ["q1"]}), encoding="utf-8")

    monkeypatch.chdir(tmp_path)

    selected = {load_question("math")["id"] for _ in range(40)}
    assert selected == {"q2"}, "recently sent q1 must be excluded"


def test_sent_tracking_fallback(monkeypatch, tmp_path):
    """When all questions were sent recently, fall back to the full pool."""
    from send_telegram import load_question

    questions = [{"id": "q1", "text": "X", "options": {"A": "a"}, "answer": "A"}]
    bank_dir = tmp_path / "bank"
    bank_dir.mkdir()
    (bank_dir / "math.json").write_text(json.dumps({"questions": questions}), encoding="utf-8")

    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "sent.json").write_text(json.dumps({"sent": ["q1"]}), encoding="utf-8")

    monkeypatch.chdir(tmp_path)

    q = load_question("math")
    assert q["id"] == "q1"


def test_load_question_raises_when_no_valid(monkeypatch, tmp_path):
    """load_question raises ValueError when bank has no valid questions."""
    from send_telegram import load_question

    questions = [
        {"id": "bad", "text": "на рисунку", "options": {"A": "x"}, "answer": "A"},  # needs image
    ]
    bank_dir = tmp_path / "bank"
    bank_dir.mkdir()
    (bank_dir / "math.json").write_text(json.dumps({"questions": questions}), encoding="utf-8")
    monkeypatch.chdir(tmp_path)

    with pytest.raises(ValueError, match="No valid questions"):
        load_question("math")


# ── shared mock helper ────────────────────────────────────────────────────────

def _make_mock(monkeypatch, tmp_path):
    """Returns (send_telegram module, calls list).
    calls: list of (endpoint, json_payload) in call order.
    """
    import send_telegram

    calls: list[tuple[str, dict]] = []

    class MockResp:
        ok = True
        def raise_for_status(self): pass
        def json(self): return {"result": {"message_id": 42}}

    def mock_post(endpoint, **kwargs):
        calls.append((endpoint, kwargs.get("json", {})))
        return MockResp()

    monkeypatch.setattr(send_telegram, "_post", mock_post)
    monkeypatch.setattr(send_telegram, "_load_sent", lambda: set())
    monkeypatch.setattr(send_telegram, "_save_sent", lambda _id: None)

    return send_telegram, calls


def test_send_to_no_image(monkeypatch, tmp_path):
    """No image: sendMessage → sendPoll (2 steps)."""
    st, calls = _make_mock(monkeypatch, tmp_path)

    q = {
        "id": "test_1",
        "text": "Яке значення має вираз?",
        "options": {"A": "1", "B": "2", "C": "3", "D": "4", "E": "5"},
        "answer": "C",
    }
    st.send_to("@channel", "math", q)

    endpoints = [ep for ep, _ in calls]
    assert endpoints == ["sendMessage", "sendPoll"], endpoints
    poll = calls[1][1]
    assert poll["type"] == "quiz"
    assert poll["is_anonymous"] is True
    assert poll["correct_option_id"] == 2   # "C" is index 2 of A-E
    assert poll["reply_parameters"] == {"message_id": 42}


def test_send_to_with_image(monkeypatch, tmp_path):
    """With image: sendPhoto(caption) → sendPoll (2 steps)."""
    st, calls = _make_mock(monkeypatch, tmp_path)

    q = {
        "id": "test_2",
        "text": "Що зображено на рисунку?",
        "options": {"A": "1", "B": "2", "C": "3", "D": "4", "E": "5"},
        "answer": "B",
        "image": "https://example.com/img.png",
    }
    st.send_to("@channel", "biology", q)

    endpoints = [ep for ep, _ in calls]
    assert endpoints == ["sendPhoto", "sendPoll"], endpoints
    photo = calls[0][1]
    assert "caption" in photo
    assert photo["parse_mode"] == "MarkdownV2"
    assert "Що зображено на рисунку" in photo["caption"]
    assert calls[1][1]["reply_parameters"] == {"message_id": 42}


def test_send_to_filters_placeholder_options(monkeypatch, tmp_path):
    """Poll options with value '—' must be excluded."""
    st, calls = _make_mock(monkeypatch, tmp_path)

    q = {
        "id": "test_3",
        "text": "Питання з 4 варіантами",
        "options": {"A": "один", "B": "два", "C": "три", "D": "чотири", "E": "—"},
        "answer": "B",
    }
    st.send_to("@channel", "math", q)

    poll = next(p for ep, p in calls if ep == "sendPoll")
    assert len(poll["options"]) == 4, "placeholder '—' option must be removed"
    texts = [o["text"] for o in poll["options"]]
    assert all(t != "—" for t in texts)
    assert poll["correct_option_id"] == 1   # "B" is index 1 of 4


def test_strip_latex_applied_to_caption(monkeypatch, tmp_path):
    """LaTeX in question text must be converted, not shown raw."""
    st, calls = _make_mock(monkeypatch, tmp_path)

    q = {
        "id": "test_4",
        "text": r"Обчисліть \(\sqrt{9}\)",
        "options": {"A": "3", "B": "9", "C": "—", "D": "—", "E": "—"},
        "answer": "A",
    }
    st.send_to("@channel", "math", q)

    msg_text = calls[0][1]["text"]
    assert r"\sqrt" not in msg_text, "raw LaTeX must not appear in message"
    assert "√" in msg_text


def test_send_to_label_contains_emoji_and_name(monkeypatch, tmp_path):
    """send_to must include subject emoji and Ukrainian name in message."""
    st, calls = _make_mock(monkeypatch, tmp_path)

    q = {"id": "t5", "text": "Питання", "options": {"A": "x"}, "answer": "A"}
    st.send_to("@channel", "math", q)

    msg_text = calls[0][1]["text"]
    assert "📐" in msg_text
    assert "Математика" in msg_text


def test_main_4_subjects_all_chats(monkeypatch, tmp_path):
    """main() sends every subject to every chat: 4 subjects × 2 chats = 8 polls."""
    import send_telegram

    bank_dir = tmp_path / "bank"
    bank_dir.mkdir()
    for subj in ["math", "ukrainian", "history", "biology"]:
        qs = [{"id": f"{subj}_1", "text": "Q", "options": {"A": "x"}, "answer": "A"}]
        (bank_dir / f"{subj}.json").write_text(
            json.dumps({"questions": qs}), encoding="utf-8"
        )
    monkeypatch.chdir(tmp_path)

    calls: list[tuple[str, dict]] = []

    class MockResp:
        ok = True
        def raise_for_status(self): pass
        def json(self): return {"result": {"message_id": 1}}

    monkeypatch.setattr(send_telegram, "_post",
                        lambda ep, **kw: (calls.append((ep, kw.get("json", {}))), MockResp())[1])
    monkeypatch.setattr(send_telegram, "_load_sent", lambda: set())
    monkeypatch.setattr(send_telegram, "_save_sent", lambda _: None)
    monkeypatch.setattr(send_telegram, "CHAT_IDS", ["chat1", "chat2"])
    monkeypatch.setattr(send_telegram, "time", __import__("unittest.mock", fromlist=["MagicMock"]).MagicMock())

    send_telegram.main()

    poll_calls = [(ep, p) for ep, p in calls if ep == "sendPoll"]
    assert len(poll_calls) == 8, f"expected 8 sendPoll, got {len(poll_calls)}"

    chat_ids_polled = {p["chat_id"] for _, p in poll_calls}
    assert chat_ids_polled == {"chat1", "chat2"}, "both chats must receive polls"


# ── limits, failures, explanations ────────────────────────────────────────────

def _q(**kw):
    return {"id": "x1", "text": "Питання?", "options": {"A": "так", "B": "ні"}, "answer": "B", **kw}


def test_long_caption_moves_text_to_its_own_message(monkeypatch, tmp_path):
    """Telegram rejects captions over 1024 characters; the poll must reply to the text."""
    st, calls = _make_mock(monkeypatch, tmp_path)
    st.send_to("@c", "ukrainian", _q(text="а" * 1100, image="https://e.com/1.png"))

    assert [ep for ep, _ in calls] == ["sendPhoto", "sendMessage", "sendPoll"]
    assert len(calls[0][1]["caption"]) < 100
    assert "а" * 1100 in calls[1][1]["text"]


def test_long_options_are_listed_in_message(monkeypatch, tmp_path):
    st, calls = _make_mock(monkeypatch, tmp_path)
    st.send_to("@c", "history", _q(options={"A": "коротка", "B": "д" * 150, "C": "—"}))

    assert "д" * 150 in calls[0][1]["text"]
    assert [o["text"] for o in calls[1][1]["options"]] == ["А", "Б"]
    assert calls[1][1]["correct_option_id"] == 1


def test_short_explanation_goes_into_quiz(monkeypatch, tmp_path):
    st, calls = _make_mock(monkeypatch, tmp_path)
    monkeypatch.chdir(tmp_path)
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "explanations.json").write_text('{"x1": "Бо так"}', encoding="utf-8")
    st.send_to("@c", "math", _q())

    assert calls[-1][0] == "sendPoll"
    assert calls[-1][1]["explanation"] == "Бо так"


def test_long_explanation_is_a_spoiler(monkeypatch, tmp_path):
    st, calls = _make_mock(monkeypatch, tmp_path)
    monkeypatch.chdir(tmp_path)
    st.send_to("@c", "math", _q(explanation="я" * 300))

    assert [ep for ep, _ in calls] == ["sendMessage", "sendPoll", "sendMessage"]
    assert "explanation" not in calls[1][1]
    assert "||" + "я" * 300 + "||" in calls[2][1]["text"]


def _failing_env(monkeypatch, tmp_path, fails):
    """main() environment where `fails(endpoint, payload)` decides what Telegram rejects."""
    import requests
    import send_telegram as st

    (tmp_path / "bank").mkdir()
    for subj in st.SUBJECTS:
        qs = [_q(id=f"{subj}_{i}", text=f"{subj} {i}") for i in range(3)]
        (tmp_path / "bank" / f"{subj}.json").write_text(json.dumps({"questions": qs}), encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    calls = []

    class MockResp:
        def json(self): return {"result": {"message_id": 1}}

    def post(endpoint, **kw):
        calls.append((endpoint, kw["json"]))
        if fails(endpoint, kw["json"]):
            raise requests.HTTPError("400")
        return MockResp()

    monkeypatch.setattr(st, "_post", post)
    monkeypatch.setattr(st, "CHAT_IDS", ["chat1", "chat2"])
    monkeypatch.setattr(st.time, "sleep", lambda _: None)
    return st, calls


def test_one_broken_chat_does_not_stop_the_rest(monkeypatch, tmp_path):
    st, calls = _failing_env(monkeypatch, tmp_path, lambda ep, p: p["chat_id"] == "chat1")
    st.main()
    assert sum(ep == "sendPoll" and p["chat_id"] == "chat2" for ep, p in calls) == 4


def test_broken_subject_does_not_stop_the_rest(monkeypatch, tmp_path):
    """Every question of one subject is rejected: others are sent, the run is marked failed."""
    st, calls = _failing_env(
        monkeypatch, tmp_path, lambda ep, p: ep == "sendMessage" and "math" in p["text"])
    with pytest.raises(SystemExit, match="math"):
        st.main()
    assert sum(ep == "sendPoll" for ep, _ in calls) == 6     # 3 subjects × 2 chats
    sent = json.loads((tmp_path / "data" / "sent.json").read_text(encoding="utf-8"))["sent"]
    assert sum(s.startswith("math") for s in sent) == 3, "each attempt tries another question"


def test_question_is_deleted_when_its_poll_fails(monkeypatch, tmp_path):
    st, calls = _failing_env(monkeypatch, tmp_path, lambda ep, p: ep == "sendPoll")
    with pytest.raises(SystemExit):
        st.main()
    count = [ep for ep, _ in calls].count
    assert count("deleteMessage") == count("sendMessage") > 0


def test_chat_ids_are_not_logged(monkeypatch, tmp_path, caplog):
    st, _ = _failing_env(monkeypatch, tmp_path, lambda ep, p: p["chat_id"] == "chat1")
    with caplog.at_level("INFO"):
        st.main()
    assert "chat1" not in caplog.text and "chat2" not in caplog.text


@pytest.mark.parametrize("subject", ["math", "ukrainian", "history", "biology"])
def test_whole_bank_fits_telegram_limits(monkeypatch, tmp_path, subject):
    """Every question the bot may pick is within Telegram's limits and has no raw LaTeX."""
    import re
    from pathlib import Path
    from question_filter import is_answerable
    st, calls = _make_mock(monkeypatch, tmp_path)
    bank = json.loads(Path(f"bank/{subject}.json").read_text(encoding="utf-8"))["questions"]
    usable = [q for q in bank if is_answerable(q, subject)]
    assert len(usable) > 300

    for q in usable:
        calls.clear()
        st.send_to("@c", subject, q)
        for endpoint, p in calls:
            if endpoint == "sendPoll":
                texts = [o["text"] for o in p["options"]]
                assert 2 <= len(texts) <= 12, q["id"]
                assert all(0 < st.tg_len(t) <= 100 for t in texts), q["id"]
                shown = " ".join(texts)
            else:
                shown = re.sub(r"\\([_*\[\]()~`>#+\-=|{}.!\\])", r"\1", re.sub(r"(?<!\\)\*", "", p.get("caption") or p["text"]))
                assert st.tg_len(shown) <= (1024 if "caption" in p else 4096), q["id"]
            assert not re.search(r"\\|\$\$|&\w+;", shown), (q["id"], shown)


def test_shared_explanations_fit_the_quiz(monkeypatch, tmp_path):
    """Every stored explanation belongs to a bank question and has no raw LaTeX."""
    from pathlib import Path
    import send_telegram as st
    ids = {q["id"] for s in st.SUBJECTS
           for q in json.loads(Path(f"bank/{s}.json").read_text(encoding="utf-8"))["questions"]}
    for q_id, text in json.loads(st.EXPLANATIONS_PATH.read_text(encoding="utf-8")).items():
        assert q_id in ids
        assert st.to_text(text) and "\\" not in st.to_text(text), q_id
