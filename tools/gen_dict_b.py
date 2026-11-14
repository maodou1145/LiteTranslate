#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_dict_b.py —— 用 ECDICT 给「词库 B」生成 5 万词扩展索引树。

数据源：H:/下载/ECDICT-master.zip 里的 ecdict.csv（63MB，77 万条）
输出：  entry/src/main/resources/rawfile/dictv5/en_b/（V5 索引树，与 en 同格式）

★ 取词策略
  1. 必须有中文释义（translation 非空）
  2. 词形合法：只含英文/空格/连字符/撇号/点/斜杠，长度 1~32，至少一个字母
  3. 按词频排序：frq（越小越常用）→ bnc → 都没有的排最后按字母
  4. 取前 50000 条，再**去掉 A 库已有的键**（A 已覆盖的没必要在 B 里重复占体积）
     ⇒ A + B 并集 ≈ 5 万词

值格式与 A 库一致，页面无需改解析：
  A|word|part|phonetic|mean|ex|tran        （ex/tran 为空，ECDICT 没有例句）

用法： python tools/gen_dict_b.py [--max 50000] [--zip <path>]
"""

import argparse
import csv
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_dict_v5 import Node, build, emit, clean, normalize_key, key_clean, MAX_KEY_LEN

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
OUT = os.path.join(RAW, 'dictv5', 'en_b')
EN_A = os.path.join(RAW, 'dictv5', 'en')
DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'

ALLOWED = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ '-./")


def word_ok(w):
    if not w or len(w) > MAX_KEY_LEN:
        return False
    letters = 0
    for c in w:
        if c not in ALLOWED:
            return False
        if ('a' <= c <= 'z') or ('A' <= c <= 'Z'):
            letters += 1
    return letters >= 1


def pos_short(pos):
    """'n:68/v:32' -> 'n./v.'"""
    out = []
    for seg in str(pos or '').split('/'):
        p = seg.split(':')[0].strip()
        if p and len(p) <= 6:
            out.append(p + '.')
    return '/'.join(out[:3])


def read_rows(zip_path, member):
    z = zipfile.ZipFile(zip_path)
    with z.open(member) as f:
        text = io.TextIOWrapper(f, encoding='utf-8', errors='replace', newline='')
        reader = csv.DictReader(text)
        for row in reader:
            yield row


def rank(row):
    """词频排名：越小越常用；没有排名的给大数。"""
    def num(k):
        v = str(row.get(k) or '').strip()
        try:
            n = int(float(v))
        except Exception:
            return 0
        return n if n > 0 else 0
    frq, bnc = num('frq'), num('bnc')
    if frq > 0 and bnc > 0:
        return min(frq, bnc)
    if frq > 0:
        return frq
    if bnc > 0:
        return bnc
    return 10 ** 9


def load_a_keys():
    """A 库已覆盖的键（直接读生成源 dic_a.bin，按 5/V2-9 字段步进）。"""
    p = os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin')
    parts = io.open(p, 'rb').read().decode('utf-8', 'replace').split('|')
    keys = set()
    i = 0
    n = len(parts)
    while i < n:
        if not parts[i]:
            i += 1
            continue
        w = parts[i]
        if parts[i + 1:i + 2] == ['__WEICI_A_V2__']:
            i += 9
        else:
            i += 5
        keys.add(normalize_key(key_clean(w)))
    return keys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--max', type=int, default=50000)
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    args = ap.parse_args()

    if not os.path.isfile(args.zip):
        print('找不到 %s' % args.zip)
        return 2

    a_keys = load_a_keys()
    print('A 库键数：%d' % len(a_keys))

    rows = []
    total = 0
    for row in read_rows(args.zip, 'ECDICT-master/ecdict.csv'):
        total += 1
        w = (row.get('word') or '').strip()
        trans = (row.get('translation') or '').strip()
        if not trans or not word_ok(w):
            continue
        rows.append((rank(row), w, row))
    print('CSV 共 %d 行，可用 %d 条' % (total, len(rows)))

    rows.sort(key=lambda x: (x[0], x[1].lower()))

    pairs = {}
    added = 0
    skipped_a = 0
    for r, w, row in rows:
        if added >= args.max:
            break
        k = normalize_key(key_clean(w))
        if not k:
            continue
        if k in a_keys:
            skipped_a += 1
            continue
        if k in pairs:
            continue
        # ⚠️ ECDICT 的 csv 里换行是**字面两个字符 `\n`**（不是真换行），必须单独替换，
        #    否则详情页会直接显示一个反斜杠 n。
        mean = (row.get('translation') or '')
        mean = mean.replace('\\n', '；').replace('\r', ' ').replace('\n', '；').strip()
        if len(mean) > 160:
            mean = mean[:160] + '…'
        ph = (row.get('phonetic') or '').strip()
        if ph:
            ph = '[' + ph + ']'
        val = '|'.join(['A', clean(w), clean(pos_short(row.get('pos'))), clean(ph),
                        clean(mean), '', ''])
        pairs[k] = val
        added += 1

    print('B 库收录 %d 条（跳过 A 已覆盖 %d 条）' % (len(pairs), skipped_a))
    st, max_block, max_val = emit(build(list(pairs.items())), OUT)
    k0 = os.path.getsize(os.path.join(OUT, 'key0.dat'))
    tot_k = sum(x[2] for x in st)
    tot_v = sum(x[3] for x in st)
    print('V5 en_b：%d 层  key %.1f MB + value %.1f MB   key0=%d B'
          % (len(st), tot_k / 1048576.0, tot_v / 1048576.0, k0))
    print('  最大节点块 %d B / 最大取值 %d B' % (max_block, max_val))
    assert k0 < 4096, 'key0 超限'
    assert max_block <= 4096, '节点块超限'
    assert max_val <= 4096, '取值超限'
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
