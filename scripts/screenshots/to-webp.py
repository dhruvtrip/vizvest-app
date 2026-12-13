"""Converts the captured PNGs in scripts/screenshots/out/ to WebP for the guides."""
from pathlib import Path

from PIL import Image

here = Path(__file__).resolve().parent
out = here.parent.parent / "public" / "assets" / "guides"
out.mkdir(parents=True, exist_ok=True)
for png in sorted((here / "out").glob("*.png")):
    target = out / (png.stem + ".webp")
    Image.open(png).convert("RGB").save(target, "WEBP", quality=82, method=6)
    print(f"{target.relative_to(out.parent.parent.parent)}  {target.stat().st_size // 1024} KB")
