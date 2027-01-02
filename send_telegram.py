import html
import json
import logging
import random
import os
import re
import time
import requests
from pathlib import Path
from dotenv import load_dotenv

from latex_text import latex_to_text
from question_filter import NEEDS_IMAGE_KW, PLACEHOLDER, is_answerable  # noqa: F401
from question_filter import has_image_options as _has_image_options  # noqa: F401
from subjects import SUBJECT_NAMES, SUBJECT_EMOJIS

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
log = logging.getLogger(__name__)

BOT_TOKEN = os.getenv("BOT_TOKEN")
CHAT_IDS = [cid.strip() for cid in os.getenv("CHAT_IDS", "").split(",") if cid.strip()]

SUBJECTS = list(SUBJECT_NAMES.keys())

SENT_PATH         = Path("data/sent.json")
EXPLANATIONS_PATH = Path("data/explanations.json")
# All subjects share the window: 1200 is about 300 questions per subject
SENT_WINDOW = 1200

# Telegram limits, counted in UTF-16 units
CAPTION_LIMIT     = 1024
OPTION_LIMIT      = 100
EXPLANATION_LIMIT = 200

OPTION_LETTERS = "АБВГД"
# How many different questions to try when Telegram rejects one in every chat
QUESTION_ATTEMPTS = 3


def clean(text: str) -> str:
    # Double unescape: some source data has double-encoded HTML entities
    text = html.unescape(str(text))
    text = html.unescape(text)
    text = text.replace("\xa0", " ")
    return text


