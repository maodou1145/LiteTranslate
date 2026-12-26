#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_dict_cn.py —— 重做中文反查库（V5 索引树，输出 rawfile/dictv5/cn/）。

数据源：
  1. 高考 A 库 tools/dictsrc_gaokao/dic_a.bin（11070 条，含短语）
  2. ECDICT（77 万行）里的**常用词**：带考试标签(zk/gk/cet4/cet6/ky/toefl/ielts/gre)
     或 oxford=1 / collins>=1 的单词（约 1.8 万条；与 A 库按归一化词去重）
  3. ECDICT 里的**精选常用短语**（约 5.7 千条）：组成词都在 rank<=3000，
     且带音标或 collins/oxford 星级（apple tree / high school / according to 等）

相对旧版 cn 树（2026-11-15 已删，备份 .workbuddy/backup/20261115/dictv5_cn）的改进：
  - 中文切词：去掉音标 [..] / 圆括号 (...)(...) / 尖括号 <..> / 方括号【..】后
    按 `；;，,、/|\n` 切，去词性前缀（vt. / n. / a. ...），只保留纯中文词；
    末尾「的/地/得」规范（≥3 字去尾：极好的→极好；2 字「好的」同时保留「好的」「好」）；
    使动短语规范（使固定→固定，保留 使用/使命/使馆/使者 等真词）
  - 候选排序：exact 完整词条优先，再按综合分 `词频 rank + 释义位置*150`（核心义靠前、
    不埋没高频词），短语靠后；旧版按插入顺序，苹果 会混进 pomme/cider 等
  - 每词最多 A 5 / ECDICT 4 / 短语 1(可调) 条中文词条；每词条最多 8 个英文候选
  - 索引键 = SAFE36[首字码点%36] + 中文前缀（n=1..len，支持单字/前缀搜索）
  - 前缀节点值 = 该前缀下所有候选去重后按排序取前 max_cand 个（`|` 分隔英文词）
  - 全前缀树约 2.18MB / 72004 前缀键（旧 3.0MB），最大节点块 3206B < 4096（真机 readText 限制）

用法： python tools/gen_dict_cn.py [--zip ECDICT.zip] [--out dir] [--max-cand 8]
                                   [--phrases -1|0|N] [--phrase-terms 1]
