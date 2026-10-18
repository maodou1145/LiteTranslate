#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成应用图标（腕上词典-耄耋特供）

设计：深靛蓝渐变圆底 + **摊开的书**（左页 A、右页 文）——一眼看出是「中英词典」。
输出：resources/base/media/icon.png(114) 与 icon_small.png(80)

按 8 倍超采样作画，缩回后边缘干净。文字颜色取渐变的中间色，
让「A / 文」看起来像从书页里镂空出来的。

用法：python tools/gen_app_icon.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

SS = 8
SIZES = [(114, 'icon.png'), (80, 'icon_small.png')]
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
MEDIA = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'base', 'media')

TOP = (79, 70, 229)      # #4F46E5 靛蓝
BOT = (49, 46, 129)      # #312E81 深靛
INK = (60, 56, 178)      # 书页上文字的颜色（介于两色之间）
PAGE = (255, 255, 255, 255)

FONTS = ['C:/Windows/Fonts/msyhbd.ttc', 'C:/Windows/Fonts/msyh.ttc',
         'C:/Windows/Fonts/simhei.ttf', 'C:/Windows/Fonts/simsun.ttc',
         'C:/Windows/Fonts/arialbd.ttf']


def font(px):
    for f in FONTS:
        if os.path.exists(f):
            try:
                return ImageFont.truetype(f, px)
            except Exception:
                pass
    return None


def draw(size, path):
    S = size * SS
    k = lambda v: int(round(v * SS * size / 100.0))     # 100 设计空间 → 像素

    # ① 竖直渐变圆底
    grad = Image.new('RGB', (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / float(S - 1)
        gd.line([(0, y), (S, y)],
                fill=tuple(int(TOP[i] + (BOT[i] - TOP[i]) * t) for i in range(3)))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, S - 1, S - 1], fill=255)
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    im.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(im)

    # ② 摊开的书：左右两页（顶边向书脊收拢，底边同样）
    d.polygon([(k(15), k(33)), (k(50), k(26)), (k(50), k(85)), (k(15), k(78))], fill=PAGE)
    d.polygon([(k(85), k(33)), (k(50), k(26)), (k(50), k(85)), (k(85), k(78))], fill=PAGE)
    # 书脊
    d.line([(k(50), k(26)), (k(50), k(85))], fill=INK, width=max(1, k(1.6)))

    # ③ 左页 A、右页 文
    f = font(k(30))
    if f is not None:
        for txt, cx in (('A', 32.5), ('文', 67.5)):
            bb = d.textbbox((0, 0), txt, font=f)
            d.text((k(cx) - (bb[2] - bb[0]) / 2 - bb[0],
                    k(55) - (bb[3] - bb[1]) / 2 - bb[1]), txt, font=f, fill=INK)
    else:
        # 无字体兜底：画两横两竖当字母
        d.rectangle([k(24), k(44), k(41), k(48)], fill=INK)
        d.rectangle([k(59), k(44), k(76), k(48)], fill=INK)

    im = im.resize((size, size), Image.LANCZOS)
    dd = os.path.dirname(path)
    if dd and not os.path.isdir(dd):
        os.makedirs(dd)
    im.save(path, 'PNG', optimize=True)
    print('  %-34s %d×%d  %d B'
          % (path.replace(ROOT + os.sep, '').replace('\\', '/'), size, size,
             os.path.getsize(path)))


if __name__ == '__main__':
    print('应用图标（深靛渐变圆 + 摊开的书 A/文）')
    for sz, name in SIZES:
        draw(sz, os.path.join(MEDIA, name))
    print('完成')