def tg_len(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def to_text(text: str) -> str:
    """Bank text as a reader should see it: no HTML entities, no LaTeX."""
    text = latex_to_text(clean(text))
    text = re.sub(r"[ \t]+", " ", text).strip()
    if re.search(r"\bI\. .*\bII\. ", text, re.DOTALL):
        text = re.sub(r"\s+(?=(?:I{1,3}|IV|V)\. )", "\n", text)   # statements I, II, III
    return text


def _escape_md(text: str) -> str:
    return re.sub(r'([_*\[\]()~`>#+\-=|{}.!\\])', r'\\\1', str(text))


# ── sent-question tracking ────────────────────────────────────────────────────

def _load_sent() -> set[str]:
    if SENT_PATH.exists():
        return set(json.loads(SENT_PATH.read_text(encoding="utf-8")).get("sent", []))
    return set()


def _save_sent(q_id: str) -> None:
    SENT_PATH.parent.mkdir(exist_ok=True)
    data = json.loads(SENT_PATH.read_text(encoding="utf-8")) if SENT_PATH.exists() else {"sent": []}
    sent_list: list[str] = data["sent"]
    if q_id not in sent_list:
        sent_list.append(q_id)
    data["sent"] = sent_list[-SENT_WINDOW:]
    SENT_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


# ── core helpers ──────────────────────────────────────────────────────────────

def load_question(subject: str) -> dict:
    path = Path(f"bank/{subject}.json")
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    questions = data["questions"] if isinstance(data, dict) else data

    valid = [q for q in questions if is_answerable(q, subject)]
    if not valid:
        raise ValueError(f"No valid questions in {subject}")

    recently_sent = _load_sent()
    unsent = [q for q in valid if q.get("id") not in recently_sent]
    return random.choice(unsent if unsent else valid)


def _post(endpoint: str, **kwargs) -> requests.Response:
    url = f"https://api.telegram.org/bot{BOT_TOKEN}/{endpoint}"
    delay = 2.0
    for attempt in range(3):
        try:
            resp = requests.post(url, timeout=15, **kwargs)
        except requests.RequestException as exc:
            if attempt == 2:
                raise
            log.warning("[%s] network error (attempt %d): %s", endpoint, attempt + 1, exc)
            time.sleep(delay)
            delay *= 2
            continue
        if resp.status_code == 429:
            retry_after = int(resp.headers.get("Retry-After", delay))
            log.warning("[%s] rate-limited, retry in %ds", endpoint, retry_after)
            time.sleep(retry_after)
            continue
        if resp.status_code >= 500 and attempt < 2:
            log.warning("[%s] Telegram %s, retry in %ds", endpoint, resp.status_code, delay)
            time.sleep(delay)
            delay *= 2
            continue
        if not resp.ok:
            log.error("Telegram error %s: %s %s", endpoint, resp.status_code, resp.text)
        resp.raise_for_status()
        return resp
    resp.raise_for_status()  # unreachable, satisfies type checkers
    return resp


def load_explanation(q: dict) -> str:
    """Explanation from the shared file, or the one stored with the question."""
    shared = {}
    if EXPLANATIONS_PATH.exists():
        shared = json.loads(EXPLANATIONS_PATH.read_text(encoding="utf-8"))
    return to_text(shared.get(q.get("id")) or q.get("explanation") or "")


def _message_id(resp: requests.Response) -> int:
    return resp.json()["result"]["message_id"]


def _send_text(chat_id: str, text: str, **extra) -> int:
    return _message_id(_post("sendMessage", json={
        "chat_id":              chat_id,
        "text":                 text,
        "parse_mode":           "MarkdownV2",
        "link_preview_options": {"is_disabled": True},
        **extra,
    }))


def send_to(chat_id: str, subject: str, q: dict):
    label = f"{SUBJECT_EMOJIS.get(subject, '')} {SUBJECT_NAMES.get(subject, subject)}"
    header = f"*{_escape_md(label)}*"
    image_url = q.get("image") or q.get("image_url")

    pairs = [(k, to_text(v)) for k, v in q["options"].items() if v != PLACEHOLDER]
    options = [v for _, v in pairs]
    correct_option_id = [k for k, _ in pairs].index(q["answer"])

    body = f"❓ {to_text(q['text'])}"
    if any(tg_len(o) > OPTION_LIMIT for o in options):
        # Too long for poll buttons: full answers go in the message, letters in the poll
        letters = OPTION_LETTERS[:len(options)]
        body += "\n\n" + "\n\n".join(f"{ltr}) {o}" for ltr, o in zip(letters, options))
        options = list(letters)

    explanation = load_explanation(q)
    sent_ids: list[int] = []
    try:
        # Step 1 — the question
        text = f"{header}\n\n{_escape_md(body)}"
        if image_url:
            fits = tg_len(f"{label}\n\n{body}") <= CAPTION_LIMIT
            sent_ids.append(_message_id(_post("sendPhoto", json={
                "chat_id":    chat_id,
                "photo":      image_url,
                "caption":    text if fits else header,
                "parse_mode": "MarkdownV2",
            })))
            if not fits:
                sent_ids.append(_send_text(chat_id, _escape_md(body)))
        else:
            sent_ids.append(_send_text(chat_id, text))

        # Step 2 — the quiz
        poll = {
            "chat_id":           chat_id,
            "question":          "Оберіть правильну відповідь:",
            "options":           [{"text": o} for o in options],
            "type":              "quiz",
            "correct_option_id": correct_option_id,
            "is_anonymous":      True,
            "reply_parameters":  {"message_id": sent_ids[-1]},
        }
        if explanation and tg_len(explanation) <= EXPLANATION_LIMIT:
            poll["explanation"] = re.sub(r"\s*\n\s*", " ", explanation)
        poll_id = _message_id(_post("sendPoll", json=poll))
    except Exception:
        _delete_messages(chat_id, sent_ids)   # a question without its quiz is useless
        raise

    # Step 3 — an explanation too long for the quiz goes under a spoiler
    if explanation and "explanation" not in poll:
        try:
            _send_text(
                chat_id,
                f"💡 Пояснення: ||{_escape_md(explanation)}||",
                reply_parameters={"message_id": poll_id},
                disable_notification=True,
            )
        except requests.RequestException:
            log.warning("Explanation for %s was not sent", q.get("id"))


def _delete_messages(chat_id: str, message_ids: list[int]) -> None:
    for message_id in message_ids:
        try:
            _post("deleteMessage", json={"chat_id": chat_id, "message_id": message_id})
        except requests.RequestException:
            log.warning("Could not delete an unfinished question")


def send_subject(subject: str) -> bool:
    """Send one question to every chat. True if at least one chat received it."""
    for _ in range(QUESTION_ATTEMPTS):
        q = load_question(subject)
        delivered = 0
        for i, chat_id in enumerate(CHAT_IDS, start=1):
            if i > 1:
                time.sleep(1)
            # Chats are logged by number: Actions logs of a public repo are public
            try:
                send_to(chat_id, subject, q)
            except requests.RequestException as exc:
                status = getattr(exc.response, "status_code", None) or type(exc).__name__
                log.error("FAILED [chat %d]: %s %s (%s)", i, subject, q.get("id"), status)
                continue
            delivered += 1
            log.info("OK [chat %d]: %s %s", i, subject, q.get("id"))
        # Also remembers a rejected question, so that the next attempt picks another one
        _save_sent(q.get("id", ""))
        if delivered:
            return True
    return False


def main():
    log.info("Starting...")
    if not CHAT_IDS:
        log.error("CHAT_IDS not set in .env")
        return

    subjects = list(SUBJECTS)
    random.shuffle(subjects)

    failed = []
    for subject in subjects:
        try:
            delivered = send_subject(subject)
        except (OSError, ValueError, KeyError) as exc:      # unreadable or empty bank
            log.error("FAILED %s: %s", subject, exc)
            delivered = False
        if not delivered:
            failed.append(subject)
        time.sleep(2)
    if failed:
        raise SystemExit(f"Not sent: {', '.join(failed)}")


if __name__ == "__main__":
    main()
