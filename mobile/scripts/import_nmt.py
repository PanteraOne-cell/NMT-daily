"""Imports past NMT papers from zno.osvita.ua into content/nmt.json.

Run by hand when new papers appear:  python3 scripts/import_nmt.py --cache /tmp/nmt-pages
Pages are cached, and requests are 3 seconds apart as the site's robots.txt asks.
Only the tasks and the answer key are taken, not the site's own explanations.
"""
import argparse
import html
import json
import re
import sys
import time
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from subjects import detect_topic  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "content" / "nmt.json"
SITE = "https://zno.osvita.ua"
SLUG = {"math": "mathematics", "ukrainian": "ukrmova", "history": "ukraine-history", "biology": "biology"}
TYPES = {"1": "single", "4": "match", "13": "match", "5": "order", "6": "triple", "7": "three", "8": "short"}

KEEP = {"b": "b", "strong": "b", "i": "i", "em": "i", "u": "u", "sub": "sub", "sup": "sup",
        "table": "table", "tr": "tr", "td": "td", "th": "td"}
BLOCK = {"p", "div", "br", "li", "ul", "ol"}


class Sanitizer(HTMLParser):
    """Keeps a small set of tags without attributes, plus <img src> from the site itself."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.open = [], []

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            src = dict(attrs).get("src") or ""
            url = src if src.startswith("http") else SITE + src
            if url.startswith(SITE + "/doc/images/"):
                self.out.append(f'<img src="{html.escape(url)}">')
        elif tag in KEEP:
            self.out.append(f"<{KEEP[tag]}>")
            self.open.append(KEEP[tag])
        elif tag in BLOCK:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in KEEP and KEEP[tag] in self.open:
            while True:
                last = self.open.pop()
                self.out.append(f"</{last}>")
                if last == KEEP[tag]:
                    break
        elif tag in BLOCK:
            self.out.append("\n")

    def handle_data(self, data):
        self.out.append(html.escape(re.sub(r"\s+", " ", data.replace("\xa0", " ")), quote=False))


def sanitize(raw: str) -> str:
    s = Sanitizer()
    s.feed(re.sub(r"<!--.*?-->", "", raw, flags=re.S))
    s.close()
    text = "".join(s.out) + "".join(f"</{t}>" for t in reversed(s.open))
    text = re.sub(r"<(b|i|u|sub|sup)>(\s*)</\1>", r"\2", text)
    text = re.sub(r"\s*(</?(?:table|tr|td)>)\s*", r"\1", text)
    text = re.sub(r"[ \t]*\n\s*", "\n", text)
    return re.sub(r" {2,}", " ", text).strip()


def plain(text: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", text))


def answers(chunk: str) -> list[str]:
    parts = re.split(r'<div class="answer"><span class="marker">[^<]*</span>', chunk)[1:]
    return [sanitize(re.sub(r"</div>\s*(</div>\s*)*$", "", p)) for p in parts]


def title(chunk: str) -> str:
    m = re.search(r'class="quest-title">(.*?)</div>', chunk, re.S)
    return plain(sanitize(m[1])) if m else ""


def parse_card(card: str, subject: str, slug: str) -> dict:
    def field(name):
        return re.search(rf'name="{name}" value="([^"]*)"', card)[1]

    qid, kind = field(r"q\[id\]"), TYPES[field(r"q\[tip\]")]
    result = field("result")
    start = card.index('class="question">') + len('class="question">')
    body_end = card.index("<!-- tip=")
    text = sanitize(card[start:card.rindex('<div class="clear"', start, body_end)])
    end = min(card.index(m, body_end) for m in ('<div class="clear mb10"', "two-buttons") if m in card[body_end:])
    zone = card[body_end:end]
    columns = re.split(r'<div class="answers[^"]*"[^>]*>', zone)[1:]

    q = {"id": f"{subject[:4]}_zno_{qid}", "type": kind, "topic": detect_topic(plain(text), subject),
         "text": text, "source": f"zno.osvita.ua/{slug}/{qid}", "html": True}
    index = [("abcde".index(r[-1])) for r in result.split(";")] if kind in ("single", "match", "order") else []
    if kind == "single":
        q["options"], q["answer"] = answers(columns[0]), index[0]
    elif kind == "match":
        q["rows"], q["options"], q["answer"] = answers(columns[0]), answers(columns[1]), index
        q["rowsTitle"], q["optionsTitle"] = title(columns[0]), title(columns[1])
    elif kind == "order":
        q["options"], q["answer"] = answers(columns[0]), index
    elif kind == "triple":
        q["groups"] = [{"title": title(c), "options": answers(c)} for c in columns]
        q["answer"] = [int(r) - 1 for r in result.split(";")]
    elif kind == "three":
        q["options"], q["answer"] = answers(columns[0]), sorted(int(r) - 1 for r in result.split(";"))
    else:
        q["answer"] = result
    return q


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", type=Path, required=True)
    cache = ap.parse_args().cache
    cache.mkdir(parents=True, exist_ok=True)

    def page(path: str) -> str:
        file = cache / (path.strip("/").replace("/", "_") + ".html")
        if not file.exists():
            req = urllib.request.Request(f"{SITE}/{path}", headers={"User-Agent": "nmt-daily/1.0"})
            file.write_bytes(urllib.request.urlopen(req, timeout=30).read())
            time.sleep(3)
        return file.read_text(encoding="utf-8")

    tests, questions = [], {}
    for subject, slug in SLUG.items():
        for num, name in re.findall(rf'href="/{slug}/(\d+)/"[^>]*>(.*?)</a>', page(f"{slug}/"), re.S):
            name = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", name)).strip()
            m = re.match(r"НМТ онлайн (\d{4}) року .*– (.+)$", name)
            if not m:
                continue
            ids = []
            for card in re.split(r'(?=<div class="task-card)', page(f"{slug}/{num}/"))[1:]:
                q = parse_card(card, subject, slug)
                questions[q["id"]] = {"subject": subject, **q}
                ids.append(q["id"])
            tests.append({"id": f"{slug}/{num}", "subject": subject, "year": int(m[1]), "session": m[2], "questions": ids})
            print(name, len(ids))
    OUT.write_text(json.dumps({"tests": tests, "questions": list(questions.values())}, ensure_ascii=False, indent=0), encoding="utf-8")
    print(len(tests), "tests,", len(questions), "questions")


if __name__ == "__main__":
    main()
