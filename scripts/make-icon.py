#!/usr/bin/env python3
"""Generate the app icon (build/icon.png) used by electron-builder.

electron-builder 26 derives every platform-specific format from a single
high-resolution PNG (it converts to .ico for Windows and .icns for macOS and a
freedesktop icon set for Linux), so this script is the one source of truth for
the artwork.

Requirements: Pillow (`pip install Pillow`). No other dependencies.

Usage:
    python3 scripts/make-icon.py            # writes build/icon.png
    python3 scripts/make-icon.py out.png    # writes somewhere else

Replace build/icon.png with your own 1024x1024 (or larger, >=512) PNG at any
time; this script is only a convenience default and is not part of the build.
"""

import os
import sys

from PIL import Image, ImageDraw

SIZE = 1024          # final icon edge, in pixels
SUPERSAMPLE = 4      # draw at 4x and downscale for anti-aliasing
TOP = (79, 70, 229)      # indigo-600
BOTTOM = (147, 51, 234)  # purple-600
WHITE = (255, 255, 255, 255)


def diagonal_gradient(size: int) -> Image.Image:
    """A top-left -> bottom-right two-colour gradient."""
    n = 256
    small = Image.new("RGB", (n, n))
    px = small.load()
    for y in range(n):
        for x in range(n):
            t = (x + y) / (2 * (n - 1))
            px[x, y] = tuple(
                round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)
            )
    return small.resize((size, size), Image.BILINEAR)


def rounded_mask(size: int) -> Image.Image:
    margin = round(0.04 * size)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [margin, margin, size - margin, size - margin],
        radius=round(0.22 * size),
        fill=255,
    )
    return mask


def main() -> None:
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "build",
        "icon.png",
    )

    W = SIZE * SUPERSAMPLE
    canvas = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    canvas.paste(diagonal_gradient(W), (0, 0), rounded_mask(W))

    draw = ImageDraw.Draw(canvas)
    lw = round(0.055 * W)
    slash_w = round(0.062 * W)

    def stroke(points, width):
        draw.line(points, fill=WHITE, width=width, joint="curve")
        # PIL rounds joints but not caps; add discs so the ends are rounded too.
        for x, y in points:
            r = width // 2
            draw.ellipse([x - r, y - r, x + r, y + r], fill=WHITE)

    # "< / >" — angle brackets around a forward slash ("/" mentions).
    stroke([(0.365 * W, 0.30 * W), (0.235 * W, 0.50 * W), (0.365 * W, 0.70 * W)], lw)
    stroke([(0.635 * W, 0.30 * W), (0.765 * W, 0.50 * W), (0.635 * W, 0.70 * W)], lw)
    stroke([(0.475 * W, 0.735 * W), (0.565 * W, 0.265 * W)], slash_w)

    icon = canvas.resize((SIZE, SIZE), Image.LANCZOS)

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    icon.save(out, "PNG")
    print(f"wrote {out} ({icon.width}x{icon.height})")


if __name__ == "__main__":
    main()
