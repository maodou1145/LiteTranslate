#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
test_dict_v5.py —— 用 Python 复现 devdemo lookupDictV5 的检索算法，离线验证生成的索引树。

不依赖真机/构建：直接读 rawfile/dictv5/en 与 rawfile/cnidx，
逐层按 base94 偏移下钻，确认「常用词 / 短语 / 变体 / 中文反查」全部命中。

用法： python tools/test_dict_v5.py
"""

import io
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
EN = os.path.join(RAW, 'dictv5', 'en')
CNIDX = os.path.join(RAW, 'cnidx')
SEP_ENTRY = '\x1e'
SEP_OFFLEN = '\x1f'


def from94(s):
    r = 0
    for c in s:
        r = r * 94 + (ord(c) - 33)
    return r


def read_bytes(path, pos, length):
    with io.open(path, 'rb') as f:
        f.seek(pos)
        return f.read(length).decode('utf-8', errors='replace')


def normalize(s):
    return ''.join(c for c in s.lower()
                   if c not in ('-', "'", '’', ' ', '\u3000'))


def lookup(base, key, verbose=False):
    """复现 devdemo：depth=0 读全 key0.dat → 逐字符下钻 → bestMatch 取 value<d>.dat。"""
    search = normalize(key)
    depth = 0
    best = None
    text = read_bytes(os.path.join(base, 'key0.dat'), 0, 65536)
    while True:
        target = search[depth] if depth < len(search) else None
        nxt = None
        for entry in text.split(SEP_ENTRY):
            if not entry:
                continue
            ch = entry[0]
            parts = entry[1:].split(SEP_OFFLEN)
            if len(parts) < 2:
                continue
            off, ln = from94(parts[0]), from94(parts[1])
            if ch == '_':
                best = (off, ln, depth, search[:depth])
            if ch == target:
                nxt = (off, ln)
                break
        if nxt is None:
            break
        off, ln = nxt
        depth += 1
        if depth > 64:
            break
        kp = os.path.join(base, 'key%d.dat' % depth)
        if not os.path.isfile(kp):
            break
        text = read_bytes(kp, off, ln)
        if verbose:
            print('   depth=%d off=%d len=%d entries=%d' % (depth, off, ln, len(text.split(SEP_ENTRY))))
    if best is None:
        return None, None
    off, ln, d, matched_key = best
    vp = os.path.join(base, 'value%d.dat' % d)
    if not os.path.isfile(vp):
        return None, None
    return matched_key, read_bytes(vp, off, ln)


def cn_lookup(q):
    """复现 search_word.js 的中文桶逻辑（首字码点 % 128）。"""
    if not q:
        return []
    b = ord(q[0]) % 128
    path = os.path.join(CNIDX, 'b%03d.bin' % b)
    if not os.path.isfile(path):
        return []
    text = io.open(path, 'rb').read().decode('utf-8', errors='replace')
    out, seen = [], set()
    for line in text.split('\n'):
        if not line:
            continue
        p = line.split('|')
        if len(p) < 2 or p[0].find(q) == -1:
            continue
        if p[1] in seen:
            continue
        seen.add(p[1])
        out.append(p[1])
        if len(out) >= 12:
            break
    return out


def main():
    print('== V5 索引树离线自测 ==')
    ok = fail = 0
    words = ['a', 'about', 'apple', 'book', 'bus', 'cat', 'day', 'due', 'due to',
             'english', 'house', 'look', 'look after', 'put', 'run', 'student',
             'study', 'teacher', 'time', 'water', 'word', 'work', 'zebra',
             'X-ray', 'xray', 'x-ray', 'T-shirt', 'tshirt']
    for w in words:
        k, v = lookup(EN, w)
        good = v is not None and v.startswith(('A|', 'B|'))
        if good:
            ok += 1
            print('  OK   %-14s -> %s' % (w, v.split('|')[1]))
        else:
            fail += 1
            print('  MISS %-14s (best=%r)' % (w, k))

    print('== 中文反查桶 ==')
    for q in ['学校', '苹果', '朋友', '学习', '重要', '因为', '白天', '工作']:
        r = cn_lookup(q)
        if r:
            ok += 1
            print('  OK   %-6s -> %s' % (q, ', '.join(r[:4])))
        else:
            fail += 1
            print('  MISS %-6s' % q)

    print('== 索引完整性 ==')
    ks = sorted(int(f[3:-4]) for f in os.listdir(EN)
                if f.startswith('key') and f.endswith('.dat'))
    missing = []
    for d in ks:
        text = read_bytes(os.path.join(EN, 'key%d.dat' % d), 0, 10 * 1024 * 1024)
        for entry in text.split(SEP_ENTRY):
            if not entry:
                continue
            parts = entry[1:].split(SEP_OFFLEN)
            if len(parts) < 2:
                continue
            off, ln = from94(parts[0]), from94(parts[1])
            path = (os.path.join(EN, 'value%d.dat' % d) if entry[0] == '_'
                    else os.path.join(EN, 'key%d.dat' % (d + 1)))
            if not os.path.isfile(path):
                missing.append(path)
                continue
            if off + ln > os.path.getsize(path):
                missing.append('%s off=%d len=%d' % (path, off, ln))
    if missing:
        fail += 1
        print('  FAIL 越界/缺文件 %d 处: %s' % (len(missing), missing[:3]))
    else:
        ok += 1
        print('  OK   %d 层索引区间全部在文件内' % len(ks))

    print('\n结果：%d 通过 / %d 失败' % (ok, fail))
    return 0 if fail == 0 else 1


if __name__ == '__main__':
    raise SystemExit(main())
