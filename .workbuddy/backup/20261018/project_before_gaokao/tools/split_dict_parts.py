#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把索引/短语表切成 ≤1024 字节的小片 —— **完全照搬键盘 crabKeyboard 的存储方式**

【为什么必须切】
crabKeyboard（真机验证可用）的索引是**物理切成小文件**的：
    rawfile/pinyinDictV5_20260416/key0.dat, key1.dat, ... 每个 ≤1KB
所以它读索引时永远只是「一次 readText({uri, position, length})」——
不重试、不分块、不加超时（见 common/keyboard/lookupDictV5.js）。

而本工程把索引塞成**单文件**（eni.dat 13799B / ph.dat 8134B），
超过 lite 单次 readText 的上限 → 只能自己搞「分块 + 重试 + 超时」✗
那套机器本身就是所有疑难杂症的来源。

【切法】
- 按**行边界**切（不破坏 `offset|word` 记录）
- 每片 ≤ 1024 字节（照键盘的单次读长度）
- 产物：`eni0.dat, eni1.dat, ...` / `ph0.dat, ph1.dat, ...`
- 同时把**片数**写进 `ltdict/PARTS.txt`，供生成 JS 常量用（不要让运行期去猜）

用法：python tools/split_dict_parts.py
"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile', 'ltdict')

CHUNK = 1024          # 照键盘：单次读 ≤1024
TARGETS = [('eni.dat', 'eni'), ('ph.dat', 'ph'), ('cni.dat', 'cni')]


def split_one(path, prefix):
    with open(path, 'r', encoding='utf-8', errors='ignore') as f:
        raw = f.read()
    # ⚠️ 两种分隔都要支持：idx 是「\n 每行一条」，ph.dat 是「; 分隔记录、**没有换行**」
    sep = '\n' if '\n' in raw else ';'
    lines = raw.split(sep)
    parts = []
    cur = []
    cur_len = 0
    for i, ln in enumerate(lines):
        piece = ln + (sep if i < len(lines) - 1 else '')
        # 单行就超过 CHUNK 的极端情况：整行独占一片
        if cur_len + len(piece.encode('utf-8')) > CHUNK and cur:
            parts.append(''.join(cur))
            cur = []
            cur_len = 0
        cur.append(piece)
        cur_len += len(piece.encode('utf-8'))
    if cur:
        parts.append(''.join(cur))

    # 清掉旧的切片，避免残留（改了词库后片数会变）
    for old in os.listdir(D):
        if old.startswith(prefix) and old.endswith('.dat') and old != os.path.basename(path):
            # 只删形如 eni0.dat / eni12.dat 的（保留原文件 eni.dat 本身）
            rest = old[len(prefix):-4]
            if rest.isdigit():
                os.remove(os.path.join(D, old))

    for n, body in enumerate(parts):
        with open(os.path.join(D, '%s%d.dat' % (prefix, n)), 'w', encoding='utf-8') as f:
            f.write(body)

    sizes = [len(p.encode('utf-8')) for p in parts]
    print('  %-10s → %2d 片 %-3s  单片最大 %d B  （原始 %d B）'
          % (os.path.basename(path), len(parts), prefix, max(sizes), len(raw.encode('utf-8'))))
    return len(parts), sizes


def main():
    print('=== 照键盘方式切索引片（每片 ≤%d B）===' % CHUNK)
    info = {}
    for name, prefix in TARGETS:
        p = os.path.join(D, name)
        if not os.path.isfile(p):
            print('  ! 跳过（不存在）:', name)
            continue
        info[prefix] = split_one(p, prefix)

    with open(os.path.join(D, 'PARTS.txt'), 'w', encoding='utf-8') as f:
        for prefix, (n, sizes) in info.items():
            f.write('%s %d %s\n' % (prefix, n, ','.join(str(s) for s in sizes)))
    print()
    print('  片数清单已写入 ltdict/PARTS.txt')
    for prefix, (n, sizes) in info.items():
        print('    %-4s %2d 片: %s' % (prefix, n, ','.join(str(s) for s in sizes)))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
