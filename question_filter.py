"""Decides whether a bank question can be answered as the bot shows it."""
import re

NEEDS_IMAGE_KW = [
    "на рисунку", "на фото", "позначено буквою",
    "зображен", "на малюнку", "на діаграмі", "на карті", "на схемі",
    "картосхем", "світлин",
]
# The bank stores plain text, so "the underlined letter" no longer points at anything
LOST_FORMATTING = re.compile(r"виділен|підкреслен|жирн", re.IGNORECASE)
PLACEHOLDER = "—"

_IMAGE_OPTION = re.compile(r"^https?://|^/doc/images", re.IGNORECASE)
_LETTERS = set("АБВГД")


def has_image_options(q: dict) -> bool:
    """True when answer options are image URLs, not displayable text."""
    return any(_IMAGE_OPTION.match(str(v)) for v in q.get("options", {}).values())


def is_answerable(q: dict, subject: str) -> bool:
    options = {k: v for k, v in q.get("options", {}).items() if v != PLACEHOLDER}
    if q.get("answer") not in options or has_image_options(q):
        return False
    text = q.get("text", "").lower()
    if subject == "ukrainian" and LOST_FORMATTING.search(text):
        return False
    if q.get("image") or q.get("image_url"):
        return True
    if set(options.values()) <= _LETTERS:      # bare letters point at parts of a picture
        return False
    return not any(kw in text for kw in NEEDS_IMAGE_KW)
