#!/usr/bin/env python3
"""
Extract clean, halo-free transparent PNG character layers from the three
Live2D character sheets. Uses native RGBA alpha channels, border-seeded
BFS flood-fill, largest-connected-component cleanup, hair-tip fringe
decontamination, and seam-aligned jacket/sleeve splitting.
"""

import json
import os
from collections import deque
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

UPLOAD_DIR = "/home/antigravity/upload/b4bf6f29-8c02-4343-87b1-3f302d03051f"
IMG1_PATH = os.path.join(UPLOAD_DIR, "file_00000000b8108211a9c02b9d81446bca.png")
IMG2_PATH = os.path.join(UPLOAD_DIR, "file_00000000457082119bd37957b593c5bb.png")
IMG3_PATH = os.path.join(UPLOAD_DIR, "file_000000002bec8209ba21b58f43487eea.png")

OUT_DIR = "/home/antigravity/live2d-character-web/assets/layers"
QA_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/1d47b702-25b9-4da4-8b73-a0a41e3d4524/scratch"


def composite_on_white(arr: np.ndarray) -> np.ndarray:
    a = arr[:, :, 3:4] / 255.0
    return arr[:, :, :3] * a + 255.0 * (1.0 - a)


def keep_main_components(img: Image.Image, min_ratio: float = 0.08, pad: int = 2) -> Image.Image:
    arr = np.array(img.convert("RGBA"))
    h, w, _ = arr.shape
    fg = arr[:, :, 3] > 20
    labels = np.zeros((h, w), dtype=np.int32)
    cur_label = 0
    counts = {}

    for y in range(h):
        for x in range(w):
            if fg[y, x] and labels[y, x] == 0:
                cur_label += 1
                q = deque([(y, x)])
                labels[y, x] = cur_label
                cnt = 0
                while q:
                    cy, cx = q.popleft()
                    cnt += 1
                    for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1),
                                   (cy - 1, cx - 1), (cy - 1, cx + 1), (cy + 1, cx - 1), (cy + 1, cx + 1)):
                        if 0 <= ny < h and 0 <= nx < w and fg[ny, nx] and labels[ny, nx] == 0:
                            labels[ny, nx] = cur_label
                            q.append((ny, nx))
                counts[cur_label] = cnt

    if not counts:
        return img

    max_cnt = max(counts.values())
    keep_mask = np.zeros((h, w), dtype=bool)
    for lbl, cnt in counts.items():
        if cnt >= max_cnt * min_ratio:
            keep_mask |= (labels == lbl)

    d = keep_mask.copy()
    d[1:, :] |= keep_mask[:-1, :]
    d[:-1, :] |= keep_mask[1:, :]
    d[:, 1:] |= keep_mask[:, :-1]
    d[:, :-1] |= keep_mask[:, 1:]

    arr[~d, 3] = 0
    out = Image.fromarray(arr, "RGBA")
    bb = out.getbbox()
    if bb:
        out = out.crop((max(0, bb[0] - pad), max(0, bb[1] - pad), min(w, bb[2] + pad), min(h, bb[3] + pad)))
    return out


