#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成 LiteTranslate 的全部图标 PNG（严格照 Weardict 参考图：大圆 + 竖直渐变）

① 主菜单图标 → entry/src/main/js/MainAbility/common/icons/ico_*.png（208×208，显示 104px）
② 应用图标   → resources/base/media/icon.png（114×114）/ icon_small.png（80×80）

【照图要点】
· 图标是**大圆形**、带**竖直渐变**（上亮下暗），不是纯色平涂；
· 按 4 倍作画再缩回，边缘干净。

用法：python tools/gen_icons.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

SS = 4
ICON_S = 208                # 菜单图标（显示 104px）
APP_S = 114
APP_SMALL_S = 80

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ICON_DIR = os.path.join(ROOT, "entry", "src", "main", "js", "MainAbility", "common", "icons")
MEDIA_DIR = os.path.join(ROOT, "entry", "src", "main", "resources", "base", "media")

W = (255, 255, 255, 255)
FONT_CANDIDATES = [
    "C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/simhei.ttf", "C:/Windows/Fonts/simsun.ttc",
]


def load_font(size):
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return None


def canvas(size, c_top, c_bot):
    """竖直渐变填充的圆 + draw + 坐标换算"""
    big = size * SS
    grad = Image.new("RGBA", (big, big))
    gd = ImageDraw.Draw(grad)
    for y in range(big):
        t = y / float(big - 1)
        col = tuple(int(c_top[i] + (c_bot[i] - c_top[i]) * t) for i in range(3)) + (255,)
        gd.line([(0, y), (big, y)], fill=col)
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, big - 1, big - 1], fill=255)
    im = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    im.paste(grad, (0, 0), mask)
    return im, ImageDraw.Draw(im), (lambda v: int(round(v * SS)))


def save(im, size, path):
    im = im.resize((size, size), Image.LANCZOS)
    dd = os.path.dirname(path)
    if dd and not os.path.isdir(dd):
        os.makedirs(dd)
    im.save(path, "PNG", optimize=True)
    print("  %-44s %d×%d  %d B" % (path.replace(ROOT + os.sep, "").replace("\\", "/"),
                                   size, size, os.path.getsize(path)))


def line(d, k, pts, w, fill=W):
    d.line([(k(x), k(y)) for x, y in pts], fill=fill, width=k(w))


def poly(d, k, pts, fill=W):
    d.polygon([(k(x), k(y)) for x, y in pts], fill=fill)


# 颜色按参考图取（上亮下暗）
BLUE_T, BLUE_B = (59, 130, 246), (29, 78, 216)
GREEN_T, GREEN_B = (52, 199, 89), (27, 142, 60)
ORANGE_T, ORANGE_B = (245, 158, 11), (180, 83, 9)
PURPLE_T, PURPLE_B = (126, 87, 194), (74, 40, 140)
GRAY_T, GRAY_B = (142, 142, 147), (72, 72, 74)
DEEP_T, DEEP_B = (33, 118, 210), (13, 71, 161)


def ico_translate():
    im, d, k = canvas(ICON_S, BLUE_T, BLUE_B)
    line(d, k, [(64, 84), (132, 84)], 14)
    poly(d, k, [(128, 64), (156, 84), (128, 104)])
    line(d, k, [(144, 128), (76, 128)], 14)
    poly(d, k, [(80, 108), (52, 128), (80, 148)])
    save(im, ICON_S, os.path.join(ICON_DIR, "ico_translate.png"))


def ico_history():
    im, d, k = canvas(ICON_S, GREEN_T, GREEN_B)
    d.ellipse([k(40), k(40), k(168), k(168)], outline=W, width=k(14))
    line(d, k, [(104, 104), (104, 64)], 14)
    line(d, k, [(104, 104), (136, 122)], 14)
    save(im, ICON_S, os.path.join(ICON_DIR, "ico_history.png"))


def ico_note():
    im, d, k = canvas(ICON_S, ORANGE_T, ORANGE_B)
    d.rounded_rectangle([k(56), k(40), k(152), k(168)], radius=k(16), fill=W)
    for y in (76, 104, 132):
        line(d, k, [(76, y), (132, y)], 12, ORANGE_B)
    save(im, ICON_S, os.path.join(ICON_DIR, "ico_note.png"))


def ico_setting():
    import math
    im, d, k = canvas(ICON_S, BLUE_T, BLUE_B)
    for i in range(8):
        a = math.pi * 2 * i / 8.0
        line(d, k, [(104 + 44 * math.cos(a), 104 + 44 * math.sin(a)),
                    (104 + 66 * math.cos(a), 104 + 66 * math.sin(a))], 20)
    d.ellipse([k(62), k(62), k(146), k(146)], outline=W, width=k(16))
    save(im, ICON_S, os.path.join(ICON_DIR, "ico_setting.png"))


def ico_about():
    im, d, k = canvas(ICON_S, GRAY_T, GRAY_B)
    d.ellipse([k(94), k(48), k(114), k(68)], fill=W)
    d.rounded_rectangle([k(94), k(84), k(114), k(156)], radius=k(10), fill=W)
    save(im, ICON_S, os.path.join(ICON_DIR, "ico_about.png"))


def app_icon(size, path):
    im, d, k = canvas(size, DEEP_T, DEEP_B)
    f = load_font(int(size * 0.62 * SS))
    if f is not None:
        bb = d.textbbox((0, 0), "译", font=f)
        d.text((k(size / 2) - (bb[2] - bb[0]) / 2 - bb[0],
                k(size / 2) - (bb[3] - bb[1]) / 2 - bb[1]), "译", font=f, fill=W)
    else:
        line(d, k, [(size * 0.30, size * 0.40), (size * 0.64, size * 0.40)], size * 0.07)
        poly(d, k, [(size * 0.62, size * 0.28), (size * 0.77, size * 0.40), (size * 0.62, size * 0.52)])
        line(d, k, [(size * 0.70, size * 0.62), (size * 0.36, size * 0.62)], size * 0.07)
        poly(d, k, [(size * 0.38, size * 0.50), (size * 0.23, size * 0.62), (size * 0.38, size * 0.74)])
    save(im, size, path)


if __name__ == "__main__":
    print("① 主菜单图标（%d×%d，显示 %dpx，竖直渐变）" % (ICON_S, ICON_S, ICON_S // 2))
    ico_translate()
    ico_history()
    ico_note()
    ico_setting()
    ico_about()
    print("② 应用图标")
    app_icon(APP_S, os.path.join(MEDIA_DIR, "icon.png"))
    app_icon(APP_SMALL_S, os.path.join(MEDIA_DIR, "icon_small.png"))
    print("完成")
