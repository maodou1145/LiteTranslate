#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_dict_tiny.py —— tiny-v3.0.1 精简词库生成器。

策略（用户 2027-01-01 确认）：
  1. en_b：ECDICT 按 frq/bnc 排序前 20000 的单单词 + 8 类考纲词保底
     （zk/gk/cet4/cet6/ky/ielts/toefl/gre），排除 A 库已覆盖键；
     不收任何无词频短语（冷门长尾与短语全部删除）。
  2. cn：中文反查索引只基于「A 库 + 精简后的 en_b」重建，避免候选指向已删词条。
  3. lemma：只保留原形仍存在于 A 库 ∪ 精简 en_b 的映射行，按桶 <4096B 不变。

输出：
  entry/src/main/resources/rawfile/dictv5/en_b/
  entry/src/main/resources/rawfile/dictv5/cn/
  entry/src/main/resources/rawfile/lemma/b0..b255.txt

用法： python tools/gen_dict_tiny.py [--max 20000] [--zip H:/下载/ECDICT-master.zip]
"""
import argparse
import collections
import io
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_dict_v5 import build, emit, key_clean, normalize_key, load_a
from gen_dict_b import word_ok, rank, read_rows, load_a_keys
from gen_exam_vocab import make_val
from gen_dict_cn import (terms_of, candidate_sort_key, SAFE36, TAGS,
                         MAX_TERMS_A, MAX_TERMS_E, MAX_TERMS_EXAM, MAX_CAND)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
ENB = os.path.join(RAW, 'dictv5', 'en_b')
CN = os.path.join(RAW, 'dictv5', 'cn')
LEMMA = os.path.join(RAW, 'lemma')
A_BIN = os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin')
DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'


def emit_tree(pairs, outdir, label):
    st, mb, mv = emit(build(list(pairs.items())), outdir)
    k0 = os.path.getsize(os.path.join(outdir, 'key0.dat'))
    tk = sum(x[2] for x in st)
    tv = sum(x[3] for x in st)
    print('%s：%d 层  key %.2f MB + value %.2f MB = %.2f MB  key0=%dB  max_block=%dB  max_val=%dB'
          % (label, len(st), tk / 1048576.0, tv / 1048576.0,
             (tk + tv) / 1048576.0, k0, mb, mv))
    assert k0 < 4096, '%s key0 超限' % label
    assert mb <= 4096, '%s 节点块超限' % label
    assert mv <= 4096, '%s 取值超限' % label


def build_en_b(zip_path, max_rank, a_keys):
    pairs = {}
    sel = []
    rank_map = {}
    total = exam_n = frq_n = 0
    for row in read_rows(zip_path, 'ECDICT-master/ecdict.csv'):
        total += 1
        w = (row.get('word') or '').strip()
        if not w or not word_ok(w):
            continue
        rk = rank(row)
        nk = normalize_key(key_clean(w))
        if ' ' not in w and nk:
            cur = rank_map.get(nk)
            if cur is None or rk < cur:
                rank_map[nk] = rk
        if ' ' in w or nk in a_keys or nk in pairs:
            continue
        tr = (row.get('translation') or '').strip()
        if not tr:
            continue
        tags = set((row.get('tag') or '').split()) & TAGS
        is_exam = bool(tags)
        if not (is_exam or rk <= max_rank):
            continue
        pairs[nk] = make_val(w, row)
        sel.append((w, tr, rk, is_exam))
        if is_exam:
            exam_n += 1
        if rk <= max_rank:
            frq_n += 1
    print('ECDICT 总行 %d，en_b 收录 %d（高频<=%d 占 %d，考纲标签占 %d，排除 A 库 %d）'
          % (total, len(pairs), max_rank, frq_n, exam_n, len(a_keys)))
    emit_tree(pairs, ENB, 'V5 en_b')
    return pairs, sel, rank_map


def build_cn(sel, rank_map):
    a = load_a(A_BIN)
    cand_map = collections.defaultdict(list)

    def add_word(word, text, is_phrase, src, rk, limit):
        for (t, pos) in terms_of(text, limit):
            cand_map[t].append((word, pos, 1 if is_phrase else 0, rk, src))

    for r in a:
        nk = normalize_key(key_clean(r[0]))
        is_phr = ' ' in r[0]
        if is_phr:
            ws = r[0].lower().split()
            vals = [rank_map.get(normalize_key(key_clean(x)), 0) for x in ws]
            vals = [v for v in vals if v > 0]
            rk = (int(sum(vals) / len(vals)) * 4 + 2000) if vals else 500000
        else:
            rk = rank_map.get(nk, 500000)
        add_word(r[0], r[3], is_phr, 'A', rk, MAX_TERMS_A)

    seen = set()
    for (w, tr, rk, is_exam) in sel:
        nk = normalize_key(key_clean(w))
        if nk in seen:
            continue
        seen.add(nk)
        add_word(w, tr, False, 'E', rk, MAX_TERMS_EXAM if is_exam else MAX_TERMS_E)

    term_cands = {}
    for t, lst in cand_map.items():
        best = {}
        for c in lst:
            k = candidate_sort_key(c, c[1])
            old = best.get(c[0])
            if old is None or k < old[0]:
                best[c[0]] = (k, c)
        term_cands[t] = [v[1] for v in sorted(best.values(), key=lambda x: x[0])]

    prefix_map = collections.defaultdict(list)
    for term, cands in term_cands.items():
        head = SAFE36[ord(term[0]) % 36]
        for n in range(1, len(term) + 1):
            k = head + term[:n]
            exact = (n == len(term))
            for c in cands:
                prefix_map[k].append((exact, c))

    values = {}
    for k, lst in prefix_map.items():
        best = {}
        for ex, c in lst:
            sk = candidate_sort_key(c, c[1], ex)
            old = best.get(c[0])
            if old is None or sk < old[0]:
                best[c[0]] = (sk, c)
        cs = [v[1] for v in sorted(best.values(), key=lambda x: x[0])][:MAX_CAND]
        values[k] = '|'.join(c[0] for c in cs)

    emit_tree(values, CN, 'V5 cn')
    return values


def trim_lemma(valid_roots):
    if not os.path.isdir(LEMMA):
        return
    kept = dropped = 0
    max_size = 0
    for fn in sorted(os.listdir(LEMMA)):
        if not (fn.startswith('b') and fn.endswith('.txt')):
            continue
        p = os.path.join(LEMMA, fn)
        with io.open(p, 'r', encoding='utf-8') as f:
            lines = f.read().split('\n')
        out = []
        for ln in lines:
            ln = ln.rstrip('\r')
            if not ln:
                continue
            eq = ln.find('=')
            if eq <= 0:
                continue
            root = normalize_key(key_clean(ln[eq + 1:]))
            if root in valid_roots:
                out.append(ln)
                kept += 1
            else:
                dropped += 1
        data = '\n'.join(out) + ('\n' if out else '')
        assert len(data.encode('utf-8')) < 4096, '%s 桶超限' % fn
        max_size = max(max_size, len(data.encode('utf-8')))
        with io.open(p, 'w', encoding='utf-8', newline='') as f:
            f.write(data)
    print('lemma 裁剪：保留 %d 条 / 删除 %d 条，最大桶 %dB' % (kept, dropped, max_size))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--max', type=int, default=20000)
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    args = ap.parse_args()
    if not os.path.isfile(args.zip):
        print('找不到 %s' % args.zip)
        return 2
    a_keys = load_a_keys()
    pairs, sel, rank_map = build_en_b(args.zip, args.max, a_keys)
    build_cn(sel, rank_map)
    valid_roots = set(a_keys) | set(pairs.keys())
    trim_lemma(valid_roots)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
