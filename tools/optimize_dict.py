#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
optimize_dict.py —— 词库瘦身 + 派生库同步重建（2027-01-01）

目标（毛豆确认的「标准」力度）：
  1. 主库 en（高考词库）不动；常用词 rawfile/common_words 不动。
  2. en_b 只留：
       - 单词：词频 rank<=20000 或 oxford=1 或 collins>=2 或带 8 类考纲标签（zk/gk/cet4/cet6/ky/ielts/toefl/gre）
       - 短语：<=3 词、组成词最高 rank<=3000、剔除领域标签（[计][化][医]..）技术短语与纯虚词组合、
         纯小写常规词组；优先收 ECDICT 带音标/词典星级的精选短语（如 apple tree），不足 8000 按平均词频补齐
       （保留原 value，例句/音标/词性不丢）
  3. 派生库 1:1 覆盖保留词：
       - word_forms：保留下来的每个单词都有一行（ECDICT exchange + 规则补全 + 派生联想 j/n）；
         形容词多音节补 more/most 分析式比较级，名词允许 -tion/-ment/-ness 等常规复数
       - lemma：由 word_forms 的全部单词变形（s/3/p/d/i/r/t）生成「变形=原形」映射，
         排除本身已是直接词头的键；256 桶每桶 <4096B
       - dictv5/cn：按新词表过滤候选（去掉已删英文词的悬空候选）后重排