"""
import argparse
import collections
import csv
import io
import os
import re
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_dict_v5 import load_a, key_clean, normalize_key, build, emit, MAX_KEY_LEN

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
OUT_DEFAULT = os.path.join(RAW, 'dictv5', 'cn')
SRC_DIR = os.path.join(ROOT, 'tools', 'dictsrc_gaokao')
DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'

SAFE36 = '0123456789abcdefghijklmnopqrstuvwxyz'
TAGS = {'zk', 'gk', 'cet4', 'cet6', 'ky', 'toefl', 'ielts', 'gre'}
ALLOWED = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ '-./")
CJK = re.compile(u'^[\u4e00-\u9fff]+$')

# 单字停用词：本身不是词义（虚词/量词），避免污染反查
STOP = set('的地得了着和与或等使把被让叫给对向为于以及并而但却就才都也又还更很最不没无有是在中上下里外前后个条种名位本学')

MAX_TERMS_A = 6       # 每个 A 库词最多提取 6 条中文词条（短语释义常有多义）
MAX_TERMS_E = 4       # 每个 ECDICT 词最多提取 4 条
MAX_TERMS_EXAM = 6    # 8 类考纲标签词最多提取 6 条（2026-12-26 考纲同步扩充）
MAX_TERM_LEN = 10     # 中文词条最长字数（旧 6：把「有导游陪同的观光」这类 7~10 字短语全丢了）
MAX_CAND = 8          # 每个前缀节点最多英文候选数
MAX_TERMS_P = 1       # 每个 ECDICT 短语最多提取 1 条中文词条
PHRASE_MAX_WORDS = 4  # 短语最多由几个词组成
PHRASE_WORD_RANK = 3000  # 组成词的最高词频 rank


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



def iter_ecdict(zip_path):
    z = zipfile.ZipFile(zip_path)
    return csv.DictReader(io.TextIOWrapper(z.open('ECDICT-master/ecdict.csv'),
                                           encoding='utf-8', errors='replace'))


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


def strip_marks(s):
    """去音标/各类括号里的注释（圆括号、方括号、尖括号、花括号）。"""
    s = (s or '').replace('\\n', '\n')
    for _ in range(4):
        prev = s
        s = re.sub(r'\[[^\[\]]*\]', ' ', s)
        s = re.sub(r'[\(（][^()（）]*[\)）]', ' ', s)
        s = re.sub(r'<[^<>]*>', ' ', s)
        s = re.sub(r'【[^【】]*】', ' ', s)
        if s == prev:
            break
    return s


def terms_of(text, limit=MAX_TERMS_A, maxlen=MAX_TERM_LEN):
    """从中文释义里提取规范中文词条（去词性/括号/标点，去重，限长）。

    ★ 2026-12-20：短语释义大量用省略号（「与……大不相同」「对……有瘾」「在…的末梢」），
      旧实现按标点切，整段含 … 的会被 CJK 判定丢光 ⇒ 中文搜短语失败。
      现在先把 …/……/... 当分隔符，再按标点切；同时去掉开头结构助词「的/在/对/与/向/为/把/被/以/因/由/和/跟/同」，
      让「在…的末梢」能出「末梢」，「对…有瘾」能出「有瘾」。
    """
    s = strip_marks(text)
    s = s.replace('……', '；').replace('…', '；').replace('...', '；')
    out = []
    seen = set()
    count = 0
    cjk_pos = 0
    for part in re.split(r'[；;，,、/|\n\s]+', s):
        p = part.strip(' .:：…,，。!！?？"“”\'‘’')
        p = re.sub(r'^[a-zA-Z]{1,6}\.\s*', '', p)   # 残留词性前缀 vt. / n.
        p = p.strip(' .:：…,，。!！?？')
        if not p or not CJK.match(p):
            continue
        pos = cjk_pos
        cjk_pos += 1
        if p in STOP:
            continue
        cands = [p]
        # 去掉开头的介词/结构助词：在…的末梢→的末梢→末梢；与…一起→一起
        lead = '在的对与向为把被以因由和跟同'
        q2 = p
        guard = 0
        while len(q2) > 1 and guard < 4:
            c0 = q2[0]
            if c0 == '的' or (lead.find(c0) >= 0 and len(q2) > 2):
                q2 = q2[1:]
                guard += 1
            else:
                break
        if q2 != p and len(q2) >= 2:
            cands.append(q2)
        # 使动短语规范：使固定→固定、使烦恼→烦恼（保留 使用/使命/使馆/使者 等真词）
        if len(p) >= 3 and p[0] == '使' and p[1] not in '用命馆者劲':
            cands = [p[1:]]
        elif p[-1] in '的地得':
            if len(p) >= 3:
                cands = [p[:-1]] + cands          # 极好的→极好；全日制的→全日制
            elif len(p) == 2:
                cands = [p, p[:-1]]                 # 好的 保留「好的」并补一个「好」
        added = False
        for q in cands:
            if not q or len(q) > maxlen or q in STOP:
                continue
            if q[0] in '的地得':
                continue                            # 「的末梢」这种碎片不进索引
            if q not in seen:
                seen.add(q)
                out.append((q, pos))
                added = True
        if added:
            count += 1
            if count >= limit:
                break
    return out


def candidate_sort_key(cand, pos, exact=True):
    # cand = (word, pos, is_phrase, rank, src)
    # 排序：exact 优先；再按综合分 rank + pos*150；短语靠后
    w = cand[0]
    # 综合分：词频 rank + 释义位置 * 150（核心义靠前，但不埋没高频词）
    return (0 if exact else 1, cand[3] + pos * 150, cand[2], len(w), w)


def build_cn_tree(zip_path, outdir, max_cand=MAX_CAND, phrase_limit=-1, phrase_terms=MAX_TERMS_P):
    a = load_a(os.path.join(SRC_DIR, 'dic_a.bin'))
    print('A 库：%d 条' % len(a))

    z = zipfile.ZipFile(zip_path)
    rows = csv.DictReader(io.TextIOWrapper(z.open('ECDICT-master/ecdict.csv'),
                                           encoding='utf-8', errors='replace'))
    rank_map = {}       # 归一化键 -> 词频 rank（给 A 库词也用）
    sel = []            # 选中的 ECDICT 常用词
    total = 0
    for row in rows:
        total += 1
        w = (row.get('word') or '').strip()
        if not w:
            continue
        tr = (row.get('translation') or '').strip()
        nk = normalize_key(key_clean(w))
        rk = rank_of(row.get('frq'), row.get('bnc'))
        if ' ' not in w:
            cur = rank_map.get(nk)
            if cur is None or rk < cur:
                rank_map[nk] = rk
        if not tr or ' ' in w or not word_ok(w):
            continue
        tags = set((row.get('tag') or '').split())
        star = (row.get('oxford') or '').strip() == '1' or num(row.get('collins')) >= 1
        if (tags & TAGS) or star:
            sel.append((w, tr, rk, 1 if (tags & TAGS) else 0))
    print('ECDICT 总行 %d，选中常用词 %d' % (total, len(sel)))

    cand_map = collections.defaultdict(list)   # 中文词条 -> [(word,pos,is_phrase,rank,src)]

    def add_word(word, text, is_phrase, src, rank, limit):
        terms = terms_of(text, limit)
        for (t, raw_i) in terms:
            cand_map[t].append((word, raw_i, 1 if is_phrase else 0, rank, src))

    BIG = 10 ** 9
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

    # ---- ECDICT 常用短语（apple tree / give up / look up ...）----
    #   ECDICT 的短语没有词频，用「组成词的平均词频」当常用度代理。
    #   只收组成词都 ≤3000 名的短语；phrase_limit<0 表示全部，>0 取前 N 个。
    if phrase_limit != 0:
        BIG = 10 ** 9
        phrases = []
        for row in iter_ecdict(zip_path):
            w = (row.get('word') or '').strip()
            if not w or ' ' not in w:
                continue
            tr = (row.get('translation') or '').strip()
            if not tr or not word_ok(w) or len(w) > 24:
                continue
            ws = w.lower().split()
            if len(ws) > PHRASE_MAX_WORDS:
                continue
            rks = [rank_map.get(normalize_key(key_clean(x)), BIG) for x in ws]
            if max(rks) > PHRASE_WORD_RANK:
                continue
            # 只收「带音标 或 词典星级」的短语：ECDICT 短语大多没词频/标签，
            #   全收会有 6 万条（体积 +3MB 且大量技术词）。带音标/星级的是经过挑选的常用短语
            #   （apple tree / high school / according to ...），约 5 千条，体积可控。
            curated = bool((row.get('phonetic') or '').strip()) or num(row.get('collins')) >= 1 \
                or (row.get('oxford') or '').strip() == '1'
            if not curated:
                continue
            phrases.append((sum(rks) / float(len(ws)), w, tr))
        phrases.sort(key=lambda x: (x[0], x[1]))
        if phrase_limit > 0:
            phrases = phrases[:phrase_limit]
        pseen = set()
        for score, w, tr in phrases:
            nk = normalize_key(key_clean(w))
            if nk in pseen:
                continue
            pseen.add(nk)
            add_word(w, tr, True, 'P', int(score * 4) + 2000, phrase_terms)
        print('ECDICT 短语：合格 %d 条，收录 %d 条' % (len(phrases), len(pseen)))

    print('中文词条（唯一）：%d' % len(cand_map))

    # 每个词条内部：同一英文词去重取最好位置 -> 按排序
    term_cands = {}
    for t, lst in cand_map.items():
        best = {}
        for c in lst:
            w = c[0]
            k = candidate_sort_key(c, c[1])
            old = best.get(w)
            if old is None or k < old[0]:
                best[w] = (k, c)
        arr = [v[1] for v in sorted(best.values(), key=lambda x: x[0])]
        term_cands[t] = arr

    # 前缀聚合：key = 桶字符 + 中文前缀
    # ⚠️ 区分 exact（完整词条命中）与 prefix（更长词条的前缀）：
    #   exact 候选排前面 ⇒ 查「苹果」时 apple 压过 苹果酒→cider；
    #   查「书」时 book 压过 书写→write。
    prefix_map = collections.defaultdict(list)   # key -> [(exact, cand)]
    for term, cands in term_cands.items():
        head = SAFE36[ord(term[0]) % 36]
        for n in range(1, len(term) + 1):
            k = head + term[:n]
            exact = (n == len(term))
            arr = prefix_map[k]
            for c in cands:
                arr.append((exact, c))

    values = {}
    for k, lst in prefix_map.items():
        best = {}
        for ex, c in lst:
            w = c[0]
            sk = candidate_sort_key(c, c[1], ex)
            old = best.get(w)
            if old is None or sk < old[0]:
                best[w] = (sk, c)
        cs = [v[1] for v in sorted(best.values(), key=lambda x: x[0])][:max_cand]
        values[k] = '|'.join(c[0] for c in cs)

    if not os.path.isdir(outdir):
        os.makedirs(outdir)
    st, mb, mv = emit(build(list(values.items())), outdir)
    k0 = os.path.getsize(os.path.join(outdir, 'key0.dat'))
    tk = sum(x[2] for x in st)
    tv = sum(x[3] for x in st)
    print('V5 cn：%d 层 / %d 个前缀键 / key %.2f MB + value %.2f MB = %.2f MB'
          % (len(st), len(values), tk / 1048576.0, tv / 1048576.0, (tk + tv) / 1048576.0))
    print('  key0=%d B / 最大节点块 %d B / 最大取值 %d B' % (k0, mb, mv))
    assert k0 < 4096, 'key0 超限（>4096）'
    assert mb <= 4096, '节点块超限（>4096）'
    assert mv <= 4096, '取值超限（>4096）'
    return values


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    ap.add_argument('--out', default=OUT_DEFAULT)
    ap.add_argument('--max-cand', type=int, default=MAX_CAND)
    ap.add_argument('--phrases', type=int, default=-1,
                    help='ECDICT 短语收录数：-1=全部合格，0=不收录，>0=前 N 个')
    ap.add_argument('--phrase-terms', type=int, default=MAX_TERMS_P,
                    help='每个短语最多提取几条中文词条')
    args = ap.parse_args()
    if not os.path.isfile(args.zip):
        print('找不到 %s' % args.zip)
        return 2
    build_cn_tree(args.zip, args.out, args.max_cand, args.phrases, args.phrase_terms)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
