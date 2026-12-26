#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_word_forms.py —— 英文单词「联想」词形变化库（2026-12-26）

数据源：ECDICT-master/ecdict.csv 的 exchange 字段
  exchange 形如 `p:was/3:is/d:been/i:being`，key 含义：
    s 复数 / 3 三单 / p 过去式 / d 过去分词 / i 现在分词(ing) / r 比较级 / t 最高级
产出：entry/src/main/resources/rawfile/word_forms/b0.txt .. b255.txt
  每行 `原形|s=复数|3=三单|p=过去式|d=过去分词|i=现在分词|r=比较级|t=最高级`（缺的项省略）
  按原形归一化键（小写去 - ' 空格）做 256 桶，哈希与 dictv5.js lemmaBucketOf 一致：
    h = (h * 31 + ord(ch)) & 0xFF
  每桶严格 < 4096B（真机 readText 一次整桶读完）。

用法： python tools/gen_word_forms.py [--zip H:/下载/ECDICT-master.zip]
"""

import argparse
import collections
import csv
import io
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
OUT_DIR = os.path.join(RAW, 'word_forms')
DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'

ALLOWED = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ '-./")
FORM_KEYS = ['s', '3', 'p', 'd', 'i', 'r', 't']
LABEL = {'s': '复数', '3': '三单', 'p': '过去式', 'd': '过去分词', 'i': '现在分词', 'r': '比较级', 't': '最高级'}


def word_ok(w):
    if not w or len(w) > 40:
        return False
    letters = 0
    for c in w:
        if c not in ALLOWED:
            return False
        if ('a' <= c <= 'z') or ('A' <= c <= 'Z'):
            letters += 1
    return letters >= 1


def normalize_key(s):
    out = []
    for c in str(s or '').lower():
        if c not in ('-', "'", '\u2019', ' ', '\u3000'):
            out.append(c)
    return ''.join(out)


BUCKET_N = 1024


def bucket_of(nk):
    h = 0
    for ch in nk:
        h = (h * 31 + ord(ch)) & (BUCKET_N - 1)
    return h


def num(v):
    try:
        n = int(float(v or 0))
        return n if n > 0 else 0
    except Exception:
        return 0


def parse_exchange(ex):
    """返回 {s: [forms], 3: [...], ...}，值去重保序。"""
    out = {}
    for part in str(ex or '').split('/'):
        if ':' not in part:
            continue
        k, v = part.split(':', 1)
        k = k.strip()
        if k not in FORM_KEYS:
            continue
        forms = []
        for f in v.split(','):
            f = f.strip().lower()
            if not f or len(f) > 40:
                continue
            if not word_ok(f):
                continue
            if f not in forms:
                forms.append(f)
        if forms:
            out.setdefault(k, []).extend([f for f in forms if f not in out.get(k, [])])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    args = ap.parse_args()

    # nk -> (rank, word, exchange)
    rows = {}
    with zipfile.ZipFile(args.zip) as z:
        fobj = z.open('ECDICT-master/ecdict.csv')
        reader = csv.DictReader(io.TextIOWrapper(fobj, encoding='utf-8', errors='replace', newline=''))
        for row in reader:
            w = (row.get('word') or '').strip()
            ex = (row.get('exchange') or '').strip()
            if not ex or not word_ok(w) or ' ' in w:
                continue
            nk = normalize_key(w)
            if not nk or len(nk) > 40:
                continue
            rk = min(num(row.get('frq')) or 10 ** 9, num(row.get('bnc')) or 10 ** 9)
            tag = row.get('tag') or ''
            if rk > 60000 and not tag and len(w) > 12:
                continue
            forms = parse_exchange(ex)
            if not forms:
                continue
            prev = rows.get(nk)
            score = rk - (20000 if tag else 0)
            if prev is None or score < prev[0]:
                rows[nk] = (score, w.lower(), forms)

    # 组织每行：原形|s=..|3=..|p=..|d=..|i=..|r=..|t=..
    buckets = collections.defaultdict(list)
    for nk in sorted(rows.keys()):
        _, w, forms = rows[nk]
        segs = [w]
        for k in FORM_KEYS:
            fl = forms.get(k)
            if fl:
                segs.append(k + '=' + ','.join(fl[:3]))
        line = '|'.join(segs)
        if len(line.encode('utf-8')) > 200:
            continue
        buckets[bucket_of(nk)].append((nk, line))

    if not os.path.isdir(OUT_DIR):
        os.makedirs(OUT_DIR)
    max_bucket = 0
    overflow = 0
    total_lines = 0
    for b in range(BUCKET_N):
        lines = buckets.get(b, [])
        # 桶内按 nk 排序，稳定输出
        lines.sort()
        buf = []
        size = 0
        for nk, line in lines:
            lb = len((line + '\n').encode('utf-8'))
            if size + lb > 4090:
                overflow += 1
                continue
            buf.append(line)
            size += lb
        total_lines += len(buf)
        if size > max_bucket:
            max_bucket = size
        with io.open(os.path.join(OUT_DIR, 'b%d.txt' % b), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write('\n'.join(buf))
            if buf:
                fh.write('\n')
    print('word_forms 写入 %d 条（桶 %d 个，最大桶 %d B，超 4090B 跳过 %d 条）' % (total_lines, BUCKET_N, max_bucket, overflow))


if __name__ == '__main__':
    main()
