#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 Lite hap 里的 *.png.bin 还原成真正的 PNG

【格式】（实测 Weardict 包）
    [4B 魔数 0x00010000 (LE)]
    [2B 宽 (LE)]
    [2B 高 (LE)]
    [w*h*4 字节 RGBA 原始像素，行优先]
验算：92×92 的图标 = 92*92*4 + 8 = 33864 B —— 与文件大小完全吻合 ✅

⚠️ 注意：不是所有 *.png.bin 都是这种「原始像素」——构建缓存型的 .bin 会几乎全 0 字节。
   本脚本会跳过尺寸/长度对不上的文件。

用法：python tools/reverse/bin_to_png.py <含 .bin 的目录> <输出目录>
"""
import io
import os
import sys

from PIL import Image

MAGIC = b'\x00\x01\x00\x00'


def convert(src, dst):
    b = open(src, 'rb').read()
    if len(b) < 8:
        return None
    w = int.from_bytes(b[4:6], 'little')
    h = int.from_bytes(b[6:8], 'little')
    if w <= 0 or h <= 0 or w > 1024 or h > 1024:
        return None
    need = 8 + w * h * 4
    if len(b) < need:
        return None
    px = b[8:need]
    if px.count(0) == len(px):          # 全透明的构建缓存，跳过
        return None
    im = Image.frombytes('RGBA', (w, h), px)
    d = os.path.dirname(dst)
    if d and not os.path.isdir(d):
        os.makedirs(d)
    im.save(dst, 'PNG', optimize=True)
    return (w, h, os.path.getsize(dst))


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else '.'
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(root, '_png')
    n = 0
    for dp, _dn, fns in os.walk(root):
        for fn in fns:
            if not fn.endswith('.png.bin'):
                continue
            src = os.path.join(dp, fn)
            name = fn[:-4]                      # 去掉 .bin
            rel = os.path.relpath(dp, root).replace('..', '_')
            dst = os.path.join(out, rel, name) if rel != '.' else os.path.join(out, name)
            r = convert(src, dst)
            if r:
                print('  %-30s %dx%d -> %d B' % (name, r[0], r[1], r[2]))
                n += 1
    print('共还原 %d 个 PNG -> %s' % (n, out))


if __name__ == '__main__':
    main()
