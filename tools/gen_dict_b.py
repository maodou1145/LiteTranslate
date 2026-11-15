#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_dict_b.py —— 用 ECDICT 生成「词库 B」：5 万常用词 + 2 万常用短语 + 中文反查。

数据源：H:/下载/ECDICT-master.zip 里的 ecdict.csv（63MB，77 万条）
输出：
  entry/src/main/resources/rawfile/dictv5/en_b/   V5 索引树（与 en 同格式）
  entry/src/main/resources/rawfile/cnidx/         中文反查桶（A + B 合并重写）
  entry/src/main/resources/rawfile/dictv5/cn/     中文反查 V5 树
      ⚠️ 2026-11-15 起**默认不生成**：工程已移除中文词库（从长计议）。
         需要重建时显式加 --cn；否则重跑本脚本不会把删掉的 3MB 带回来。

★ 收录策略（都是被真机问题逼出来的）
  1. **5 万单词**：有中文释义、词形合法，按 frq/bnc 词频排序取前 5 万，去掉 A 库已覆盖的键
  2. **2 万短语**：ECDICT 里 35.7 万条短语**全部没有词频**（frq/bnc 都是 0），
     按词频排序永远进不了前 5 万 ⇒ 单独按首字母均匀取样，短短语优先（2 词 < 3 词 < 4 词）
  3. **中文反查**：A 库每词 5 个中文片段、B 库每词 2 个，合并重写 cnidx
     （不合并的话，B 库里那 5 万个词的中文释义完全查不到）

值格式与 A 库一致，页面无需改解析：
  A|word|part|phonetic|mean|ex|tran        （ex/tran 为空，ECDICT 没有例句）

用法： python tools/gen_dict_b.py [--max 50000] [--phrases 20000] [--zip <path>]
      （应在 gen_dict_v5.py --no-cnidx 之后跑，它会覆盖 cnidx）
