#!/usr/bin/env python3
"""Generate resized logo assets for frontend / admin / openhost.

Sources (repo root, opaque backgrounds):
  - logo-blue.png  -> primary mark on dark UIs (background removed)
  - logo-black.png -> mark for light contexts (background removed)

Outputs transparent PNGs, white-tile apple-touch icons, and favicon sizes.
Re-run whenever the source logos change:  python3 scripts/generate-logos.py
Requires only Pillow (already installed system-wide).
"""

import math
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

BLUE_SRC = os.path.join(ROOT, "logo-blue.png")
BLACK_SRC = os.path.join(ROOT, "logo-black.png")

# alpha ramp: distance from bg color below SOFT -> transparent, above HARD -> opaque
SOFT = 28.0
HARD = 100.0
PAD_RATIO = 0.05  # breathing room around the trimmed mark
DARK = (10, 10, 15)  # #0A0A0F, matches the app backgrounds


def remove_background(path: str) -> Image.Image:
    """Key out the uniform background (sampled from corners) -> trimmed RGBA mark."""
    img = Image.open(path).convert("RGB")
    w, h = img.size
    corners = [
        img.getpixel((0, 0)),
        img.getpixel((w - 1, 0)),
        img.getpixel((0, h - 1)),
        img.getpixel((w - 1, h - 1)),
    ]
    bg = tuple(sum(c[i] for c in corners) // 4 for i in range(3))
    src = img.tobytes()
    out = bytearray(w * h * 4)
    for i in range(w * h):
        r, g, b = src[3 * i], src[3 * i + 1], src[3 * i + 2]
        d = math.sqrt((r - bg[0]) ** 2 + (g - bg[1]) ** 2 + (b - bg[2]) ** 2)
        if d <= SOFT:
            a = 0
        elif d >= HARD:
            a = 255
        else:
            a = round(255 * (d - SOFT) / (HARD - SOFT))
        if a == 0:
            continue  # already zeroed
        if a < 255:
            # un-blend: recover the foreground color from fg*a + bg*(1-a)
            f = a / 255.0
            r = min(255, max(0, round((r - (1 - f) * bg[0]) / f)))
            g = min(255, max(0, round((g - (1 - f) * bg[1]) / f)))
            b = min(255, max(0, round((b - (1 - f) * bg[2]) / f)))
        out[4 * i : 4 * i + 4] = bytes((r, g, b, a))
    mark = Image.frombytes("RGBA", (w, h), bytes(out))
    bbox = mark.getbbox()
    if bbox is None:
        raise SystemExit(f"no visible pixels left after keying {path}")
    mark = mark.crop(bbox)
    # square canvas with a small margin
    side = round(max(mark.size) * (1 + 2 * PAD_RATIO))
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(mark, ((side - mark.width) // 2, (side - mark.height) // 2), mark)
    return canvas


def resize(mark: Image.Image, size: int) -> Image.Image:
    return mark.resize((size, size), Image.LANCZOS)


def save(img: Image.Image, rel_path: str) -> None:
    path = os.path.join(ROOT, rel_path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print(f"  {rel_path}  {img.size[0]}x{img.size[1]}")


def white_tile(mark: Image.Image, size: int) -> Image.Image:
    """Opaque white rounded-less tile with the black mark at 78% (apple-touch safe)."""
    tile = Image.new("RGB", (size, size), (255, 255, 255))
    inner = round(size * 0.78)
    m = resize(mark, inner)
    tile.paste(m, ((size - inner) // 2, (size - inner) // 2), m)
    return tile


def dark_tile(mark: Image.Image, size: int) -> Image.Image:
    tile = Image.new("RGB", (size, size), DARK)
    inner = round(size * 0.78)
    m = resize(mark, inner)
    tile.paste(m, ((size - inner) // 2, (size - inner) // 2), m)
    return tile


def main() -> None:
    print("Keying backgrounds...")
    blue = remove_background(BLUE_SRC)
    black = remove_background(BLACK_SRC)

    print("frontend:")
    save(resize(blue, 32), "frontend/app/icon.png")
    save(white_tile(black, 180), "frontend/app/apple-icon.png")
    save(resize(blue, 512), "frontend/public/logo-mark.png")
    save(resize(blue, 192), "frontend/public/logo-mark-192.png")

    print("admin:")
    save(resize(blue, 32), "admin/app/icon.png")
    save(white_tile(black, 180), "admin/app/apple-icon.png")
    save(resize(blue, 512), "admin/public/logo-mark.png")

    print("openhost:")
    save(resize(blue, 512), "openhost/public/platform-logo.png")
    save(resize(blue, 64), "openhost/public/platform-logo-64.png")
    save(white_tile(black, 180), "openhost/public/platform-logo-180.png")

    print("verification composites (not shipped):")
    os.makedirs("/tmp/logo-check", exist_ok=True)
    dark_tile(blue, 512).save("/tmp/logo-check/blue-on-dark.png")
    white_tile(black, 512).save("/tmp/logo-check/black-on-white.png")
    print("  /tmp/logo-check/blue-on-dark.png")
    print("  /tmp/logo-check/black-on-white.png")


if __name__ == "__main__":
    main()
