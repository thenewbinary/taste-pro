#!/usr/bin/env python3
"""
stitch-sheet.py — Stitch a <480 KB visual comparison contact sheet (Original | Build)
for direct visual inspection in /taste-pro Stage 4 QA.

Usage:
  python3 stitch-sheet.py --orig <static-dir> --build <captures-dir> --out <sheet.jpg> [--label "Arm D"]
"""
import argparse
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


def fit_tile(img: Image.Image, w: int, h: int) -> Image.Image:
    return img.convert("RGB").resize((w, h), Image.Resampling.LANCZOS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--orig", required=True, help="Dir containing source.png and slice-2..5.png")
    ap.add_argument("--build", required=True, help="Dir containing 00.png, 25.png, 50.png, 75.png, 100.png (or *-00..100.png)")
    ap.add_argument("--out", required=True, help="Output JPEG path (<480 KB)")
    ap.add_argument("--label", default="Build", help="Right column header label")
    ap.add_argument("--max-bytes", type=int, default=475000, help="Maximum JPEG byte size")
    args = ap.parse_args()

    orig_dir = Path(args.orig)
    build_dir = Path(args.build)
    orig_files = [orig_dir / name for name in ("source.png", "slice-2.png", "slice-3.png", "slice-4.png", "slice-5.png")]

    pcts = ("00", "25", "50", "75", "100")
    build_files = []
    for p in pcts:
        matches = sorted(build_dir.glob(f"*{p}.png"))
        if not matches:
            raise FileNotFoundError(f"No capture ending in {p}.png under {build_dir}")
        build_files.append(matches[0])

    col_w, row_h, hdr_h, pad = 720, 400, 26, 6
    canvas_w = col_w * 2 + pad * 3
    canvas_h = (row_h + hdr_h + pad) * 5 + pad
    sheet = Image.new("RGB", (canvas_w, canvas_h), (18, 21, 28))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default()

    row_labels = ("0% Hero", "25% Early Mid", "50% Mid", "75% Late Mid", "100% Footer")
    for r in range(5):
        y0 = pad + r * (row_h + hdr_h + pad)
        for c, (path, title) in enumerate(((orig_files[r], f"Original · {row_labels[r]}"), (build_files[r], f"{args.label} · {row_labels[r]}"))):
            x0 = pad + c * (col_w + pad)
            draw.rectangle([x0, y0, x0 + col_w, y0 + hdr_h], fill=(28, 32, 42))
            draw.text((x0 + 10, y0 + 7), title, fill=(235, 238, 245), font=font)
            sheet.paste(fit_tile(Image.open(path), col_w, row_h), (x0, y0 + hdr_h))

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    for quality in (84, 78, 72, 65, 58):
        sheet.save(out_path, "JPEG", quality=quality, optimize=True)
        size = out_path.stat().st_size
        if size <= args.max_bytes:
            print(f"Saved {out_path} ({sheet.width}x{sheet.height}, quality={quality}, {size:,} bytes)")
            return
    print(f"Saved {out_path} ({out_path.stat().st_size:,} bytes — exceeds {args.max_bytes} target)")


if __name__ == "__main__":
    main()
