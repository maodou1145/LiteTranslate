#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_exam_vocab.py —— 考纲词库扩充总生成器（2026-12-26）

覆盖考纲标签（8 类）：
  zk(初中/中考) gk(高中/高考) cet4(四级) cet6(六级) ky(考研) ielts(雅思) toefl(托福) gre(GRE)

产出（全部写进 entry/src/main/resources/rawfile/）：
  1. dictv5/en_b/  【只加不减 + 补全词性音标】
     - 现有 en_b 全部旧键 100% 保留，一个不少；
     - 旧键里 part（词性）为空的，从 ECDICT translation 行首提取词性补上（新版 ECDICT 的 pos 列整列为空）；
     - 旧键里 phonetic（音标）为空的，从 ECDICT phonetic 列补上；已有释义 mean 一律原样不动；
     - 8 类考纲单词（含少量带连字符词）全量保底收录进 en/en_b 联合集合。
  2. lemma/b0.txt .. b255.txt  【词形还原哈希桶】
     - 收集「考纲词 ∪ 词频前 5 万原形词」的 exchange 变形（复数 s/过去式 p/过去分词 d/现在分词 i/三单 3/比较级 r/最高级 t）；
     - 剔除在 en 或扩充后 en_b 里本来就能精确查到的变形键；
     - 每行 `变形=原形`，按简单哈希分 256 桶，每桶严格 < 4096 B（真机一次 readText 整桶读完）。
  3. exam_lists/<tag>.txt + <tag>.idx  【8 类考纲词表浏览数据】
     - <tag>.txt：该考纲单单词（按词频升序，无词频的按字母序排后）每行一个词 `word\\n`；
     - <tag>.idx：每 PAGE_SIZE(30) 个词一页，每行 `字节起点,区间字节长度`，翻页时一次 readText 精确读本页。
     - 同时写出 tools/exam_lists_meta.json 记录每类词数（供核对页面静态配置）。