用法： python tools/optimize_dict.py [--zip H:/下载/ECDICT-master.zip]
"""
import argparse
import collections
import csv
import io
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from gen_dict_v5 import build, emit, normalize_key, key_clean, load_a, MAX_KEY_LEN
import gen_word_forms as W

RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
EN_DIR = os.path.join(RAW, 'dictv5', 'en')
ENB_DIR = os.path.join(RAW, 'dictv5', 'en_b')
CN_DIR = os.path.join(RAW, 'dictv5', 'cn')
WF_DIR = os.path.join(RAW, 'word_forms')
LEMMA_DIR = os.path.join(RAW, 'lemma')

DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'
TAGS = {'zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts', 'toefl', 'gre'}
SINGLE_RANK_MAX = 20000
PHRASE_MAX_WORDS = 3
PHRASE_COMP_RANK = 3000
PHRASE_LIMIT = 8000
WF_BUCKET_N = 1024
LEMMA_BUCKET_N = 256
LEMMA_MAX_BUCKET = 4090
WF_MAX_BUCKET = 4090
# 仍然按不可数/抽象处理的强后缀（其余 -tion/-ment/-ness 等按可数处理，允许复数）
UNC_SUFFIX_STRICT = ('ism', 'ics', 'ology', 'graphy', 'nomy', 'sophy')
SEP_ENTRY = b'\x1e'


def from94(s):
    r = 0
    for c in s:
        r = r * 94 + (ord(c) - 33)
    return r


def read_tree(base):
    """解码 dictv5 索引树 -> {key: value_str}（按字节偏移，正确支持 UTF-8 键）"""
    kd, vd = {}, {}
    for f in os.listdir(base):
        if f.startswith('key') and f.endswith('.dat'):
            kd[int(f[3:-4])] = open(os.path.join(base, f), 'rb').read()
        elif f.startswith('value') and f.endswith('.dat'):
            vd[int(f[5:-4])] = open(os.path.join(base, f), 'rb').read()
    out = {}

    def walk(d, block, pref):
        for ent in block.split(SEP_ENTRY):
            if not ent:
                continue
            try:
                s = ent.decode('utf-8')
                ch = s[0]
                rest = s[1:]
            except Exception:
                continue
            p = rest.split('\x1f')
            if len(p) < 2:
                continue
            off, ln = from94(p[0]), from94(p[1])
            if ch == '_':
                out[pref] = vd[d][off:off + ln].decode('utf-8', 'replace')
            elif (d + 1) in kd:
                walk(d + 1, kd[d + 1][off:off + ln], pref + ch)

    walk(0, kd[0], '')
    return out


def clean_stale_layers(directory, max_d):
    """emit 不删旧层：删掉比新树更深的 key/value 层，避免残留旧层文件占包体"""
    removed = 0
    for f in os.listdir(directory):
        m = re.match(r'^(key|value)(\d+)\.dat$', f)
        if m and int(m.group(2)) > max_d:
            os.remove(os.path.join(directory, f))
            removed += 1
    return removed


def num(v):
    try:
        n = int(float(str(v or '').strip()))
        return n if n > 0 else 0
    except Exception:
        return 0


def rank_of(row):
    f, b = num(row.get('frq')), num(row.get('bnc'))
    if f > 0 and b > 0:
        return min(f, b)
    if f > 0:
        return f
    if b > 0:
        return b
    return 10 ** 9


def load_ecdict(zp):
    """返回 (info, row_best)：info 为元信息合并表，row_best 为给派生/词性用的最优原始行"""
    info = {}
    row_best = {}
    word_rank = {}  # 小写词 -> 最小词频 rank（短语常用度用）
    with zipfile.ZipFile(zp) as z:
        f = z.open('ECDICT-master/ecdict.csv')
        for r in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8', errors='replace', newline='')):
            w = (r.get('word') or '').strip()
            if not w:
                continue
            nk = normalize_key(key_clean(w))
            if not nk:
                continue
            rk = rank_of(r)
            if ' ' not in w:
                low = w.lower()
                cur = word_rank.get(low)
                if cur is None or rk < cur:
                    word_rank[low] = rk
            tr = (r.get('translation') or '').strip()
            tags = set((r.get('tag') or '').split()) & TAGS
            ox = str(r.get('oxford') or '') == '1'
            col = num(r.get('collins'))
            ex = (r.get('exchange') or '').strip()
            cur_star = bool((r.get('phonetic') or '').strip()) or ox or col >= 1
            m = info.get(nk)
            if m is None:
                info[nk] = {
                    'w': w, 'rk': rk, 'tags': set(tags), 'ox': ox, 'col': col,
                    'tr': tr, 'pos': W._primary_pos(r) if tr else None,
                    'ex': ex, 'disp': w, 'cur': cur_star,
                }
            else:
                m['rk'] = min(m['rk'], rk)
                m['tags'] |= tags
                m['ox'] = m['ox'] or ox
                m['col'] = max(m['col'], col)
                m['cur'] = m['cur'] or cur_star
                if not m['tr'] and tr:
                    m['tr'] = tr
                    m['pos'] = W._primary_pos(r)
                    m['disp'] = w
                if not m['ex'] and ex:
                    m['ex'] = ex
            # 给 add_derivations 用的最小原始行（优先有 translation 的、排名靠前的）
            cur = row_best.get(nk)
            if tr and (cur is None or rk < cur[0]):
                row_best[nk] = (rk, {
                    'word': w, 'translation': tr, 'definition': r.get('definition') or '',
                    'frq': r.get('frq'), 'bnc': r.get('bnc'),
                    'exchange': ex, 'tag': r.get('tag') or '',
                })
    # 补全没有 translation 的行
    for nk, m in info.items():
        if nk not in row_best:
            row_best[nk] = (m['rk'], {'word': m['disp'], 'translation': m['tr'] or '',
                                      'definition': '', 'frq': '', 'bnc': '', 'exchange': m['ex'], 'tag': ''})
    return info, {k: v[1] for k, v in row_best.items()}, word_rank


def keep_b_single(w, m):
    if not m:
        return False
    return (m['rk'] <= SINGLE_RANK_MAX) or m['ox'] or m['col'] >= 2 or bool(m['tags'])


TECH_RE = re.compile(r'\[[^\]]+\]')
# 只由这些虚词组成的短语（如 be in / not a）没有收录价值
STOP_WORDS = set("""a an the to of in on at by for with from as and or but not no be is are was were been being am do does did have has had will would can could shall should may might must it its this that these those he she they we you i me him her us them his hers their our your my mine up down out off over under again more most very so too also just only than then there here when where why how what which who whom whose if both each all any some such other another one two""".split())
PHRASE_FILL_LIMIT = PHRASE_LIMIT


def filter_phrase_candidates(phrases, word_rank, info):
    """短语精选：<=3词、组成词高频、剔除带领域标签([计][化][医]..)的技术短语与纯虚词组合；
    优先收录 ECDICT 带音标/词典星级的精选短语（如 apple tree），不足 8000 再按平均词频补齐。"""
    BIG = 10 ** 9
    curated, rest = [], []
    valid = 0
    for nk, raw, w in phrases:
        ws = w.lower().split()
        if not ws or len(ws) > PHRASE_MAX_WORDS:
            continue
        rks = [word_rank.get(x, BIG) for x in ws]
        if max(rks) > PHRASE_COMP_RANK:
            continue
        m = info.get(normalize_key(key_clean(w))) or info.get(nk) or {}
        tr = m.get('tr') or (raw.split('|')[4] if len(raw.split('|')) > 4 else '')
        if TECH_RE.search(tr or ''):
            continue
        if all(x in STOP_WORDS for x in ws):
            continue
        valid += 1
        avg = sum(rks) / float(len(rks))
        key = (avg, len(ws), len(w), w.lower(), nk, raw)
        if m.get('cur'):
            curated.append(key)
        else:
            # 补位短语只收纯小写常规词组，过滤 About Help / Your City 这类杂项
            if all(re.fullmatch(r"[a-z][a-z'\-]*", x) for x in ws):
                rest.append(key)
    curated.sort(key=lambda x: (x[0], x[1], x[2], x[3], x[4]))
    rest.sort(key=lambda x: (x[0], x[1], x[2], x[3], x[4]))
    picked = curated[:PHRASE_LIMIT]
    if len(picked) < PHRASE_FILL_LIMIT:
        picked += rest[:PHRASE_FILL_LIMIT - len(picked)]
    return picked, valid, len(curated)


def rule_forms(w, m):
    """按 ECDICT 主词性做规则补全：返回 {k: [forms]} 或 None"""
    lw = w.lower()
    pos = (m or {}).get('pos')
    if pos == 'n':
        if lw in W.UNCOUNTABLE or lw in W.RULE_SKIP_NOUN or lw in W.CLOSED_WORDS:
            return None
        if any(len(lw) > len(s) + 2 and lw.endswith(s) for s in UNC_SUFFIX_STRICT):
            return None
        p = W._rule_plural(lw)
        if p and p != lw and len(p) <= 40:
            return {'s': [p]}
        return None
    if pos == 'a':
        if lw in W.RULE_SKIP_ADJ or lw in W.CLOSED_WORDS:
            return None
        af = W._rule_adjective(lw)
        if af:
            return {'r': [af[0]], 't': [af[1]]}
        # 多音节/长后缀形容词：分析式比较级/最高级（more/most + 原级）
        if re.fullmatch(r'[a-z]{2,}', lw) and not lw.endswith(('er', 'est')):
            return {'r': ['more ' + lw], 't': ['most ' + lw]}
        return None
    if pos == 'v':
        if lw in W.CLOSED_WORDS or lw in W.RULE_SKIP_VERB:
            return None
        return W._rule_verb(lw)
    return None


def write_word_forms(rows):
    """rows: nk -> (score, w, forms) -> 写 b0..b1023，返回 (行数, 有词形行数, 最大桶, 跳过数)"""
    if not os.path.isdir(WF_DIR):
        os.makedirs(WF_DIR)
    buckets = collections.defaultdict(list)
    total = with_forms = 0
    for nk in sorted(rows.keys()):
        score, w, forms = rows[nk]
        base = w.lower()
        segs = [base]
        for k in W.FORM_KEYS:
            fl = forms.get(k)
            if fl:
                segs.append(k + '=' + ','.join(fl[:3]))
        line = '|'.join(segs)
        if len(line.encode('utf-8')) > 320:
            # 太长先砍派生联想再砍比较级
            segs2 = [base]
            for k in ('s', '3', 'p', 'd', 'i', 'r', 't'):
                if forms.get(k):
                    segs2.append(k + '=' + ','.join(forms[k][:3]))
            line = '|'.join(segs2)
            if len(line.encode('utf-8')) > 320:
                line = base
        has = len(segs) > 1
        buckets[W.bucket_of(nk)].append((nk, line, has, score))
    max_bucket = 0
    skipped = 0
    for b in range(WF_BUCKET_N):
        lines = buckets.get(b, [])
        lines.sort()
        buf = []
        size = 0
        for nk, line, has, score in lines:
            lb = len((line + '\n').encode('utf-8'))
            if size + lb > WF_MAX_BUCKET:
                skipped += 1
                continue
            buf.append(line)
            size += lb
            total += 1
            if has:
                with_forms += 1
        if size > max_bucket:
            max_bucket = size
        with io.open(os.path.join(WF_DIR, 'b%d.txt' % b), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write('\n'.join(buf))
            if buf:
                fh.write('\n')
    return total, with_forms, max_bucket, skipped


def write_lemma(mappings, direct_keys):
    """mappings: form_nk -> (score, base_word)；写 256 桶，排除直接词头，优先保留高频原形"""
    if not os.path.isdir(LEMMA_DIR):
        os.makedirs(LEMMA_DIR)
    items = []
    for ink, (score, bw) in mappings.items():
        if not ink or ink in direct_keys or not bw:
            continue
        items.append((score, ink, bw))
    items.sort(key=lambda x: (x[0], x[1]))
    buckets = [[] for _ in range(LEMMA_BUCKET_N)]
    sizes = [0] * LEMMA_BUCKET_N
    dropped = 0
    total = 0
    for score, ink, bw in items:
        h = 0
        for ch in ink:
            h = (h * 31 + ord(ch)) & (LEMMA_BUCKET_N - 1)
        line = ink + '=' + bw.lower() + '\n'
        ln = len(line.encode('utf-8'))
        if sizes[h] + ln > LEMMA_MAX_BUCKET:
            dropped += 1
            continue
        buckets[h].append(line)
        sizes[h] += ln
        total += 1
    for i in range(LEMMA_BUCKET_N):
        with io.open(os.path.join(LEMMA_DIR, 'b%d.txt' % i), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(''.join(buckets[i]))
    return total, max(sizes), dropped


def rebuild_cn(direct_keys):
    """按新词表过滤 cn 候选词，去掉已删英文词的悬空引用，再重排索引树"""
    cn = read_tree(CN_DIR)
    removed_refs = 0
    kept_vals = {}
    for k, v in cn.items():
        cands = [x for x in v.split('|') if x]
        out = []
        seen = set()
        for w in cands:
            nk = normalize_key(key_clean(w))
            if nk not in direct_keys:
                removed_refs += 1
                continue
            if w in seen:
                continue
            seen.add(w)
            out.append(w)
        if out:
            kept_vals[k] = '|'.join(out)
    st, mb, mv = emit(build(list(kept_vals.items())), CN_DIR)
    removed_files = clean_stale_layers(CN_DIR, len(st) - 1)
    tk = sum(x[2] for x in st)
    tv = sum(x[3] for x in st)
    return len(cn), len(kept_vals), removed_refs, (tk + tv) / 1048576.0, mb, mv, removed_files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    args = ap.parse_args()
    if not os.path.isfile(args.zip):
        print('找不到 ECDICT zip: %s' % args.zip)
        return 2

    print('==== 1. 读取词库与 ECDICT 元数据 ====')
    en = read_tree(EN_DIR)
    enb = read_tree(ENB_DIR)
    old_enb_size = sum(os.path.getsize(os.path.join(ENB_DIR, f)) for f in os.listdir(ENB_DIR))
    print('en 键数 %d / en_b 键数 %d (%.2f MB)' % (len(en), len(enb), old_enb_size / 1048576.0))

    info, row_best, word_rank = load_ecdict(args.zip)
    print('ECDICT info %d 词 / row_best %d' % (len(info), len(row_best)))

    # ---- 过滤 en_b ----
    kept_singles = {}   # nk -> (raw, w)
    phrase_cands = []
    drop_single = drop_no_meta = 0
    for nk, raw in enb.items():
        parts = raw.split('|')
        if len(parts) < 2 or not parts[1]:
            continue
        w = parts[1]
        if ' ' in w:
            phrase_cands.append((nk, raw, w))
            continue
        m = info.get(normalize_key(key_clean(w))) or info.get(nk)
        if not m:
            drop_no_meta += 1
            continue
        if keep_b_single(w, m):
            kept_singles[nk] = (raw, w)
        else:
            drop_single += 1
    kept_phrases, phrase_valid, phrase_cur = filter_phrase_candidates(phrase_cands, word_rank, info)
    print('en_b 单字保留 %d（原单字 %d，删冷门 %d，无元数据删除 %d）'
          % (len(kept_singles), len(enb) - len(phrase_cands), drop_single, drop_no_meta))
    print('en_b 短语保留 %d（原短语 %d，合格 %d，其中带音标/星级精选 %d）'
          % (len(kept_phrases), len(phrase_cands), phrase_valid, phrase_cur))

    new_enb_pairs = [(nk, raw) for nk, (raw, w) in kept_singles.items()]
    new_enb_pairs += [(x[4], x[5]) for x in kept_phrases]
    new_enb_pairs.sort(key=lambda x: x[0])
    st, mb, mv = emit(build(new_enb_pairs), ENB_DIR)
    removed_layers = clean_stale_layers(ENB_DIR, len(st) - 1)
    new_enb_size = sum(os.path.getsize(os.path.join(ENB_DIR, f)) for f in os.listdir(ENB_DIR))
    print('新 en_b %d 键 / %d 层，%.2f MB -> %.2f MB（最大块 %d B / 最大取值 %d B / 清残留层 %d）'
          % (len(new_enb_pairs), len(st), old_enb_size / 1048576.0, new_enb_size / 1048576.0, mb, mv, removed_layers))
    assert mb <= 4096 and mv <= 4096, 'en_b 块/值超 4096'

    # ---- 需要 1:1 覆盖的保留单词（A 主库单字 ∪ B 保留单字）----
    all_words = {}  # nk -> (score, display)
    for k, raw in en.items():
        parts = raw.split('|')
        if len(parts) < 2 or not parts[1]:
            continue
        w = parts[1]
        if ' ' in w:
            continue
        nk = normalize_key(key_clean(w))
        m = info.get(nk) or {}
        all_words[nk] = (min(m.get('rk', 10 ** 9), 10 ** 9), w)
    for nk, (raw, w) in kept_singles.items():
        if nk in all_words:
            continue
        m = info.get(normalize_key(key_clean(w))) or {}
        all_words[nk] = (min(m.get('rk', 10 ** 9), 10 ** 9), w)
    print('需覆盖单词（A单字 ∪ B保留单字）：%d' % len(all_words))

    # ---- 2. 重建 word_forms ----
    print('==== 2. 重建 word_forms（1:1 覆盖 + 规则扩词形 + 派生联想）====')
    rows = {}
    for nk, (score, w) in all_words.items():
        m = info.get(nk) or {}
        forms = {}
        ex = m.get('ex') or ''
        if ex:
            forms = W.parse_exchange(ex)
        if not forms:
            forms = rule_forms(w, m) or {}
        rows[nk] = (score, w, forms)
    # 派生联想只对保留词生成：复用原 add_derivations 逻辑
    try:
        W.add_derivations(rows, row_best)
    except Exception as e:
        print('派生联想生成异常：%s' % e)
    wf_total, wf_with, wf_max, wf_skip = write_word_forms(rows)
    print('word_forms：%d 行（有词形 %d / 只原形 %d），最大桶 %d B，超限跳过 %d'
          % (wf_total, wf_with, wf_total - wf_with, wf_max, wf_skip))
    pos_known = sum(1 for nk in all_words if (info.get(nk) or {}).get('pos') in ('n', 'v', 'a') or (info.get(nk) or {}).get('ex'))
    print('  可变形词类（有词性 n/v/a 或 ECDICT 变形）：%d，其中有词形 %d = %.1f%%'
          % (pos_known, wf_with, wf_with * 100.0 / max(1, pos_known)))

    # ---- 3. 重建 lemma ----
    print('==== 3. 重建 lemma（变形=原形）====')
    direct_keys = set(en.keys()) | set(k for k, _ in new_enb_pairs)
    direct_keys |= {normalize_key(k) for k in direct_keys}
    mappings = {}
    for nk, (score, w, forms) in rows.items():
        for key in ('s', '3', 'p', 'd', 'i', 'r', 't'):
            for v in forms.get(key) or []:
                vl = str(v).strip().lower()
                if not vl or ' ' in vl or not re.fullmatch(r"[a-z][a-z'\-]*", vl):
                    continue
                if len(vl) < 2 or len(vl) > MAX_KEY_LEN or vl == w.lower():
                    continue
                ink = normalize_key(key_clean(vl))
                if not ink or ink == nk:
                    continue
                prev = mappings.get(ink)
                if prev is None or score < prev[0]:
                    mappings[ink] = (score, w)
    lemma_n, lemma_max, lemma_drop = write_lemma(mappings, direct_keys)
    print('lemma：%d 条映射 / 256 桶，最大桶 %d B，超限丢弃 %d' % (lemma_n, lemma_max, lemma_drop))

    # ---- 4. 重建 cn ----
    print('==== 4. 过滤重建中文反查 cn ====')
    old_cn_size = sum(os.path.getsize(os.path.join(CN_DIR, f)) for f in os.listdir(CN_DIR))
    cn_old, cn_new, cn_refs, cn_size, cn_mb, cn_mv, cn_files = rebuild_cn(direct_keys)
    print('cn：前缀键 %d -> %d（删悬空候选 %d），%.2f MB -> %.2f MB（最大块 %d B 清残留层 %d）'
          % (cn_old, cn_new, cn_refs, old_cn_size / 1048576.0, cn_size, cn_mb, cn_files))

    wf_size = sum(os.path.getsize(os.path.join(WF_DIR, f)) for f in os.listdir(WF_DIR))
    lm_size = sum(os.path.getsize(os.path.join(LEMMA_DIR, f)) for f in os.listdir(LEMMA_DIR))
    print('==== 完成 ====')
    print('word_forms %.2f MB / lemma %.2f MB' % (wf_size / 1048576.0, lm_size / 1048576.0))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