"""

import argparse
import csv
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_dict_v5 import (Node, build, emit, clean, normalize_key, key_clean,
                         MAX_KEY_LEN, load_a, parse_flat, cn_fragments,
                         CN_BUCKETS, MAX_CN_PER_WORD, CN_MEAN_LIMIT)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
OUT = os.path.join(RAW, 'dictv5', 'en_b')
OUT_CN = os.path.join(RAW, 'dictv5', 'cn')
DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'
PHRASE_MAX = 20000
SAFE36 = '0123456789abcdefghijklmnopqrstuvwxyz'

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


def make_val(w, row):
    """ECDICT 行 -> A 库同款值。⚠️ 换行是字面两个字符 `\\n`，不是真换行。"""
    mean = (row.get('translation') or '')
    mean = mean.replace('\\n', '；').replace('\r', ' ').replace('\n', '；').strip()
    if len(mean) > 160:
        mean = mean[:160] + '…'
    ph = (row.get('phonetic') or '').strip()
    if ph:
        ph = '[' + ph + ']'
    return '|'.join(['A', clean(w), clean(pos_short(row.get('pos'))),
                     clean(ph), clean(mean), '', ''])


def read_rows(zip_path, member):
    z = zipfile.ZipFile(zip_path)
    with z.open(member) as f:
        text = io.TextIOWrapper(f, encoding='utf-8', errors='replace', newline='')
        for row in csv.DictReader(text):
            yield row


def rank(row):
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
    p = os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin')
    parts = io.open(p, 'rb').read().decode('utf-8', 'replace').split('|')
    keys = set()
    i, n = 0, len(parts)
    while i < n:
        if not parts[i]:
            i += 1
            continue
        w = parts[i]
        i += 9 if parts[i + 1:i + 2] == ['__WEICI_A_V2__'] else 5
        keys.add(normalize_key(key_clean(w)))
    return keys


def build_cn_tree(b_pairs):
    """中文反查也用 V5 索引树（与英文同构，复用同一个读取器）。

    ★ 键 = <桶字符><中文片段>：桶字符 = chr(48 + 首字码点 % 40)
      为什么加桶字符：中文首字有两千多个，直接当首层会让 key0.dat 涨到 18KB，
      超过 readText 单次 4096 上限、分块还会切在汉字中间。
      用 40 个 ASCII 桶字符打头，key0 只剩 40 条（<1KB），一次读完。
    ★ 值 = 英文词列表（'|' 分隔，最多 8 个）；页面点候选时再用英文树查完整词条。
    ★ 只支持「从头匹配」（V5 前缀语义）：输「苹果」✓、「苹」✓（前缀）、「果」✗。
      中文查词基本都从词首开始，够用；换来的是和英文完全一致的可靠性。
    """
    m = {}
    def add(word, mean, limit):
        for frag in cn_fragments(mean)[:limit]:
            lst = m.setdefault(frag, [])
            if word not in lst and len(lst) < 8:
                lst.append(word)

    a_rows = load_a(os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin'))
    b_rows = parse_flat(os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_b.bin'), 2)
    for rec in a_rows:
        add(rec[0], rec[3], MAX_CN_PER_WORD)
    for rec in b_rows:
        add(rec[0], rec[1], 2)
    for k, val in b_pairs:
        p = val.split('|')
        if len(p) >= 5 and ' ' not in p[1]:
            add(p[1], p[4], 1)

    # ★ 每个中文片段的**所有前缀（≥2 字）都建键**：
    #   释义里是「大流行的」，用户输「大流行」必须能中 —— V5 只在节点有值时才算命中，
    #   不给前缀挂值就查不到。前缀键会互相合并（苹果 / 苹果树 共享「苹果」）。
    table = {}
    for frag, words in m.items():
        if not frag:
            continue
        # ⚠️ 桶字符必须只用 0-9a-z：读取器 lookup() 会 toLowerCase()，
        #    用大写字母当桶字符会被打小写 → 键永远对不上（实测「大流行」查不到就是这个）。
        head = SAFE36[ord(frag[0]) % 36]
        for n in range(2, len(frag) + 1):
            k = head + frag[:n]
            lst = table.setdefault(k, [])
            for w in words:
                if w not in lst and len(lst) < 8:
                    lst.append(w)
    pairs = [(k, '|'.join(v)) for k, v in table.items()]
    st, mb, mv = emit(build(pairs), OUT_CN)
    k0 = os.path.getsize(os.path.join(OUT_CN, 'key0.dat'))
    tot = sum(x[2] + x[3] for x in st)
    print('V5 cn：%d 层 / %d 个中文键 / %.1f MB   key0=%d B（最大块 %d / 最大取值 %d）'
          % (len(st), len(pairs), tot / 1048576.0, k0, mb, mv))
    assert k0 < 4096 and mb <= 4096 and mv <= 4096, 'cn 树超限'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--max', type=int, default=50000)
    ap.add_argument('--phrases', type=int, default=PHRASE_MAX)
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    ap.add_argument('--cn', action='store_true',
                    help='同时重建中文反查树 dictv5/cn（工程当前已移除该词库，默认不生成）')
    args = ap.parse_args()

    if not os.path.isfile(args.zip):
        print('找不到 %s' % args.zip)
        return 2

    a_keys = load_a_keys()
    print('A 库键数：%d' % len(a_keys))

    rows = []
    total = 0
    # ⚠️ word_rank 必须收录**所有单词**（含只有英文释义的）：ECDICT 里 fact/well/way/tree
    #    这些常用词很多没有中文 translation，若只统计 rows 会让它们变成"生僻词"，
    #    进而把 in fact / as well / by the way 这些常用短语全过滤掉。
    word_rank = {}
    for row in read_rows(args.zip, 'ECDICT-master/ecdict.csv'):
        total += 1
        w = (row.get('word') or '').strip()
        if not w or not word_ok(w):
            continue
        rk = rank(row)
        if ' ' not in w:
            # 同一个词可能有多条（缩写/变体），取**最小排名**：只记第一次会把
            # `in` / `fact` 这种记成"没有词频"，导致 in fact 这类短语被误过滤。
            cur = word_rank.get(w.lower())
            if cur is None or rk < cur:
                word_rank[w.lower()] = rk
        if not (row.get('translation') or '').strip():
            continue
        rows.append((rk, w, row))
    rows.sort(key=lambda x: (x[0], x[1].lower()))
    print('CSV 共 %d 行，可用 %d 条，词频表 %d 词' % (total, len(rows), len(word_rank)))

    pairs = {}
    added = skipped_a = 0
    for r, w, row in rows:
        if added >= args.max:
            break
        if ' ' in w:
            continue                      # 短语走下面的均匀采样
        k = normalize_key(key_clean(w))
        if not k:
            continue
        if k in a_keys:
            skipped_a += 1
            continue
        if k in pairs:
            continue
        pairs[k] = make_val(w, row)
        added += 1
    print('单词收录 %d 条（跳过 A 已覆盖 %d 条）' % (len(pairs), skipped_a))

    # ---- 短语采样 ----
    #   ECDICT 35.7 万条短语**全都没有词频**（frq/bnc 都是 0），按字母配额采出来命中率很低。
    #   改用「组成词的平均词频」当常用度代理：as(50)+a(1)+result(500) ⇒ 均 184，排在
    #   abandon ship 这种前面。实测能显著提高 as a result / in fact / by the way 的命中。
    BIG = 10 ** 9

    def phrase_score(w):
        parts = w.lower().split()
        if not parts:
            return BIG
        s = 0
        for x in parts:
            s += word_rank.get(x, BIG)
        return s / float(len(parts))

    cand = []
    if args.phrases > 0:
        for r, w, row in rows:
            if ' ' not in w or len(w) > 24:
                continue
            k = normalize_key(key_clean(w))
            if not k or k in pairs or k in a_keys:
                continue
            # 只收「每个组成词都是高频词（rank ≤ 3000）」的短语。
            # ⚠️ ECDICT 里 in/fact/way/tree 这些功能词的 frq/bnc 大量为 0（没词频数据），
            #    所以这条路筛出来的覆盖率仍然有限 —— 短语主要还是靠 A 库（高考词库）。
            ws = w.lower().split()
            if all(word_rank.get(x, BIG) <= 3000 for x in ws):
                cand.append((phrase_score(w), w.count(' '), len(w), w.lower(), w, row))
    if cand:
        cand.sort(key=lambda x: (x[0], x[1], x[2], x[3]))
        before = len(pairs)
        limit = args.phrases if args.phrases > 0 else len(cand)
        for score, _, _, _, w, row in cand[:limit]:
            k = normalize_key(key_clean(w))
            if k in pairs:
                continue
            pairs[k] = make_val(w, row)
        print('短语收录 %d 条（候选 %d 条，全部组成词 rank<=3000）'
              % (len(pairs) - before, len(cand)))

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

    if args.cn:
        build_cn_tree(list(pairs.items()))
    else:
        print('跳过中文反查树 dictv5/cn（需要时加 --cn）')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
