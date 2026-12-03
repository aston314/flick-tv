#!/usr/bin/env python3
"""Render Android brand assets from the shared SVG. Requires Pillow only at edit time."""

import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "android/app/src/main/res"
SVG = ET.parse(ROOT / "ui/assets/flick-mark.svg").getroot()
NS = {"s": "http://www.w3.org/2000/svg"}
RECT = SVG.find("s:rect", NS)
STAR = SVG.find("s:path", NS)
STOPS = SVG.findall("s:defs/s:linearGradient/s:stop", NS)
COLORS = [tuple(bytes.fromhex(s.attrib["stop-color"][1:])) for s in STOPS]


def gradient(size):
    image = Image.new("RGBA", size)
    pixels = image.load()
    for y in range(size[1]):
        for x in range(size[0]):
            t = (x / max(1, size[0] - 1) + y / max(1, size[1] - 1)) / 2
            pixels[x, y] = (*[round(a + (b - a) * t) for a, b in zip(*COLORS)], 255)
    return image


def star_points():
    # The source uses one move and quadratic segments; fail on an unsupported
    # edit instead of silently producing a different Android mark.
    tokens = re.findall(r"[A-Za-z]|-?\d+(?:\.\d+)?", STAR.attrib["d"])
    assert tokens.pop(0) == "M"
    point = (float(tokens.pop(0)), float(tokens.pop(0)))
    points = [point]
    while tokens:
        command = tokens.pop(0)
        if command == "Z":
            assert not tokens
            break
        assert command == "Q", "Only absolute quadratic segments are supported"
        values = [float(tokens.pop(0)) for _ in range(4)]
        control, end = values[:2], values[2:]
        for step in range(1, 49):
            t = step / 48
            points.append(tuple((1-t)**2 * point[i] + 2*(1-t)*t*control[i] + t*t*end[i] for i in range(2)))
        point = end
    return points


def mark(size):
    scale = size / 64
    image = gradient((size, size))
    mask = Image.new("L", image.size)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size-1, size-1), radius=float(RECT.attrib["rx"])*scale, fill=255)
    image.putalpha(mask)
    ImageDraw.Draw(image).polygon([(x*scale, y*scale) for x, y in star_points()], fill=STAR.attrib["fill"])
    return image


def save(image, relative):
    path = RES / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, optimize=True)
    print(path.relative_to(ROOT))


def main():
    source = mark(768)
    for density, size in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        save(source.resize((size, size), Image.Resampling.LANCZOS), f"mipmap-{density}/ic_launcher.png")
    save(source.resize((448, 448), Image.Resampling.LANCZOS), "drawable-nodpi/flick_mark.png")
    # TV app drawers can flatten AdaptiveIconDrawable onto an opaque black
    # mask, even with a transparent background. Use the RGBA density PNGs
    # directly so launcher, startup and sidebar keep the same outer shape.
    for obsolete in ("mipmap-anydpi-v26/ic_launcher.xml",
                     "drawable-v26/ic_launcher_background.xml",
                     "drawable-v26/ic_launcher_foreground.xml"):
        (RES / obsolete).unlink(missing_ok=True)
    # Android TV displays the banner rather than the square launcher icon.
    # Use the bundled font so regeneration is identical on macOS and Linux.
    banner = Image.new("RGBA", (1280, 720), (0, 0, 0, 0))
    logo_size, gap = 480, 64
    font = ImageFont.truetype(str(ROOT / "ui/vendor/libass/NotoSansCJKsc-Regular.otf"), 180)
    name = json.loads((ROOT / "app.json").read_text())["displayName"]
    label_width = font.getlength(name)
    left = round((banner.width - logo_size - gap - label_width) / 2)
    banner.alpha_composite(source.resize((logo_size, logo_size), Image.Resampling.LANCZOS), (left, (banner.height - logo_size) // 2))
    ImageDraw.Draw(banner).text((left + logo_size + gap, 360), name, font=font, fill="#f5f7ff", anchor="lm", stroke_width=1)
    save(banner.resize((640, 360), Image.Resampling.LANCZOS), "drawable-xhdpi/tv_banner.png")


if __name__ == "__main__":
    main()