def extract_alpha_part(
    crop: Image.Image,
    alpha_margin: float = 48.0,
    keep_interior: bool = True,
    trim: bool = True,
    pad: int = 2,
    cc_ratio: float = 0.0,
    defringe_dark: bool = False,
) -> Image.Image:
    arr = np.array(crop.convert("RGBA"), dtype=np.float32)
    h, w, _ = arr.shape
    src_a = arr[:, :, 3]

    border_a = np.concatenate([src_a[0, :], src_a[h - 1, :], src_a[:, 0], src_a[:, w - 1]])
    low_border = border_a[border_a < 130]
    bg_a = float(np.percentile(low_border, 75)) if len(low_border) > 0 else 0.0

    comp = composite_on_white(arr)
    border_comp = np.concatenate([comp[0, :], comp[h - 1, :], comp[:, 0], comp[:, w - 1]], axis=0)
    bg_rgb = np.median(border_comp, axis=0)
    dist_white = np.sqrt(np.sum((comp - bg_rgb[None, None, :]) ** 2, axis=2))

    is_bg = (src_a <= bg_a + alpha_margin) & (dist_white < 42.0)
    is_bg |= (src_a <= bg_a + 14.0)

    if keep_interior:
        visited = np.zeros((h, w), dtype=bool)
        q = deque()
        for x in range(w):
            for y in (0, h - 1):
                if is_bg[y, x] and not visited[y, x]:
                    visited[y, x] = True
                    q.append((y, x))
        for y in range(h):
            for x in (0, w - 1):
                if is_bg[y, x] and not visited[y, x]:
                    visited[y, x] = True
                    q.append((y, x))

        while q:
            cy, cx = q.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx]:
                    if is_bg[ny, nx]:
                        visited[ny, nx] = True
                        q.append((ny, nx))
        bg_mask = visited
    else:
        bg_mask = is_bg

    lo = bg_a + 10.0
    hi = min(228.0, max(lo + 65.0, 185.0))
    new_a = np.clip((src_a - lo) / max(1.0, (hi - lo)), 0.0, 1.0) * 255.0
    new_a[bg_mask] = 0.0

    if keep_interior:
        def dilate(m):
            d = m.copy()
            d[1:, :] |= m[:-1, :]
            d[:-1, :] |= m[1:, :]
            d[:, 1:] |= m[:, :-1]
            d[:, :-1] |= m[:, 1:]
            return d

        edge_zone = dilate(dilate(bg_mask)) & (~bg_mask)
        interior = (~bg_mask) & (~edge_zone)
        low_interior = interior & (src_a < 235.0)
        if np.any(low_interior):
            arr[low_interior, :3] = comp[low_interior]
        new_a[interior] = 255.0
        new_a[edge_zone & (new_a < 18.0)] = 0.0
    else:
        new_a[new_a < 22.0] = 0.0

    if defringe_dark:
        # Remove white-card bleed on semi-transparent wispy hair tips without dulling top glossy highlights
        rgb = arr[:, :, :3]
        lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
        bleed = (new_a > 0) & (lum > 168.0) & (src_a < 238.0)
        if np.any(bleed):
            darkness = np.clip((245.0 - lum[bleed]) / 78.0, 0.0, 1.0)
            new_a[bleed] = np.minimum(new_a[bleed], darkness * 220.0)
            arr[bleed, 0] = 74.0
            arr[bleed, 1] = 55.0
            arr[bleed, 2] = 44.0

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, :3] = np.clip(arr[:, :, :3], 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(new_a, 0, 255).astype(np.uint8)

    img = Image.fromarray(out, "RGBA")
    if cc_ratio > 0.0:
        img = keep_main_components(img, min_ratio=cc_ratio, pad=pad)
    elif trim:
        bbox = img.getbbox()
        if bbox:
            img = img.crop((
                max(0, bbox[0] - pad),
                max(0, bbox[1] - pad),
                min(w, bbox[2] + pad),
                min(h, bbox[3] + pad),
            ))
    return img


def extract_soft_feature(crop: Image.Image, low: float = 10.0, high: float = 42.0, pad: int = 2, tint_boost: float = 1.0) -> Image.Image:
    arr = np.array(crop.convert("RGBA"), dtype=np.float32)
    h, w, _ = arr.shape
    comp = composite_on_white(arr)
    border = np.concatenate([comp[0, :], comp[h - 1, :], comp[:, 0], comp[:, w - 1]], axis=0)
    bg = np.median(border, axis=0)

    dist = np.sqrt(np.sum((comp - bg[None, None, :]) ** 2, axis=2))
    a_norm = np.clip((dist - low) / max(1.0, high - low), 0.0, 1.0)

    yy, xx = np.mgrid[0:h, 0:w]
    edge_d = np.minimum(np.minimum(xx, w - 1 - xx), np.minimum(yy, h - 1 - yy))
    a_norm *= np.clip(edge_d / 3.0, 0.0, 1.0)

    a_safe = np.maximum(a_norm, 0.18)[:, :, None]
    fg = (comp - (1.0 - a_norm[:, :, None]) * bg[None, None, :]) / a_safe
    if tint_boost != 1.0:
        # Gently deepen warm shadow tone (for nose shading readability)
        fg = np.clip(fg * tint_boost, 0.0, 255.0)
    else:
        fg = np.clip(fg, 0.0, 255.0)

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, :3] = fg.astype(np.uint8)
    out[:, :, 3] = np.clip(a_norm * 255.0, 0, 255).astype(np.uint8)
    img = Image.fromarray(out, "RGBA")
    bb = img.getbbox()
    if bb:
        img = img.crop((max(0, bb[0] - pad), max(0, bb[1] - pad), min(w, bb[2] + pad), min(h, bb[3] + pad)))
    return img


