"""Собирает GIF-анимации ZecBrew из PNG, сгенерированных Codex.

steam-loop.gif: cappuccino.png + процедурный пар (бесшовная петля).
paid.gif: coin.png падает в cappuccino.png + тёплая искра, затем держит кадр.
syncing.gif: вращающаяся янтарная орбита на тёмном фоне (процедурно).
"""
import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageChops

SRC = Path(sys.argv[1])
OUT = Path(sys.argv[2])
S = 480
BG = (12, 9, 7)


def load(name, size=S):
    im = Image.open(SRC / f"{name}.png").convert("RGB")
    return im.resize((size, size), Image.LANCZOS)


def quant(frames):
    # общая палитра на все кадры + дизеринг: меньше полос и мерцания
    pick = frames[:: max(1, len(frames) // 8)]
    w, h = frames[0].size
    mont = Image.new("RGB", (w * len(pick), h))
    for i, f in enumerate(pick):
        mont.paste(f, (i * w, 0))
    ref = mont.quantize(colors=255, method=Image.Quantize.MEDIANCUT)
    return [f.quantize(palette=ref, dither=Image.Dither.FLOYDSTEINBERG) for f in frames]


def save_gif(frames, path, duration, loop=0):
    pal = quant(frames)
    pal[0].save(path, save_all=True, append_images=pal[1:], duration=duration,
                loop=loop, optimize=True, disposal=1)


def steam_layer(t, n_frames, cx, top, seed=7):
    """Полупрозрачные завитки пара; фаза t/n_frames циклична -> бесшовно."""
    layer = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(layer)
    rnd = random.Random(seed)
    wisps = [(rnd.uniform(-40, 40), rnd.uniform(0, 1), rnd.uniform(0.6, 1.2)) for _ in range(14)]
    for dx, phase, amp in wisps:
        p = (t / n_frames + phase) % 1.0
        y = top - p * 170
        x = cx + dx + math.sin(p * 2 * math.pi * 1.5 + phase * 6) * 18 * amp
        r = 10 + p * 26
        a = int(120 * math.sin(p * math.pi) ** 1.5)
        d.ellipse([x - r, y - r * 1.3, x + r, y + r * 1.3], fill=a)
    return layer.filter(ImageFilter.GaussianBlur(14))


def add_light(base, mask, color=(235, 225, 210)):
    col = Image.new("RGB", base.size, color)
    return Image.composite(col, base, mask)


def steam_loop():
    base = load("cappuccino")
    n = 30
    frames = [add_light(base, steam_layer(i, n, S // 2, S * 0.42)) for i in range(n)]
    save_gif(frames, OUT / "steam-loop.gif", 70)


def coin_sprite(size):
    im = Image.open(SRC / "coin.png").convert("RGB").resize((size, size), Image.LANCZOS)
    # маска: светлые (золотые) пиксели монеты, тёмный фон отрезаем
    lum = im.convert("L").point(lambda v: 255 if v > 45 else 0)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse([size * 0.12, size * 0.12, size * 0.88, size * 0.88], fill=255)
    mask = ImageChops.multiply(mask, lum).filter(ImageFilter.GaussianBlur(1.5))
    return im, mask


def paid():
    base = load("cappuccino")
    coin, cmask = coin_sprite(120)
    frames, durs = [], []
    cx, land = S // 2, int(S * 0.40)
    fall = 14
    for i in range(fall):
        p = (i + 1) / fall
        y = int(-40 + (land + 40) * p * p)
        sc = 1.0 - 0.35 * p
        sz = max(8, int(120 * sc))
        c = coin.resize((sz, sz), Image.LANCZOS)
        m = cmask.resize((sz, sz), Image.LANCZOS)
        if p > 0.85:
            m = m.point(lambda v, k=(1 - p) / 0.15: int(v * k))
        f = base.copy()
        f.paste(c, (cx - sz // 2, y - sz // 2), m)
        frames.append(f)
        durs.append(45)
    # искра и тёплое свечение
    for j in range(12):
        k = j / 11
        f = base.copy()
        glow = Image.new("L", (S, S), 0)
        gd = ImageDraw.Draw(glow)
        r = 30 + 90 * k
        gd.ellipse([cx - r, land - r * 0.5, cx + r, land + r * 0.5], fill=int(230 * (1 - k) ** 0.7))
        rnd = random.Random(3)
        for _ in range(18):
            ang = rnd.uniform(math.pi * 1.05, math.pi * 1.95)
            dist = (40 + rnd.uniform(0, 80)) * k
            x, y = cx + math.cos(ang) * dist, land + math.sin(ang) * dist * 0.9
            sr = 6 * (1 - k) + 1.5
            gd.ellipse([x - sr, y - sr, x + sr, y + sr], fill=int(255 * (1 - k)))
        glow = glow.filter(ImageFilter.GaussianBlur(2))
        frames.append(add_light(f, glow, (255, 196, 90)))
        durs.append(55)
    frames.append(base.copy())
    durs.append(60000)  # держим финальный кадр
    pal = quant(frames)
    pal[0].save(OUT / "paid.gif", save_all=True, append_images=pal[1:], duration=durs,
                optimize=True, disposal=1)  # без loop -> проигрывается один раз


def syncing():
    n = 40
    ss = 2
    frames = []
    for i in range(n):
        big = S * ss
        im = Image.new("RGB", (big, big), BG)
        # мягкий тёплый фон
        vign = Image.new("L", (big, big), 0)
        ImageDraw.Draw(vign).ellipse([big * .2, big * .2, big * .8, big * .8], fill=40)
        im = add_light(im, vign.filter(ImageFilter.GaussianBlur(80 * ss)), (60, 38, 18))
        layer = Image.new("L", (big, big), 0)
        d = ImageDraw.Draw(layer)
        c, R = big / 2, big * 0.30
        d.ellipse([c - R, c - R, c + R, c + R], outline=45, width=3 * ss)
        a0 = 2 * math.pi * i / n
        for k in range(60):  # хвост кометы
            a = a0 - k * 0.035
            x, y = c + math.cos(a) * R, c + math.sin(a) * R
            r = (9 - k * 0.13) * ss
            if r <= 0:
                break
            d.ellipse([x - r, y - r, x + r, y + r], fill=int(255 * (1 - k / 60) ** 1.6))
        # вторая, внутренняя орбита в противофазе
        R2 = big * 0.18
        a1 = -a0 * 1.5
        for k in range(30):
            a = a1 + k * 0.05
            x, y = c + math.cos(a) * R2, c + math.sin(a) * R2
            r = (5 - k * 0.15) * ss
            if r <= 0:
                break
            d.ellipse([x - r, y - r, x + r, y + r], fill=int(160 * (1 - k / 30)))
        glow = layer.filter(ImageFilter.GaussianBlur(6 * ss))
        layer = ImageChops.lighter(layer, glow)
        im = add_light(im, layer, (244, 183, 40))
        frames.append(im.resize((S, S), Image.LANCZOS))
    save_gif(frames, OUT / "syncing.gif", 40)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    steam_loop()
    paid()
    syncing()
    for g in ("steam-loop", "paid", "syncing"):
        p = OUT / f"{g}.gif"
        print(p.name, p.stat().st_size)
