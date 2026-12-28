#!/usr/bin/env python3
"""Generate crisp 4x-supersampled Carrom King Android mipmap icons."""
import os
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RES_DIR = os.path.join(BASE_DIR, "res")

SIZES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}


def draw_icon(size: int, is_round: bool) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Outer mahogany badge (rounded square or circle)
    pad = int(s * 0.04)
    if is_round:
        draw.ellipse([pad, pad, s - pad, s - pad], fill=(54, 28, 17, 255))
        # Gold outer rim
        draw.ellipse(
            [pad + int(s * 0.025), pad + int(s * 0.025), s - pad - int(s * 0.025), s - pad - int(s * 0.025)],
            outline=(226, 184, 96, 255),
            width=max(2, int(s * 0.032)),
        )
    else:
        r = int(s * 0.21)
        draw.rounded_rectangle([pad, pad, s - pad, s - pad], radius=r, fill=(54, 28, 17, 255))
        inset = int(s * 0.03)
        draw.rounded_rectangle(
            [pad + inset, pad + inset, s - pad - inset, s - pad - inset],
            radius=int(r * 0.85),
            outline=(226, 184, 96, 255),
            width=max(2, int(s * 0.030)),
        )

    # Corner pockets motif inside the rounded frame
    if not is_round:
        pk_r = int(s * 0.055)
        pk_off = int(s * 0.145)
        for cx, cy in [
            (pk_off, pk_off),
            (s - pk_off, pk_off),
            (pk_off, s - pk_off),
            (s - pk_off, s - pk_off),
        ]:
            draw.ellipse([cx - pk_r, cy - pk_r, cx + pk_r, cy + pk_r], fill=(20, 11, 7, 255))

    # Warm ivory deck circle in center
    cx = s // 2
    cy = s // 2
    deck_r = int(s * 0.34)
    draw.ellipse([cx - deck_r, cy - deck_r, cx + deck_r, cy + deck_r], fill=(241, 223, 192, 255))
    draw.ellipse(
        [cx - deck_r, cy - deck_r, cx + deck_r, cy + deck_r],
        outline=(176, 134, 58, 255),
        width=max(2, int(s * 0.018)),
    )

    # Crimson Queen coin disc
    q_r = int(s * 0.255)
    draw.ellipse([cx - q_r + int(s * 0.008), cy - q_r + int(s * 0.016), cx + q_r + int(s * 0.008), cy + q_r + int(s * 0.016)], fill=(60, 20, 12, 110))
    draw.ellipse([cx - q_r, cy - q_r, cx + q_r, cy + q_r], fill=(182, 42, 33, 255))
    draw.ellipse(
        [cx - int(q_r * 0.80), cy - int(q_r * 0.80), cx + int(q_r * 0.80), cy + int(q_r * 0.80)],
        outline=(245, 210, 123, 230),
        width=max(2, int(s * 0.014)),
    )

    # Engraved Golden Crown silhouette
    cw = s * 0.145
    ch_top = s * 0.105
    ch_bot = s * 0.075
    crown_pts = [
        (cx - cw * 0.72, cy + ch_bot),
        (cx - cw * 0.92, cy - ch_top * 0.52),
        (cx - cw * 0.34, cy + ch_bot * 0.08),
        (cx, cy - ch_top * 0.98),
        (cx + cw * 0.34, cy + ch_bot * 0.08),
        (cx + cw * 0.92, cy - ch_top * 0.52),
        (cx + cw * 0.72, cy + ch_bot),
    ]
    draw.polygon(crown_pts, fill=(247, 215, 128, 255))

    # Crown base bar
    bar_y0 = int(cy + ch_bot + s * 0.016)
    bar_y1 = int(bar_y0 + s * 0.028)
    draw.rounded_rectangle([int(cx - cw * 0.70), bar_y0, int(cx + cw * 0.70), bar_y1], radius=max(2, int(s * 0.01)), fill=(247, 215, 128, 255))

    # Top gloss highlight on Queen
    hl_r = int(q_r * 0.65)
    draw.arc([cx - hl_r, cy - hl_r, cx + hl_r, cy + hl_r], start=205, end=315, fill=(255, 250, 240, 105), width=max(2, int(s * 0.016)))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    for folder, sz in SIZES.items():
        out_dir = os.path.join(RES_DIR, folder)
        os.makedirs(out_dir, exist_ok=True)
        draw_icon(sz, is_round=False).save(os.path.join(out_dir, "ic_launcher.png"), "PNG")
        draw_icon(sz, is_round=True).save(os.path.join(out_dir, "ic_launcher_round.png"), "PNG")
    print("Generated Carrom King mipmap icons (mdpi -> xxxhdpi).")


if __name__ == "__main__":
    main()
