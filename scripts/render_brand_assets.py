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


def write(relative, text):
    path = RES / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text + "\n")


def main():
    source = mark(768)
    for density, size in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        save(source.resize((size, size), Image.Resampling.LANCZOS), f"mipmap-{density}/ic_launcher.png")
    save(source.resize((448, 448), Image.Resampling.LANCZOS), "drawable-nodpi/flick_mark.png")
    write("mipmap-anydpi-v26/ic_launcher.xml", '''<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@drawable/ic_launcher_background" />
  <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>''')
    write("drawable-v26/ic_launcher_background.xml", f'''<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="{STAR.attrib['fill']}" />
</shape>''')
    # Preserve the complete shared mark inside the adaptive icon safe area.
    # The launcher may mask the surrounding background; it must not redraw
    # the logo as a different colored shape with a standalone star.
    radius = float(RECT.attrib["rx"])
    edge = 64 - radius
    rounded = f"M{radius:g} 0 H{edge:g} A{radius:g} {radius:g} 0 0 1 64 {radius:g} V{edge:g} A{radius:g} {radius:g} 0 0 1 {edge:g} 64 H{radius:g} A{radius:g} {radius:g} 0 0 1 0 {edge:g} V{radius:g} A{radius:g} {radius:g} 0 0 1 {radius:g} 0 Z"
    write("drawable-v26/ic_launcher_foreground.xml", f'''<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
  <group android:scaleX="1.03125" android:scaleY="1.03125" android:translateX="21" android:translateY="21">
    <path android:pathData="{rounded}">
      <aapt:attr name="android:fillColor">
        <gradient android:type="linear" android:startX="0" android:startY="0" android:endX="64" android:endY="64">
          <item android:offset="0" android:color="{STOPS[0].attrib['stop-color']}" />
          <item android:offset="1" android:color="{STOPS[1].attrib['stop-color']}" />
        </gradient>
      </aapt:attr>
    </path>
    <path android:fillColor="{STAR.attrib['fill']}" android:pathData="{STAR.attrib['d']}" />
  </group>
</vector>''')
    # Android TV displays the banner rather than the square launcher icon.
    # Use the bundled font so regeneration is identical on macOS and Linux.
    banner = Image.new("RGBA", (1280, 720), "#10162a")
    banner.alpha_composite(source.resize((256, 256), Image.Resampling.LANCZOS), (120, 232))
    font = ImageFont.truetype(str(ROOT / "ui/vendor/libass/NotoSansCJKsc-Regular.otf"), 124)
    name = json.loads((ROOT / "app.json").read_text())["displayName"]
    ImageDraw.Draw(banner).text((432, 360), name, font=font, fill="#f5f7ff", anchor="lm", stroke_width=1)
    save(banner.convert("RGB").resize((640, 360), Image.Resampling.LANCZOS), "drawable-xhdpi/tv_banner.png")


if __name__ == "__main__":
    main()