用法： python tools/gen_exam_vocab.py [--zip H:/下载/ECDICT-master.zip]
"""

import argparse
import collections
import csv
import io
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from gen_dict_v5 import build, emit, clean, normalize_key, key_clean, MAX_KEY_LEN, load_a

RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
EN_DIR = os.path.join(RAW, 'dictv5', 'en')
ENB_DIR = os.path.join(RAW, 'dictv5', 'en_b')
LEMMA_DIR = os.path.join(RAW, 'lemma')
EXAM_LIST_DIR = os.path.join(RAW, 'exam_lists')

DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'
EXAMPLES_MAP = os.path.join(ROOT, 'tools', 'examples_map.json')
EXAM_TAGS = ['zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts', 'toefl', 'gre']
EXAM_TAG_SET = set(EXAM_TAGS)
LEMMA_BUCKETS = 256
PAGE_SIZE = 30

SEP_ENTRY = '\x1e'
SEP_OFFLEN = '\x1f'
ALLOWED = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ '-./")
KNOWN_POS = set(['n', 'v', 'adj', 'adv', 'prep', 'pron', 'conj', 'num', 'int', 'abbr', 'art', 'aux', 'pref', 'suf'])
POS_MAP = {'vt': 'v', 'vi': 'v', 'a': 'adj', 'ad': 'adv'}
POS_RE = re.compile(r'^([A-Za-z]{1,8})\.\s*')


def num(v):
    try:
        n = int(float(v or 0))
        return n if n > 0 else 0
    except Exception:
        return 0


def rank_of(frq, bnc):
    f, b = num(frq), num(bnc)
    if f and b:
        return min(f, b)
    return f or b or 10 ** 9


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


def extract_pos(tr):
    """新版 ECDICT pos 列全空，词性在 translation 各行开头（如 'n. 苹果\\nv. 结果'）。"""
    out = []
    lines = str(tr or '').replace('\\n', '\n').split('\n')
    for line in lines:
        s = line.strip()
        while s.startswith('['):
            j = s.find(']')
            if j == -1:
                break
            s = s[j + 1:].strip()
        m = POS_RE.match(s)
        if m:
            p = m.group(1).lower()
            p = POS_MAP.get(p, p)
            if p in KNOWN_POS and p not in out:
                out.append(p)
    return '/'.join(p + '.' for p in out[:3])


def make_mean(tr):
    s = str(tr or '').replace('\\n', '；').replace('\r', ' ').replace('\n', '；').strip()
    while '；；' in s:
        s = s.replace('；；', '；')
    s = clean(s)
    if len(s) > 160:
        s = s[:160] + '…'
    return s


def clean_ex(s):
    s = str(s or '').replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
    while '  ' in s:
        s = s.replace('  ', ' ')
    return clean(s)


def make_val(word, row, example=None):
    ph = (row.get('phonetic') or '').strip()
    ph_s = ('[' + clean(ph) + ']') if ph else ''
    ex = clean_ex(example.get('en', '')) if example else ''
    tr = clean_ex(example.get('zh', '')) if example else ''
    return '|'.join(['A', clean(word), extract_pos(row.get('translation')), ph_s,
                     make_mean(row.get('translation')), ex, tr])


def from94(s):
    r = 0
    for c in s:
        r = r * 94 + (ord(c) - 33)
    return r


def read_existing_tree_kv(base):
    files = {}
    for f in os.listdir(base):
        if f.endswith('.dat'):
            with open(os.path.join(base, f), 'rb') as fh:
                files[f] = fh.read()
    out = {}

    def rec(d, off, ln, pref):
        kb = files.get('key%d.dat' % d)
        if kb is None:
            return
        for e in kb[off:off + ln].decode('utf-8', 'replace').split(SEP_ENTRY):
            if not e:
                continue
            ch = e[0]
            parts = e[1:].split(SEP_OFFLEN)
            if len(parts) < 2:
                continue
            o, l = from94(parts[0]), from94(parts[1])
            if ch == '_':
                vb = files.get('value%d.dat' % d)
                if vb is not None:
                    out[pref] = vb[o:o + l].decode('utf-8', 'replace')
            elif l > 0:
                rec(d + 1, o, l, pref + ch)

    rec(0, 0, len(files['key0.dat']), '')
    return out


def row_better_score(row):
    """同一归一化键多条记录时，挑质量最高的一条（有音标优先、词频小优先、非纯[网络]优先）。"""
    rk = rank_of(row.get('frq'), row.get('bnc'))
    if rk >= 10 ** 8:
        rk = 100000
    ph_bonus = -50000 if (row.get('phonetic') or '').strip() else 0
    tr = str(row.get('translation') or '')
    net_pen = 20000 if tr.strip().startswith('[网络]') else 0
    return rk + ph_bonus + net_pen


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    args = ap.parse_args()
    if not os.path.isfile(args.zip):
        print('找不到 ECDICT zip: %s' % args.zip)
        return 2

    a_keys = set()
    for r in load_a(os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin')):
        nk = normalize_key(key_clean(r[0]))
        if nk and len(nk) <= MAX_KEY_LEN:
            a_keys.add(nk)
    print('A 库键数：%d' % len(a_keys))

    # 1. 读现有 en_b 全量键值（只加不减的基准）
    old_enb = read_existing_tree_kv(ENB_DIR)
    print('现有 en_b 键数：%d' % len(old_enb))

    examples_map = {}
    if os.path.isfile(EXAMPLES_MAP):
        with io.open(EXAMPLES_MAP, encoding='utf-8') as fh:
            examples_map = json.load(fh)
        print('例句映射：%d 词（来自 examples_map.json）' % len(examples_map))

    best_row = {}              # nk -> (score, row) 全 ECDICT 最优行（给旧 en_b 补词性/音标）
    exam_rows = {}             # nk -> (score, display_word, row) 8 类考纲词条目
    bases = {}                 # bnk -> (score, base_w, exchange) 词形还原候选原形词
    exam_tag_words = {t: {} for t in EXAM_TAGS}   # tag -> {nk: (score, w, rk, row)} 词表单单词

    total = 0
    with zipfile.ZipFile(args.zip) as z:
        fobj = z.open('ECDICT-master/ecdict.csv')
        reader = csv.DictReader(io.TextIOWrapper(fobj, encoding='utf-8', errors='replace', newline=''))
        for row in reader:
            total += 1
            w = (row.get('word') or '').strip()
            if not w or not word_ok(w):
                continue
            tr = (row.get('translation') or '').strip()
            wk = key_clean(w)
            nk = normalize_key(wk)
            if not nk or len(nk) > MAX_KEY_LEN:
                continue
            rk = rank_of(row.get('frq'), row.get('bnc'))
            if tr:
                sc = row_better_score(row)
                old = best_row.get(nk)
                if old is None or sc < old[0]:
                    best_row[nk] = (sc, row)

            tags = set((row.get('tag') or '').split()) & EXAM_TAG_SET
            has_tag = bool(tags)
            if has_tag and tr:
                sc = row_better_score(row)
                old_e = exam_rows.get(nk)
                if old_e is None or sc < old_e[0]:
                    exam_rows[nk] = (sc, w, row)
                # 词表只收单单词
                if ' ' not in w:
                    for t in tags:
                        prev = exam_tag_words[t].get(nk)
                        if prev is None or rk < prev[2] or (rk == prev[2] and w < prev[1]):
                            exam_tag_words[t][nk] = (sc, w.lower(), rk, row)

            # lemma 原形候选：考纲词 或 词频 rank<=50000 的纯单词
            if ' ' not in w and (has_tag or rk <= 50000) and len(w) <= MAX_KEY_LEN:
                sc_b = max(0, (rk if rk < 10 ** 8 else 100000) - (20000 if has_tag else 0))
                prev_b = bases.get(nk)
                ex = row.get('exchange') or ''
                if prev_b is None or sc_b < prev_b[0]:
                    bases[nk] = (sc_b, w.lower(), ex)

    print('ECDICT 行数 %d，最优行索引 %d，考纲条目(含短语) %d，词形还原候选原形 %d'
          % (total, len(best_row), len(exam_rows), len(bases)))

    # 2. 构造新 en_b：保留全部旧键并补 part / phonetic
    new_enb = {}
    fill_part = 0
    fill_ph = 0
    for nk, raw in old_enb.items():
        parts = raw.split('|')
        if len(parts) >= 7 and parts[0] == 'A' and (not parts[2] or not parts[3]):
            brow = best_row.get(nk)
            if brow:
                row = brow[1]
                if not parts[2]:
                    p = extract_pos(row.get('translation'))
                    if p:
                        parts[2] = p
                        fill_part += 1
                if not parts[3]:
                    ph = (row.get('phonetic') or '').strip()
                    if ph:
                        parts[3] = '[' + clean(ph) + ']'
                        fill_ph += 1
                new_enb[nk] = '|'.join(parts[:7] + parts[7:]) if False else '|'.join(parts)
            else:
                new_enb[nk] = raw
        else:
            new_enb[nk] = raw
    print('旧 en_b 补词性 %d 条、补音标 %d 条' % (fill_part, fill_ph))

    add_exam = 0
    patch_exam = 0
    for nk, (sc, disp_w, row) in exam_rows.items():
        if nk in a_keys:
            continue  # A 库主词库已有完整词条，主库优先，不必在 en_b 重复占体积
        if nk in new_enb:
            # 若仍缺词性/音标，再用考纲行补一次
            parts = new_enb[nk].split('|')
            if len(parts) >= 5 and parts[0] == 'A' and (not parts[2] or not parts[3]):
                if not parts[2]:
                    parts[2] = extract_pos(row.get('translation'))
                if not parts[3]:
                    ph = (row.get('phonetic') or '').strip()
                    if ph:
                        parts[3] = '[' + clean(ph) + ']'
                new_enb[nk] = '|'.join(parts)
                patch_exam += 1
        else:
            new_enb[nk] = make_val(disp_w, row, examples_map.get(nk))
            add_exam += 1
    print('考纲新加入 en_b：%d 条，补充音标/词性：%d 条' % (add_exam, patch_exam))

    # 给 en_b 里 ex 为空的词补 1 条例句（ex -> p[5]，tran -> p[6]）
    fill_ex = 0
    max_val_len = 0
    for nk, raw in list(new_enb.items()):
        parts = raw.split('|')
        if len(parts) < 7:
            continue
        if (parts[5] or '').strip() or (parts[4] or '').strip() == '':
            continue
        exobj = examples_map.get(nk)
        if not exobj:
            continue
        en = clean_ex(exobj.get('en', ''))
        zh = clean_ex(exobj.get('zh', ''))
        if not en or not zh:
            continue
        parts[5] = en
        parts[6] = zh
        new_enb[nk] = '|'.join(parts)
        fill_ex += 1
        vl = len(new_enb[nk].encode('utf-8'))
        if vl > max_val_len:
            max_val_len = vl
    print('en_b 补例句：%d 条（补后最大取值约 %d B，上限 4096）' % (fill_ex, max_val_len))

    # 校验：旧键零丢失 + 8 类考纲单单词 100% 覆盖（en ∪ en_b）
    lost = [k for k in old_enb if k not in new_enb]
    assert not lost, '旧 en_b 键丢失：%d 例 %s' % (len(lost), lost[:5])
    have_all = a_keys | set(new_enb.keys())
    missing_by_tag = {}
    for t in EXAM_TAGS:
        miss = [k for k in exam_tag_words[t] if k not in have_all]
        if miss:
            missing_by_tag[t] = miss[:10]
    assert not missing_by_tag, '存在未收录考纲单单词：%s' % missing_by_tag
    print('校验通过：旧 en_b 零丢失；8 类考纲单单词 100% 在 en/en_b 可查！')

    old_max_d = max(int(f[3:-4]) for f in os.listdir(ENB_DIR) if f.startswith('key') and f.endswith('.dat'))
    st, mb, mv = emit(build(sorted(new_enb.items())), ENB_DIR)
    new_max_d = len(st) - 1
    # 清掉比新树层数更深的残留旧层文件（只删明确多出的几个 .dat，不批量删目录）
    removed_old = []
    if new_max_d < old_max_d:
        for d in range(new_max_d + 1, old_max_d + 1):
            for prefix in ('key', 'value'):
                fp = os.path.join(ENB_DIR, '%s%d.dat' % (prefix, d))
                if os.path.isfile(fp):
                    os.remove(fp)
                    removed_old.append(os.path.basename(fp))
    k0 = os.path.getsize(os.path.join(ENB_DIR, 'key0.dat'))
    tot_k = sum(x[2] for x in st)
    tot_v = sum(x[3] for x in st)
    print('新 en_b：%d 键 / %d 层（旧 %d 层，清理残留层文件 %s）/ key %.2f MB + value %.2f MB = %.2f MB'
          % (len(new_enb), len(st), old_max_d + 1, removed_old, tot_k / 1048576.0, tot_v / 1048576.0, (tot_k + tot_v) / 1048576.0))
    print('  key0=%d B / 最大节点块 %d B / 最大取值 %d B' % (k0, mb, mv))
    assert k0 < 4096 and mb <= 4096 and mv <= 4096, 'en_b 块/值超出 4096 限制'

    # 3. lemma 词形还原哈希桶（只收最终仍不能精确查到的变形）
    all_direct = have_all
    lemma_map = {}   # inflected_nk -> (score, base_word_display)
    for bnk, (sc_b, bw, ex) in bases.items():
        for part in ex.split('/'):
            if ':' not in part:
                continue
            k, vals = part.split(':', 1)
            if k not in ('s', 'p', 'd', 'i', '3', 'r', 't'):
                continue
            for v in vals.split(','):
                v = v.strip().lower()
                if not v or v == bw or len(v) < 2 or len(v) > MAX_KEY_LEN:
                    continue
                if not v.isalpha():
                    continue
                ink = normalize_key(key_clean(v))
                if not ink or ink in all_direct:
                    continue
                prev = lemma_map.get(ink)
                if prev is None or sc_b < prev[0]:
                    lemma_map[ink] = (sc_b, bw)

    if not os.path.isdir(LEMMA_DIR):
        os.makedirs(LEMMA_DIR)
    buckets = [''] * LEMMA_BUCKETS
    sizes = [0] * LEMMA_BUCKETS
    # 排序写入保证生成稳定
    for ink in sorted(lemma_map.keys()):
        bw = lemma_map[ink][1]
        h = 0
        for ch in ink:
            h = (h * 31 + ord(ch)) & 0xFF
        line = ink + '=' + bw + '\n'
        ln = len(line.encode('utf-8'))
        buckets[h] += line
        sizes[h] += ln
    max_bucket = max(sizes)
    for i in range(LEMMA_BUCKETS):
        with io.open(os.path.join(LEMMA_DIR, 'b%d.txt' % i), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(buckets[i])
    print('lemma 哈希桶：%d 条变形映射 / %d 桶，总大小 %.0f KB，最大桶 %d B（上限 4096）'
          % (len(lemma_map), LEMMA_BUCKETS, sum(sizes) / 1024.0, max_bucket))
    assert max_bucket < 4000, 'lemma 桶超过安全上限：%d' % max_bucket

    # 4. 8 类考纲词表 .txt + .idx
    if not os.path.isdir(EXAM_LIST_DIR):
        os.makedirs(EXAM_LIST_DIR)
    meta = []
    for t in EXAM_TAGS:
        m = exam_tag_words[t]
        # 按词频升序（无词频 rank=1e9 的排最后）再按字母序
        items = sorted(m.values(), key=lambda x: (x[2], x[1]))
        words = [x[1] for x in items]
        # 拼接 txt 并记录每个词的字节区间 [s, e)
        offsets = []
        pos = 0
        for w in words:
            wb = w.encode('utf-8')
            offsets.append((pos, len(wb)))
            pos += len(wb) + 1  # + '\n'
        full_text = ''.join(w + '\n' for w in words)
        with io.open(os.path.join(EXAM_LIST_DIR, '%s.txt' % t), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(full_text)

        idx_lines = []
        total_n = len(words)
        for p in range(0, total_n, PAGE_SIZE):
            first = p
            last = min(p + PAGE_SIZE, total_n) - 1
            s0 = offsets[first][0]
            e_last = offsets[last][0] + offsets[last][1]
            idx_lines.append('%d,%d' % (s0, e_last - s0))
        idx_text = '\n'.join(idx_lines) + '\n'
        idx_bytes = idx_text.encode('utf-8')
        with open(os.path.join(EXAM_LIST_DIR, '%s.idx' % t), 'wb') as fh:
            fh.write(idx_bytes)
        assert len(idx_bytes) < 4096, '%s.idx 超 4096：%d' % (t, len(idx_bytes))

        # 自校验：按 idx 每页精确切 txt 字节，split('\n') 后必须与 words 区间完全一致
        raw_bytes = full_text.encode('utf-8')
        for pi, line in enumerate(idx_lines):
            s_str, l_str = line.split(',')
            s_v, l_v = int(s_str), int(l_str)
            chunk = raw_bytes[s_v:s_v + l_v].decode('utf-8')
            got = chunk.split('\n') if chunk else []
            exp = words[pi * PAGE_SIZE:pi * PAGE_SIZE + PAGE_SIZE]
            assert got == exp, '%s 第 %d 页切片不一致' % (t, pi)
        meta.append({'tag': t, 'count': total_n, 'pages': (total_n + PAGE_SIZE - 1) // PAGE_SIZE, 'idxBytes': len(idx_bytes)})
        print('  词表 %-5s：%d 词 / %d 页，txt %.1f KB，idx %d B（逐页切片自校验全过）'
              % (t, total_n, (total_n + PAGE_SIZE - 1) // PAGE_SIZE, len(raw_bytes) / 1024.0, len(idx_bytes)))

    with io.open(os.path.join(ROOT, 'tools', 'exam_lists_meta.json'), 'w', encoding='utf-8') as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)
    print('全部词库数据生成完成！')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
