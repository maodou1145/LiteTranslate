#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
解析 Weardict（腕上词典·高考）的二进制词典 → 可读 TSV

格式来自其 pages/search_word/search_word.js 的读取逻辑：

  · dic_a.bin / dic_b.bin 本质是**一整条 | 分隔的扁平字段流**，
    靠 getDictFieldCount() 的规则逐条步进（不是每行一条）。

  · A 词典（dic_a.bin，字段多、信息全）：
      含标记 "__WEICI_A_V2__" 的条目 → 9 字段：
        [0]词 [1]__WEICI_A_V2__ [2]词性 [3]音标 [4]词频
        [5]释义 [6]例句 [7]例句翻译 [8]额外
      老格式条目 → 5 字段：
        [0]词 [1]词性 [2]释义 [3]例句 [4]例句翻译
      ⇒ 判别方式：t[i+1] == "__WEICI_A_V2__" ? 步进 9 : 步进 5

  · B 词典（dic_b.bin）：2 字段 → [0]词 [1]释义

输出：dic_a.tsv / dic_b.tsv（UTF-8，字段用 \\t 分隔，词条内换行已清理）

用法：python tools/reverse/parse_weardict.py
"""
import io
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
DICT_DIR = os.path.join(ROOT, '_reverse', 'weardict', 'raw', 'hap', 'assets', 'js',
                        'default', 'common', 'dict')
OUT_DIR = os.path.join(ROOT, '_reverse', 'weardict', 'parsed')

MARK = '__WEICI_A_V2__'


def clean(s):
    """去掉会破坏 TSV 的字符"""
    if s is None:
        return ''
    return s.replace('\t', ' ').replace('\r', ' ').replace('\n', ' ').strip()


def parse_a(path, out):
    raw = io.open(path, encoding='utf-8', errors='replace').read()
    t = raw.split('|')
    rows = []
    i = 0
    n = len(t)
    stat = {'v2': 0, 'old': 0, 'skip': 0}
    while i < n:
        if not t[i]:
            i += 1
            stat['skip'] += 1
            continue
        if i + 1 < n and t[i + 1] == MARK:
            if i + 8 >= n:
                break
            word, part, phon, freq = t[i], t[i + 2], t[i + 3], t[i + 4]
            mean, ex, tran, extra = t[i + 5], t[i + 6], t[i + 7], t[i + 8]
            step = 9
            stat['v2'] += 1
        else:
            if i + 4 >= n:
                break
            word, part, phon, freq = t[i], t[i + 1], '', ''
            mean, ex, tran, extra = t[i + 2], t[i + 3], t[i + 4], ''
            step = 5
            stat['old'] += 1
        if word:
            rows.append([clean(word), clean(phon), clean(part), clean(freq),
                         clean(mean), clean(ex), clean(tran), clean(extra)])
        i += step
    with io.open(out, 'w', encoding='utf-8', newline='\n') as f:
        f.write('word\tphonetic\tpos\tfreq\tmean\tex\ttran\textra\n')
        for r in rows:
            f.write('\t'.join(r) + '\n')
    return rows, stat


def parse_b(path, out):
    raw = io.open(path, encoding='utf-8', errors='replace').read()
    t = raw.split('|')
    rows = []
    i = 0
    n = len(t)
    while i + 1 < n:
        w = t[i]
        m = t[i + 1]
        if w:
            rows.append([clean(w), clean(m)])
        i += 2
    with io.open(out, 'w', encoding='utf-8', newline='\n') as f:
        f.write('word\tmean\n')
        for r in rows:
            f.write('\t'.join(r) + '\n')
    return rows, {'pairs': len(rows)}


def main():
    if not os.path.isdir(OUT_DIR):
        os.makedirs(OUT_DIR)

    a_bin = os.path.join(DICT_DIR, 'dic_a.bin')
    b_bin = os.path.join(DICT_DIR, 'dic_b.bin')

    rows_a, st_a = parse_a(a_bin, os.path.join(OUT_DIR, 'dic_a.tsv'))
    print('A 词典: %d 条  (V2格式 %d / 老格式 %d / 跳过空 %d)'
          % (len(rows_a), st_a['v2'], st_a['old'], st_a['skip']))
    with_ex = sum(1 for r in rows_a if r[5])
    with_ph = sum(1 for r in rows_a if r[1])
    print('   含例句 %d 条, 含音标 %d 条' % (with_ex, with_ph))

    rows_b, st_b = parse_b(b_bin, os.path.join(OUT_DIR, 'dic_b.tsv'))
    print('B 词典: %d 条' % len(rows_b))

    print()
    print('样例（A，前 3 条有例句的）:')
    c = 0
    for r in rows_a:
        if r[5]:
            print('  词=%s | 音标=%s | 词性=%s | 词频=%s' % (r[0], r[1], r[2], r[3]))
            print('    释义=%s' % r[4])
            print('    例句=%s' % r[5])
            print('    翻译=%s' % r[6])
            c += 1
            if c >= 3:
                break
    print()
    print('样例（B，前 5 条）:')
    for r in rows_b[:5]:
        print('  %s | %s' % (r[0], r[1][:60]))


if __name__ == '__main__':
    main()
