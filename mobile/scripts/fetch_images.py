"""Downloads question pictures into images/ and lists them in src/images.json.

The app bundles them, so it works without internet. Files are kept between runs, and a
picture that fails to download is loaded from the site when the question is shown.
"""
import hashlib
import io
import json
import re
import time
import urllib.request
from pathlib import Path

from PIL import Image

MOBILE = Path(__file__).resolve().parents[1]
DIR = MOBILE / "images"
MAX_WIDTH = 1000


def shrink(raw: bytes) -> bytes:
    img = Image.open(io.BytesIO(raw))
    img = img.convert("RGBA" if "A" in img.getbands() or "transparency" in img.info else "RGB")
    if img.width > MAX_WIDTH:
        img = img.resize((MAX_WIDTH, round(img.height * MAX_WIDTH / img.width)), Image.LANCZOS)
    best = None
    for options in ({"lossless": True}, {"quality": 82}):
        out = io.BytesIO()
        img.save(out, "WEBP", method=4, **options)
        if best is None or out.tell() < len(best):
            best = out.getvalue()
    return best


def main():
    DIR.mkdir(exist_ok=True)
    text = (MOBILE / "src" / "questions.json").read_text(encoding="utf-8")
    urls = sorted(set(re.findall(r"https://zno\.osvita\.ua/doc/images/[^\"\\]+", text)))
    manifest, failed = {}, []
    for url in urls:
        name = hashlib.sha1(url.encode()).hexdigest()[:14] + ".webp"
        file = DIR / name
        if not file.exists():
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "nmt-daily/1.0"})
                file.write_bytes(shrink(urllib.request.urlopen(req, timeout=30).read()))
            except (OSError, ValueError) as exc:
                failed.append(f"{url}: {exc}")
                continue
            finally:
                time.sleep(0.25)
        manifest[url] = name
    (MOBILE / "src" / "images.json").write_text(json.dumps(manifest), encoding="utf-8")
    size = sum((DIR / n).stat().st_size for n in manifest.values())
    print(f"{len(manifest)} of {len(urls)} images, {size / 1e6:.1f} MB", *failed, sep="\n")


if __name__ == "__main__":
    main()
