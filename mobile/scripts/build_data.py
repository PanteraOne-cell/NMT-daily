"""Builds src/questions.json for the mobile app from bank/*.json.

Uses the bot's own cleaning and filtering rules, plus stricter checks for
questions that make no sense without a picture the bank does not have.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from send_telegram import NEEDS_IMAGE_KW, _has_image_options, clean  # noqa: E402
from subjects import SUBJECT_NAMES  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "src" / "questions.json"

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
        "topic": q.get("topic") or "Загальне",
        "text": tidy(q["text"]),
        "options": [v for _, v in options],
        "answer": [k for k, _ in options].index(q["answer"]),
        "source": q.get("source", ""),
    }
    if q.get("image"):
        out["image"] = q["image"]
    return out


def build() -> dict:
    subjects = []
    for key, name in SUBJECT_NAMES.items():
        bank = json.loads((ROOT / "bank" / f"{key}.json").read_text(encoding="utf-8"))
        questions = [convert(q) for q in bank["questions"] if is_usable(q, key)]
        subjects.append({"key": key, "name": name, "questions": questions})
    return {"subjects": subjects}


if __name__ == "__main__":
    data = build()
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for s in data["subjects"]:
        print(f"{s['name']}: {len(s['questions'])}")
