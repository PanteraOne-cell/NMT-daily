"""Builds src/questions.json for the mobile app.

Sources: the bot's bank/*.json, past NMT papers from content/nmt.json and our own
explanations from content/explanations/*.json. Bank questions go through the bot's
cleaning and filtering rules, plus stricter checks for questions that make no sense
without a picture or formatting the bank does not have.
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from send_telegram import NEEDS_IMAGE_KW, _has_image_options, clean  # noqa: E402
from subjects import SUBJECT_NAMES  # noqa: E402

MOBILE = Path(__file__).resolve().parents[1]
OUT = MOBILE / "src" / "questions.json"

MISSING_IMAGE_KW = [*NEEDS_IMAGE_KW, "зображен", "на малюнку", "картосхем", "світлин"]
LETTERS = set("АБВГД")
# The bank stores plain text, so questions about bold or underlined letters lost their point
LOST_FORMATTING = re.compile(r"виділен|підкреслен|жирн", re.IGNORECASE)


def is_usable(q: dict, subject: str) -> bool:
    options = {k: v for k, v in q.get("options", {}).items() if v != "—"}
    if q.get("answer") not in options or len(options) < 2 or _has_image_options(q):
        return False
    if subject == "ukrainian" and LOST_FORMATTING.search(q["text"]):
        return False
    if q.get("image"):
        return True
    # Options that are bare letters point at parts of a picture
    if set(options.values()) <= LETTERS:
        return False
    text = clean(q["text"]).lower()
    return not any(kw in text for kw in MISSING_IMAGE_KW)


def tidy(text: str) -> str:
    return re.sub(r"[ \t]+", " ", clean(text)).strip()


def convert(q: dict) -> dict:
    options = [(k, tidy(v)) for k, v in q["options"].items() if v != "—"]
    out = {
        "id": q["id"],
        "type": "single",
        "topic": q.get("topic") or "Загальне",
        "text": tidy(q["text"]),
        "options": [v for _, v in options],
        "answer": [k for k, _ in options].index(q["answer"]),
        "source": q.get("source", ""),
    }
    if q.get("image"):
        out["image"] = q["image"]
    return out


def fingerprint(q: dict) -> str:
    """Same question, whatever its id or formatting."""
    parts = [q["text"], *q.get("options", [])]
    text = html.unescape(re.sub(r"<[^>]+>", "", " ".join(parts)))
    return re.sub(r"\W+", "", text).lower()


def build() -> dict:
    nmt = json.loads((MOBILE / "content" / "nmt.json").read_text(encoding="utf-8"))
    explanations = {}
    for file in sorted((MOBILE / "content" / "explanations").glob("*.json")):
        explanations.update(json.loads(file.read_text(encoding="utf-8")))

    subjects, renamed = [], {}
    for key, name in SUBJECT_NAMES.items():
        bank = json.loads((ROOT / "bank" / f"{key}.json").read_text(encoding="utf-8"))
        questions = {q["id"]: convert(q) for q in bank["questions"] if is_usable(q, key)}
        by_text = {}
        for q in questions.values():
            if "image" not in q:
                by_text.setdefault(fingerprint(q), q["id"])
        # A past paper's version wins: it keeps the formatting and every picture.
        # It takes over the bank's id, so answers people already gave still count.
        for q in nmt["questions"]:
            if q["subject"] != key:
                continue
            q = {k: v for k, v in q.items() if k != "subject"}
            if q["id"] not in questions and "<img" not in json.dumps(q):
                twin = by_text.get(fingerprint(q))
                if twin and questions[twin].get("type", "single") == q["type"]:
                    renamed[q["id"]] = twin
                    q["id"] = twin
            questions[q["id"]] = q
        for q in questions.values():
            if q["id"] in explanations:
                q["explanation"] = explanations[q["id"]]
        subjects.append({"key": key, "name": name, "questions": list(questions.values())})

    tests = [{**t, "questions": [renamed.get(i, i) for i in t["questions"]]} for t in nmt["tests"]]
    return {"subjects": subjects, "tests": tests}


if __name__ == "__main__":
    data = build()
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for s in data["subjects"]:
        print(f"{s['name']}: {len(s['questions'])}")
