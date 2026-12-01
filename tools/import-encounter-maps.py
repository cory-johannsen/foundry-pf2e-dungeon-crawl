#!/usr/bin/env python3
"""One-off import of the bundled encounter battle maps (#1296).

Reads a JSON manifest mapping map id -> source image file name, resizes each
image to 1920 px wide (aspect kept) and writes assets/encounter-maps/<id>.webp
(quality 80). Existing outputs are skipped unless --force. The catalogue
(data/encounter-maps.json) is maintained by hand; this tool only makes images.

  python3 tools/import-encounter-maps.py --src ~/src/foundry-pf2e-dungeon-crawl \
      --manifest manifest.json
"""
import argparse
import json
from pathlib import Path

from PIL import Image

WIDTH = 1920


def convert(src_file, out_file, quality):
    img = Image.open(src_file).convert("RGB")
    height = round(img.height * WIDTH / img.width)
    img = img.resize((WIDTH, height), Image.LANCZOS)
    img.save(out_file, "WEBP", quality=quality, method=6)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--src", required=True, help="directory holding the source images")
    ap.add_argument("--manifest", required=True, help="JSON object: id -> source file name")
    ap.add_argument("--out", default="assets/encounter-maps")
    ap.add_argument("--quality", type=int, default=80)
    ap.add_argument("--force", action="store_true", help="overwrite existing outputs")
    args = ap.parse_args()

    manifest = json.loads(Path(args.manifest).read_text())
    src = Path(args.src).expanduser()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for map_id, name in manifest.items():
        dest = out / f"{map_id}.webp"
        if dest.exists() and not args.force:
            print(f"skip  {dest}")
            continue
        convert(src / name, dest, args.quality)
        print(f"wrote {dest} ({dest.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