def extract_clean_head_without_ears(im2: Image.Image) -> Image.Image:
    crop = im2.crop((806, 74, 926, 228))
    head = extract_alpha_part(crop, alpha_margin=45.0, trim=False)
    arr = np.array(head, dtype=np.uint8)
    h, w, _ = arr.shape
    cx = 60.0

    for y in range(66, 114):
        t = (y - 66) / (114 - 66)
        half_w = 45.8 * (1.0 - t) + 37.5 * t + 2.0 * np.sin(t * np.pi)
        for x in range(w):
            d = abs(x - cx)
            if d > half_w + 1.2:
                arr[y, x, 3] = 0
            elif d > half_w - 0.6 and arr[y, x, 3] > 20:
                blend = np.clip((half_w + 1.2 - d) / 1.8, 0.0, 1.0)
                arr[y, x, 0] = int(arr[y, x, 0] * 0.62 + 115 * 0.38)
                arr[y, x, 1] = int(arr[y, x, 1] * 0.62 + 75 * 0.38)
                arr[y, x, 2] = int(arr[y, x, 2] * 0.62 + 58 * 0.38)
                arr[y, x, 3] = int(arr[y, x, 3] * blend)

    cleaned = keep_main_components(Image.fromarray(arr, "RGBA"), min_ratio=0.5, pad=2)
    # Re-crop tightly around true foreground bbox so center is exact
    bb = cleaned.getbbox()
    if bb:
        cleaned = cleaned.crop(bb)
    return cleaned


def extract_clean_neck(im2: Image.Image) -> Image.Image:
    """
    Extract neck from Image 2 and fill the top concave V-cut upward slightly
    with matching warm neck shadow so it ALWAYS connects cleanly behind the chin
    even during extreme head pitch/yaw tilts!
    """
    crop = im2.crop((654, 198, 750, 295))
    neck_clean = extract_alpha_part(crop, trim=False)
    n_arr = np.array(neck_clean)
    h, w, _ = n_arr.shape

    for y in range(66, h):
        for x in range(0, min(20, w)):
            if (x + (h - y)) < 34:
                n_arr[y, x, 3] = 0

    # Fill the upper concave neck V-notch (y=2..26, x=26..70) with matching warm chin-shadow tone
    # Sample shadow skin from the neck's own chin shadow around y=22..30, x=48
    shadow_sample = n_arr[28, 48, :3].copy()
    if n_arr[28, 48, 3] < 100:
        shadow_sample = np.array([216, 168, 138], dtype=np.uint8)

    for x in range(24, 72):
        col_fg = np.where(n_arr[:, x, 3] > 180)[0]
        if len(col_fg) > 0:
            top_y = int(col_fg.min())
            if 6 < top_y < 36:
                # Extend smoothly upward to y=6 so chin never detaches from neck
                for y in range(6, top_y + 1):
                    # Fade slightly at left/right neck border edges
                    n_arr[y, x, :3] = shadow_sample
                    n_arr[y, x, 3] = 255

    return keep_main_components(Image.fromarray(n_arr, "RGBA"), min_ratio=0.4, pad=2)


