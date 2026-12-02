#!/usr/bin/env python3
"""Generate the Optimize.icns macOS app icon (pure black & white minimalist gauge)."""

import math
import os
import shutil
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RESOURCES_DIR = ROOT / "Resources"
ICONSET_DIR = ROOT / "scripts" / "Optimize.iconset"
PREVIEW_PNG = ROOT / "scripts" / "Optimize_1024.png"
ICNS_PATH = RESOURCES_DIR / "Optimize.icns"

SIZE = 2048  # 2x supersampling for crisp anti-aliased 1024x1024 master


def draw_thick_arc(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    radius: float,
    start_deg: float,
    end_deg: float,
    thickness: float,
    color: tuple[int, int, int, int],
    steps: int = 360,
) -> None:
    """Draw a smooth anti-aliased arc with rounded endcaps."""
    half_t = thickness / 2.0
    prev_x = prev_y = None
    for i in range(steps + 1):
        t = i / steps
        ang = math.radians(start_deg + (end_deg - start_deg) * t)
        x = cx + radius * math.cos(ang)
        y = cy + radius * math.sin(ang)
        if prev_x is not None:
            draw.line([(prev_x, prev_y), (x, y)], fill=color, width=int(round(thickness)))
        # Round cap / joint
        draw.ellipse(
            [x - half_t, y - half_t, x + half_t, y + half_t],
            fill=color,
        )
        prev_x, prev_y = x, y


def draw_rounded_line(
    draw: ImageDraw.ImageDraw,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    width: float,
    color: tuple[int, int, int, int],
) -> None:
    half_w = width / 2.0
    draw.line([(x1, y1), (x2, y2)], fill=color, width=int(round(width)))
    draw.ellipse([x1 - half_w, y1 - half_w, x1 + half_w, y1 + half_w], fill=color)
    draw.ellipse([x2 - half_w, y2 - half_w, x2 + half_w, y2 + half_w], fill=color)


def render_master() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Standard macOS Big Sur+ rounded-square proportions on 2048x2048 canvas
    pad = 200
    box = [pad, pad, SIZE - pad, SIZE - pad]
    radius = 370

    # Pure dark/black rounded-square background + subtle hairline rim
    bg_color = (10, 10, 12, 255)
    rim_color = (42, 42, 46, 255)
    draw.rounded_rectangle(box, radius=radius, fill=bg_color, outline=rim_color, width=6)

    # Subtle inner dark vignette / face plate ring
    cx, cy = SIZE / 2.0, SIZE / 2.0 + 42.0

    # Gauge arc: 260 degree sweep (140 deg -> 400 deg in screen coords where 270 is top)
    start_deg = 140.0
    end_deg = 400.0
    arc_radius = 520.0
    arc_thickness = 58.0

    # Faint background track behind tick marks for depth (still pure monochrome)
    draw_thick_arc(
        draw,
        cx,
        cy,
        arc_radius,
        start_deg,
        end_deg,
        arc_thickness,
        color=(245, 245, 247, 255),
        steps=400,
    )

    # Subtle radial tick marks inside the arc
    num_ticks = 9  # indices 0..8
    for idx in range(num_ticks):
        frac = idx / (num_ticks - 1)
        deg = start_deg + (end_deg - start_deg) * frac
        ang = math.radians(deg)
        is_major = idx in (0, 4, 8)
        r_outer = 432.0
        r_inner = 374.0 if is_major else 392.0
        tick_w = 18.0 if is_major else 12.0
        tick_color = (235, 235, 240, 255) if is_major else (142, 142, 148, 255)

        x1 = cx + r_inner * math.cos(ang)
        y1 = cy + r_inner * math.sin(ang)
        x2 = cx + r_outer * math.cos(ang)
        y2 = cy + r_outer * math.sin(ang)
        draw_rounded_line(draw, x1, y1, x2, y2, tick_w, tick_color)

    # Needle pointing toward ~70% mark (optimized zone, ~322 deg)
    needle_deg = 322.0
    needle_ang = math.radians(needle_deg)
    perp_ang = needle_ang + math.pi / 2.0

    tip_r = 396.0
    tail_r = 42.0
    base_half_w = 24.0
    tip_half_w = 9.0

    tip_x = cx + tip_r * math.cos(needle_ang)
    tip_y = cy + tip_r * math.sin(needle_ang)
    tail_x = cx - tail_r * math.cos(needle_ang)
    tail_y = cy - tail_r * math.sin(needle_ang)

    poly = [
        (tail_x + base_half_w * math.cos(perp_ang), tail_y + base_half_w * math.sin(perp_ang)),
        (tip_x + tip_half_w * math.cos(perp_ang), tip_y + tip_half_w * math.sin(perp_ang)),
        (tip_x - tip_half_w * math.cos(perp_ang), tip_y - tip_half_w * math.sin(perp_ang)),
        (tail_x - base_half_w * math.cos(perp_ang), tail_y - base_half_w * math.sin(perp_ang)),
    ]
    draw.polygon(poly, fill=(255, 255, 255, 255))
    draw.ellipse(
        [tip_x - tip_half_w, tip_y - tip_half_w, tip_x + tip_half_w, tip_y + tip_half_w],
        fill=(255, 255, 255, 255),
    )

    # Center hub with crisp dark inner pin
    hub_r = 66.0
    pin_r = 24.0
    draw.ellipse([cx - hub_r, cy - hub_r, cx + hub_r, cy + hub_r], fill=(255, 255, 255, 255))
    draw.ellipse([cx - pin_r, cy - pin_r, cx + pin_r, cy + pin_r], fill=bg_color)

    return img


def main() -> None:
    RESOURCES_DIR.mkdir(parents=True, exist_ok=True)
    if ICONSET_DIR.exists():
        shutil.rmtree(ICONSET_DIR)
    ICONSET_DIR.mkdir(parents=True, exist_ok=True)

    master = render_master()
    master_1024 = master.resize((1024, 1024), Image.Resampling.LANCZOS)
    master_1024.save(PREVIEW_PNG, format="PNG")

    icon_specs = [
        ("icon_16x16.png", 16),
        ("icon_16x16@2x.png", 32),
        ("icon_32x32.png", 32),
        ("icon_32x32@2x.png", 64),
        ("icon_128x128.png", 128),
        ("icon_128x128@2x.png", 256),
        ("icon_256x256.png", 256),
        ("icon_256x256@2x.png", 512),
        ("icon_512x512.png", 512),
        ("icon_512x512@2x.png", 1024),
    ]

    for filename, px in icon_specs:
        resized = master.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(ICONSET_DIR / filename, format="PNG")

    subprocess.run(
        ["iconutil", "-c", "icns", str(ICONSET_DIR), "-o", str(ICNS_PATH)],
        check=True,
    )
    print(f"Generated {ICNS_PATH} ({ICNS_PATH.stat().st_size} bytes)")
    print(f"Generated preview {PREVIEW_PNG}")


if __name__ == "__main__":
    main()
