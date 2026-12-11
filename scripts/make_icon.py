#!/usr/bin/env python3
"""Generate the Lattice.icns macOS app icon: black tile, white lattice."""

import io
import shutil
import struct
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RESOURCES_DIR = ROOT / "Resources"
ICONSET_DIR = ROOT / "scripts" / "Lattice.iconset"
PREVIEW_PNG = ROOT / "scripts" / "Lattice_1024.png"
ICNS_PATH = RESOURCES_DIR / "Lattice.icns"

SIZE = 2048  # 2x supersampling for a crisp 1024x1024 master
PAD = 196
RADIUS = 372
BACKGROUND = (9, 9, 11, 255)
RIM = (52, 52, 58, 255)
LATTICE = (246, 246, 248, 255)

# Zoomed-in crop of the lattice: a few thick slats instead of a fence.
# PHASE shifts the pattern so a diamond lands in the center of the tile.
STEP = 840
WIDTH = 180
PHASE = 210

# (PNG name, pixel size, ICNS chunk type)
ICON_SPECS = [
    ("icon_16x16.png", 16, "icp4"),
    ("icon_16x16@2x.png", 32, "ic11"),
    ("icon_32x32.png", 32, "icp5"),
    ("icon_32x32@2x.png", 64, "ic12"),
    ("icon_128x128.png", 128, "ic07"),
    ("icon_128x128@2x.png", 256, "ic13"),
    ("icon_256x256.png", 256, "ic08"),
    ("icon_256x256@2x.png", 512, "ic14"),
    ("icon_512x512.png", 512, "ic09"),
    ("icon_512x512@2x.png", 1024, "ic10"),
]


def render_master() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    box = [PAD, PAD, SIZE - PAD, SIZE - PAD]
    draw.rounded_rectangle(box, radius=RADIUS, fill=BACKGROUND)

    # Diagonal slats clipped to the tile: a cropped, sparse lattice.
    # Composite (not paste) so the black tile stays opaque under the slats.
    lattice = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    slats = ImageDraw.Draw(lattice)
    for offset in range(-SIZE + PHASE, SIZE * 2, STEP):
        slats.line([(offset, 0), (offset + SIZE, SIZE)], fill=LATTICE, width=WIDTH)
        slats.line([(offset, 0), (offset - SIZE, SIZE)], fill=LATTICE, width=WIDTH)

    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=RADIUS, fill=255)
    clipped = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    clipped.paste(lattice, (0, 0), mask)
    img.alpha_composite(clipped)

    ImageDraw.Draw(img).rounded_rectangle(box, radius=RADIUS, outline=RIM, width=6)
    return img


def pack_icns(chunks: list[tuple[str, bytes]]) -> bytes:
    """Build an ICNS container from PNG chunks (no iconutil needed)."""
    body = b""
    for chunk_type, png in chunks:
        body += chunk_type.encode("ascii") + struct.pack(">I", len(png) + 8) + png
    return b"icns" + struct.pack(">I", len(body) + 8) + body


def main() -> None:
    RESOURCES_DIR.mkdir(parents=True, exist_ok=True)
    if ICONSET_DIR.exists():
        shutil.rmtree(ICONSET_DIR)
    ICONSET_DIR.mkdir(parents=True, exist_ok=True)

    master = render_master()
    master.resize((1024, 1024), Image.Resampling.LANCZOS).save(PREVIEW_PNG, format="PNG")

    chunks: list[tuple[str, bytes]] = []
    for filename, px, chunk_type in ICON_SPECS:
        img = master.resize((px, px), Image.Resampling.LANCZOS)
        img.save(ICONSET_DIR / filename, format="PNG")
        buffer = io.BytesIO()
        img.save(buffer, format="PNG")
        chunks.append((chunk_type, buffer.getvalue()))

    ICNS_PATH.write_bytes(pack_icns(chunks))
    print(f"Generated {ICNS_PATH} ({ICNS_PATH.stat().st_size} bytes)")
    print(f"Generated preview {PREVIEW_PNG}")

    # Sanity check: macOS should be able to read the container back.
    check = subprocess.run(
        ["iconutil", "-c", "iconset", str(ICNS_PATH), "-o", "/tmp/lattice-check.iconset"],
        capture_output=True,
    )
    if check.returncode != 0:
        raise SystemExit("iconutil could not read the generated .icns")
    shutil.rmtree("/tmp/lattice-check.iconset", ignore_errors=True)


if __name__ == "__main__":
    main()