def extract_eye_parts(im2: Image.Image, box, side: str):
    crop = im2.crop(box)
    full = extract_alpha_part(crop, alpha_margin=55.0, keep_interior=True, trim=False)
    arr = np.array(full, dtype=np.float32)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    ys, xs = np.where(alpha > 45)
    y_min, y_max = int(ys.min()), int(ys.max())
    x_min, x_max = int(xs.min()), int(xs.max())
    cx = (x_min + x_max) / 2.0
    ew = max(1.0, x_max - x_min)
    eh = max(1.0, y_max - y_min)

    yy, xx = np.mgrid[0:h, 0:w]
    iris_cx = cx + (0.8 if side == "l" else -0.8)
    iris_cy = y_min + eh * 0.58
    iris_rx = ew * 0.31
    iris_ry = eh * 0.48
    in_iris = (((xx - iris_cx) / iris_rx) ** 2 + ((yy - iris_cy) / iris_ry) ** 2) < 1.0

    is_dark = (lum < 142) & (alpha > 30)
    is_upper = (yy <= y_min + eh * 0.42)
    is_lower = (yy >= y_max - eh * 0.16) & (lum < 120) & (alpha > 40)
    is_corner = (np.abs(xx - iris_cx) > iris_rx * 0.90) & (lum < 160) & (alpha > 35)

    lash_mask = (is_dark & is_upper) | is_lower | is_corner
    lash_mask &= ~(in_iris & (yy > y_min + eh * 0.34) & (yy < y_max - eh * 0.10))

    lash_arr = np.zeros((h, w, 4), dtype=np.uint8)
    lash_arr[lash_mask, :3] = np.clip(rgb[lash_mask], 0, 255).astype(np.uint8)
    lash_arr[lash_mask, 3] = np.clip(alpha[lash_mask], 0, 255).astype(np.uint8)

    white_arr = np.zeros((h, w, 4), dtype=np.uint8)
    for x in range(x_min + 2, x_max - 1):
        col_vis = np.where(alpha[:, x] > 45)[0]
        if len(col_vis) < 4:
            continue
        top_y = int(col_vis.min())
        bot_y = int(col_vis.max())
        nx = (x - cx) / (ew * 0.46)
        if abs(nx) > 0.96:
            continue
        arch_inset = int(round(max(2.0, eh * 0.22) * (1.0 - 0.3 * nx * nx)))
        y_start = top_y + arch_inset
        y_end = bot_y - 1
        if y_end <= y_start:
            continue
        for y in range(y_start, y_end + 1):
            t_v = (y - y_start) / max(1.0, (y_end - y_start))
            shadow = 1.0 - max(0.0, (0.36 - t_v) / 0.36) * 0.14
            edge_a = int(255 * np.clip((0.97 - abs(nx)) / 0.16, 0.0, 1.0))
            white_arr[y, x] = (int(252 * shadow), int(248 * shadow), int(244 * shadow), edge_a)

    full_img = Image.fromarray(arr.astype(np.uint8), "RGBA")
    bb = full_img.getbbox()
    pad = 2
    cb = (max(0, bb[0] - pad), max(0, bb[1] - pad), min(w, bb[2] + pad), min(h, bb[3] + pad)) if bb else (0, 0, w, h)

    white_img = Image.fromarray(white_arr, "RGBA").crop(cb)
    r_c, g_c, b_c, a_c = white_img.split()
    a_c = a_c.filter(ImageFilter.GaussianBlur(radius=0.5))
    white_img = Image.merge("RGBA", (r_c, g_c, b_c, a_c))

    lash_img = Image.fromarray(lash_arr, "RGBA").crop(cb)
    return white_img, lash_img


def split_jacket(im2: Image.Image):
    """
    Extract suit jacket from Image 2 (458, 522, 636, 734) and split into
    seam-aligned layers:
      - jacket_torso.png       : left & right jacket panels + lapels ONLY (open front & back collar removed!)
      - jacket_collar_back.png : back collar arch (sits behind neck!)
      - jacket_sleeve_l.png    : left sleeve (with exact shoulder alignment)
      - jacket_sleeve_r.png    : right sleeve (with exact shoulder alignment)
    """
    crop = im2.crop((458, 522, 636, 734))
    full = extract_alpha_part(crop, alpha_margin=48.0, keep_interior=True, trim=False)
    arr = np.array(full, dtype=np.uint8)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3].astype(np.float32)
    alpha = arr[:, :, 3]
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    # Sample dark taupe inner lining in open center (x=89, y=48)
    lining_rgb = rgb[48, 89]
    dist_lining = np.sqrt(np.sum((rgb - lining_rgb[None, None, :]) ** 2, axis=2))

    # Extract back collar arch (sits BEHIND the neck!)
    collar_back = np.zeros_like(arr)
    collar_mask = (np.arange(h)[:, None] < 38) & (np.arange(w)[None, :] >= 58) & (np.arange(w)[None, :] <= 120)
    collar_back[collar_mask] = arr[collar_mask]

    # Build open-front center mask (including top back collar bar between left/right lapel necks!)
    lining_mask = np.zeros((h, w), dtype=bool)
    q = deque()
    for sx, sy in [(89, 10), (89, 26), (89, 65), (89, 115), (89, 165), (89, 196)]:
        if alpha[sy, sx] > 60:
            lining_mask[sy, sx] = True
            q.append((sy, sx))

    while q:
        cy, cx = q.popleft()
        if cy < 112:
            t = max(0.0, (cy - 12) / 100.0)
            xl = int(66 + t * 8)
            xr = int(112 - t * 8)
        else:
            t = min(1.0, (cy - 112) / 96.0)
            xl = int(74 - t * 12)
            xr = int(104 + t * 12)

        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h - 2 and xl <= nx <= xr and not lining_mask[ny, nx]:
                if alpha[ny, nx] > 30 and lum[ny, nx] < 185 and (dist_lining[ny, nx] < 58 or cy < 24):
                    lining_mask[ny, nx] = True
                    q.append((ny, nx))

    torso_arr = arr.copy()
    torso_arr[lining_mask, 3] = 0
    # Clear ONLY the central back-collar bar between the lapels (x in [71..107], y < 22)
    for y in range(0, 22):
        for x in range(71, 107):
            if lum[y, x] < 185:
                torso_arr[y, x, 3] = 0
    for y in range(186, h):
        for x in range(66, 112):
            if lum[y, x] < 185:
                torso_arr[y, x, 3] = 0

    # Save an UNBROKEN seamless full-front blazer (torso + both sleeves intact, open center transparent!)
    jacket_front_arr = torso_arr.copy()

    sleeve_l_arr = np.zeros_like(arr)
    sleeve_r_arr = np.zeros_like(arr)

    for y in range(h):
        if y < 22:
            seam_l = 0
            seam_r = w
        elif y < 82:
            t = (y - 22) / 60.0
            seam_l = int(round(25 + t * 14))
            seam_r = int(round(153 - t * 14))
        else:
            t = (y - 82) / max(1.0, (h - 82))
            seam_l = int(round(39 - t * 12))
            seam_r = int(round(139 + t * 12))

        if seam_l > 0:
            sleeve_l_arr[y, : seam_l + 9] = arr[y, : seam_l + 9]
            torso_arr[y, : seam_l] = 0
        if seam_r < w:
            sleeve_r_arr[y, seam_r - 9 :] = arr[y, seam_r - 9 :]
            torso_arr[y, seam_r + 1 :] = 0

    def clean_and_locate(a, min_ratio):
        raw = Image.fromarray(a, "RGBA")
        arr_c = np.array(raw)
        fg = arr_c[:, :, 3] > 20
        labels = np.zeros((h, w), dtype=np.int32)
        cur = 0
        counts = {}
        for yy in range(h):
            for xx in range(w):
                if fg[yy, xx] and labels[yy, xx] == 0:
                    cur += 1
                    qq = deque([(yy, xx)])
                    labels[yy, xx] = cur
                    cnt = 0
                    while qq:
                        cy, cx_ = qq.popleft()
                        cnt += 1
                        for ny, nx in ((cy-1,cx_),(cy+1,cx_),(cy,cx_-1),(cy,cx_+1),(cy-1,cx_-1),(cy-1,cx_+1),(cy+1,cx_-1),(cy+1,cx_+1)):
                            if 0 <= ny < h and 0 <= nx < w and fg[ny, nx] and labels[ny, nx] == 0:
                                labels[ny, nx] = cur
                                qq.append((ny, nx))
                    counts[cur] = cnt
        if counts:
            mx = max(counts.values())
            km = np.zeros((h, w), dtype=bool)
            for l, c in counts.items():
                if c >= mx * min_ratio:
                    km |= (labels == l)
            d = km.copy()
            d[1:, :] |= km[:-1, :]
            d[:-1, :] |= km[1:, :]
            d[:, 1:] |= km[:, :-1]
            d[:, :-1] |= km[:, 1:]
            arr_c[~d, 3] = 0
        cleaned = Image.fromarray(arr_c, "RGBA")
        bb = cleaned.getbbox()
        pad = 2
        cb = (max(0, bb[0]-pad), max(0, bb[1]-pad), min(w, bb[2]+pad), min(h, bb[3]+pad))
        cropped = cleaned.crop(cb)
        center = ((cb[0] + cb[2]) / 2.0, (cb[1] + cb[3]) / 2.0)
        return cropped, center

    front_img, fc = clean_and_locate(jacket_front_arr, 0.10)
    torso_img, tc = clean_and_locate(torso_arr, 0.15)
    collar_img, cc = clean_and_locate(collar_back, 0.30)
    sl_img, slc = clean_and_locate(sleeve_l_arr, 0.40)
    sr_img, src = clean_and_locate(sleeve_r_arr, 0.40)

    offsets = {
        "collar_from_front": [round(cc[0] - fc[0], 2), round(cc[1] - fc[1], 2)],
        "collar_from_torso": [round(cc[0] - tc[0], 2), round(cc[1] - tc[1], 2)],
        "sleeve_l_from_torso": [round(slc[0] - tc[0], 2), round(slc[1] - tc[1], 2)],
        "sleeve_r_from_torso": [round(src[0] - tc[0], 2), round(src[1] - tc[1], 2)],
    }
    return front_img, torso_img, collar_img, sl_img, sr_img, offsets


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(QA_DIR, exist_ok=True)

    im2 = Image.open(IMG2_PATH).convert("RGBA")
    im3 = Image.open(IMG3_PATH).convert("RGBA")

    saved = {}

    def save_part(name: str, img: Image.Image):
        path = os.path.join(OUT_DIR, f"{name}.png")
        img.save(path)
        saved[name] = {"file": f"assets/layers/{name}.png", "width": img.width, "height": img.height}

    # --- HAIR (from Image 2) ---
    save_part("hair_front", extract_alpha_part(im2.crop((642, 32, 804, 170)), cc_ratio=0.3, defringe_dark=True))
    save_part("hair_back", extract_alpha_part(im2.crop((1392, 14, 1526, 168)), cc_ratio=0.3, defringe_dark=True))
    save_part("hair_side_l", extract_alpha_part(im2.crop((1162, 108, 1200, 172)), cc_ratio=0.3, defringe_dark=True))
    save_part("hair_side_r", extract_alpha_part(im2.crop((1210, 108, 1248, 172)), cc_ratio=0.3, defringe_dark=True))
    save_part("hair_strand_top_l", extract_alpha_part(im2.crop((1150, 4, 1205, 98)), cc_ratio=0.3, defringe_dark=True))
    save_part("hair_strand_top_r", extract_alpha_part(im2.crop((1294, 6, 1340, 108)), cc_ratio=0.3, defringe_dark=True))

    # --- HEAD, NECK, EARS (from Image 2) ---
    save_part("head_base", extract_clean_head_without_ears(im2))
    save_part("neck", extract_clean_neck(im2))
    save_part("ear_l", extract_alpha_part(im2.crop((770, 256, 806, 310)), cc_ratio=0.4))
    save_part("ear_r", extract_alpha_part(im2.crop((812, 256, 848, 310)), cc_ratio=0.4))

    # --- EYES (from Image 2) ---
    eye_l_white, eye_l_lash = extract_eye_parts(im2, (944, 204, 990, 238), "l")
    eye_r_white, eye_r_lash = extract_eye_parts(im2, (998, 204, 1044, 238), "r")
    save_part("eye_l_white", eye_l_white)
    save_part("eye_l_lash", eye_l_lash)
    save_part("eye_r_white", eye_r_white)
    save_part("eye_r_lash", eye_r_lash)

    save_part("eye_iris", extract_alpha_part(im2.crop((1154, 202, 1184, 236)), alpha_margin=55.0, cc_ratio=0.4))
    save_part("eye_l_smile", extract_alpha_part(im2.crop((1052, 204, 1094, 232)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))
    save_part("eye_r_smile", extract_alpha_part(im2.crop((1106, 204, 1148, 232)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))
    save_part("eye_l_closed", extract_alpha_part(im2.crop((1050, 250, 1094, 274)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))
    save_part("eye_r_closed", extract_alpha_part(im2.crop((1104, 250, 1148, 274)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))

    # --- EYEBROWS (from Image 2) ---
    save_part("brow_l_neutral", extract_alpha_part(im2.crop((1294, 204, 1344, 232)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))
    save_part("brow_r_neutral", extract_alpha_part(im2.crop((1352, 204, 1404, 232)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))
    save_part("brow_l_raised", extract_alpha_part(im2.crop((1414, 198, 1466, 226)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))
    save_part("brow_r_raised", extract_alpha_part(im2.crop((1474, 198, 1526, 226)), alpha_margin=60.0, keep_interior=False, cc_ratio=0.3))

    # --- NOSE & BLUSH (from Image 2) ---
    save_part("nose", extract_soft_feature(im2.crop((944, 446, 972, 478)), low=10, high=38, tint_boost=0.86))
    save_part("blush_soft", extract_soft_feature(im2.crop((1134, 440, 1196, 476)), low=6, high=42))
    save_part("blush_lines", extract_soft_feature(im2.crop((1072, 444, 1118, 474)), low=12, high=46))

    # --- MOUTHS (from Image 2) ---
    save_part("mouth_closed", extract_alpha_part(im2.crop((944, 336, 998, 356)), alpha_margin=64.0, keep_interior=False, cc_ratio=0.3))
    save_part("mouth_smile", extract_alpha_part(im2.crop((1010, 332, 1066, 356)), alpha_margin=64.0, keep_interior=False, cc_ratio=0.3))
    save_part("mouth_frown", extract_alpha_part(im2.crop((944, 376, 998, 396)), alpha_margin=64.0, keep_interior=False, cc_ratio=0.3))

    open_mouth_boxes = {
        "mouth_a": (1078, 326, 1136, 360),
        "mouth_laugh": (1142, 320, 1206, 364),
        "mouth_o": (1222, 320, 1256, 360),
        "mouth_e": (1278, 320, 1328, 360),
        "mouth_u": (1348, 322, 1380, 360),
        "mouth_grin": (1072, 378, 1130, 400),
    }
    for mname, mbox in open_mouth_boxes.items():
        save_part(mname, extract_alpha_part(im2.crop(mbox), alpha_margin=60.0, keep_interior=True, cc_ratio=0.3))

    # --- BODY / CLOTHING / ACCESSORIES (from Image 2) ---
    jacket_front, jacket_torso, jacket_collar_back, sleeve_l, sleeve_r, j_offsets = split_jacket(im2)
    save_part("jacket_front", jacket_front)
    save_part("jacket_torso", jacket_torso)
    save_part("jacket_collar_back", jacket_collar_back)
    save_part("jacket_sleeve_l", sleeve_l)
    save_part("jacket_sleeve_r", sleeve_r)

    # Inner white T-shirt: trim outer square shoulder flaps so it NEVER pokes out above the blazer shoulder slope!
    tee_img = extract_alpha_part(im2.crop((638, 520, 768, 704)), alpha_margin=50.0, cc_ratio=0.4)
    t_arr = np.array(tee_img)
    th, tw, _ = t_arr.shape
    tcx = tw / 2.0
    for y in range(th):
        # Taper top shoulder wings cleanly inside the blazer lapels/shoulders
        max_hw = tw * 0.34 if y < 48 else tw * 0.40
        for x in range(tw):
            if abs(x - tcx) > max_hw:
                t_arr[y, x, 3] = 0
    tee_trimmed = Image.fromarray(t_arr, "RGBA")
    tbb = tee_trimmed.getbbox()
    if tbb:
        tee_trimmed = tee_trimmed.crop((max(0, tbb[0]-2), max(0, tbb[1]-2), min(tw, tbb[2]+2), min(th, tbb[3]+2)))
    save_part("inner_tee", tee_trimmed)
    save_part("necklace", extract_alpha_part(im2.crop((1476, 518, 1516, 610)), alpha_margin=55.0, keep_interior=False, cc_ratio=0.4))
    save_part("watch", extract_alpha_part(im2.crop((1388, 522, 1460, 614)), alpha_margin=55.0, cc_ratio=0.4))

    save_part("sleeve_raised", extract_alpha_part(im2.crop((888, 518, 958, 734)), alpha_margin=50.0, cc_ratio=0.4))
    save_part("hand_relaxed", extract_alpha_part(im2.crop((694, 786, 756, 850)), alpha_margin=55.0, cc_ratio=0.4))
    # Flip right-hand source sprites horizontally so all raised gesture hands are anatomically correct LEFT hands (thumb on viewer-left/inner side)
    save_part("hand_peace", extract_alpha_part(im2.crop((834, 768, 888, 850)), alpha_margin=55.0, cc_ratio=0.4).transpose(Image.FLIP_LEFT_RIGHT))
    save_part("hand_wave", extract_alpha_part(im2.crop((894, 762, 956, 850)), alpha_margin=55.0, cc_ratio=0.4))
    save_part("hand_fist", extract_alpha_part(im2.crop((962, 784, 1014, 850)), alpha_margin=55.0, cc_ratio=0.4).transpose(Image.FLIP_LEFT_RIGHT))

    # --- EXPRESSION FX SYMBOLS (from Image 3) ---
    fx_boxes = {
        "fx_sparkle": (708, 680, 748, 712),
        "fx_sweat": (764, 680, 790, 714),
        "fx_anger": (808, 678, 842, 712),
        "fx_question": (860, 678, 890, 714),
        "fx_exclaim": (906, 676, 932, 714),
        "fx_heart": (712, 720, 748, 750),
        "fx_gloom": (812, 720, 844, 752),
        "fx_puff": (858, 720, 894, 750),
        "fx_zzz": (904, 716, 944, 750),
    }
    for fx_name, fx_box in fx_boxes.items():
        save_part(fx_name, extract_alpha_part(im3.crop(fx_box), alpha_margin=45.0, keep_interior=True, cc_ratio=0.05))

    manifest = {"layers": saved, "jacket_offsets": j_offsets}
    manifest_path = os.path.join(OUT_DIR, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    print("Jacket exact pixel offsets:", j_offsets)

    # --- GENERATE CALIBRATED V4 PREVIEW MATCHING OFFICIAL FRONT REFERENCE ---
    W, H = 900, 1050
    stage = Image.new("RGBA", (W, H), (247, 244, 239, 255))

    def place(name, cx, cy, scale=1.0, flip_x=False, alpha_mult=1.0):
        im = Image.open(os.path.join(OUT_DIR, f"{name}.png")).convert("RGBA")
        if flip_x:
            im = im.transpose(Image.FLIP_LEFT_RIGHT)
        nw, nh = max(1, int(round(im.width * scale))), max(1, int(round(im.height * scale)))
        im = im.resize((nw, nh), Image.LANCZOS)
        if alpha_mult < 1.0:
            r, g, b, a = im.split()
            a = a.point(lambda v: int(v * alpha_mult))
            im = Image.merge("RGBA", (r, g, b, a))
        x = int(round(cx - nw / 2))
        y = int(round(cy - nh / 2))
        stage.alpha_composite(im, (x, y))

    cx = W / 2
    j_scale = 3.45
    j_cy = 875
    place("hair_back", cx, 316, scale=1.84)
    place("jacket_collar_back", cx + j_offsets["collar_from_front"][0] * j_scale, j_cy + j_offsets["collar_from_front"][1] * j_scale, scale=j_scale)
    place("inner_tee", cx, 808, scale=2.95)
    place("neck", cx, 534, scale=2.04)
    place("necklace", cx, 588, scale=1.96)
    place("jacket_front", cx, j_cy, scale=j_scale)

    # Head & Ears — exact sleek adult proportions matching ref_front_body!
    place("ear_l", cx - 96, 386, scale=1.48)
    place("ear_r", cx + 96, 386, scale=1.48)
    place("head_base", cx, 356, scale=2.00)

    # Facial features — aligned symmetrically inside face plane
    place("blush_soft", cx - 52, 412, scale=0.95, alpha_mult=0.30)
    place("blush_soft", cx + 52, 412, scale=0.95, alpha_mult=0.30)
    place("nose", cx + 1, 404, scale=1.22)

    place("eye_l_white", cx - 45, 376, scale=1.38)
    place("eye_iris", cx - 44, 377, scale=1.20)
    place("eye_l_lash", cx - 45, 376, scale=1.38)

    place("eye_r_white", cx + 45, 376, scale=1.38)
    place("eye_iris", cx + 44, 377, scale=1.20)
    place("eye_r_lash", cx + 45, 376, scale=1.38)

    place("brow_l_neutral", cx - 46, 344, scale=1.45)
    place("brow_r_neutral", cx + 46, 344, scale=1.45)
    place("mouth_smile", cx, 448, scale=1.32)

    # Neat tailored front bangs hugging cranium & temples cleanly (NO pasted cheek smudges!)
    place("hair_front", cx, 286, scale=1.82)

    preview_path = os.path.join(QA_DIR, "qa_assembled_v4.png")
    stage.save(preview_path)
    print(f"Saved {len(saved)} layers & calibrated v4 preview -> {preview_path}")


if __name__ == "__main__":
    main()
