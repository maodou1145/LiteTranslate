#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_examples.py —— 从三个开源英中例句源抽取「词 -> 1 条例句（英文+中文）」映射。

数据源（均已在本地 .tmp_sim/dl/ 下载）：
  1. open-learner-dict v1.1.0 jsonl（CC BY-SA 4.0，人工审校，优先）
     core.jsonl 86,851 词 / phrases.jsonl 13,153 短语，例句在各 sense.examples
  2. KyleBing/english-vocabulary（考纲词库，含 sentences：sentence + translation）
     full_line_jsonl/sentence/正序/{初中,高中,四级,六级,考研,雅思,托福,GRE}.jsonl
  3. BNC_COCA_EN2CN（76,125 词，sentences：sentence + translation）
     data/<word>.json

输出：tools/examples_map.json
  { "<归一化词键>": {"en": "...", "zh": "..."} }
只取每词 1 句（先 open-learner -> KyleBing -> BNC_COCA 顺序），句子长度限制 12~140 字符，
避免超长/过短/无中文的句子。
"""

import glob
import io
import json
import os
import re
import sys
import zipfile
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from gen_dict_v5 import normalize_key, key_clean, load_a

TOK_RE = re.compile(r"[a-z][a-z'-]*")

DL = os.path.join(ROOT, '.tmp_sim', 'dl')
OUT = os.path.join(ROOT, 'tools', 'examples_map.json')

MIN_EN, MAX_EN = 10, 150
MIN_ZH, MAX_ZH = 2, 120


def nk(s):
    return normalize_key(key_clean(s))


def clean_en(s):
    s = str(s or '').strip()
    s = s.replace('\t', ' ').replace('\r', ' ').replace('\n', ' ')
    s = s.replace('|', '｜').replace('\x1e', ' ').replace('\x1f', ' ')
    while '  ' in s:
        s = s.replace('  ', ' ')
    return s


def clean_zh(s):
    s = clean_en(s)
    return s


def pick_ex(exs):
    """从候选 [(en, zh)] 里挑第一句合格例句。"""
    for en, zh in exs:
        e, z = clean_en(en), clean_zh(zh)
        if not e or not z:
            continue
        if len(e) < MIN_EN or len(e) > MAX_EN:
            continue
        if len(z) < MIN_ZH or len(z) > MAX_ZH:
            continue
        # 英文句要有基本句末标点或字母；中文要有汉字
        if not any('\u4e00' <= ch <= '\u9fff' for ch in z):
            continue
        return {'en': e, 'zh': z}
    return None


def main():
    out = {}

    # 1. open-learner-dict
    olz = os.path.join(DL, 'open-learner-dict-jsonl.zip')
    n_ol = 0
    if os.path.isfile(olz):
        z = zipfile.ZipFile(olz)
        for name, keyfield in (('jsonl/core.jsonl', 'word'), ('jsonl/phrases.jsonl', 'phrase')):
            for line in z.read(name).decode('utf-8', 'replace').splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    o = json.loads(line)
                except Exception:
                    continue
                k = nk(o.get(keyfield, ''))
                if not k or k in out:
                    continue
                exs = []
                for s in o.get('senses', []):
                    for ex in (s.get('examples') or []):
                        en = ex.get('en') or ''
                        zh = ex.get('zh') or ''
                        if en and zh:
                            exs.append((en, zh))
                picked = pick_ex(exs)
                if picked:
                    out[k] = picked
                    n_ol += 1
    print('open-learner-dict: +%d (total %d)' % (n_ol, len(out)))

    # 2. KyleBing exam vocab
    n_kb = 0
    for fp in sorted(glob.glob(os.path.join(DL, 'kb', '*.jsonl'))):
        try:
            fh = io.open(fp, encoding='utf-8')
        except Exception:
            continue
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            k = nk(o.get('word', ''))
            if not k or k in out:
                continue
            exs = []
            for s in (o.get('sentences') or []):
                en = s.get('sentence') or ''
                zh = s.get('translation') or ''
                if en and zh:
                    exs.append((en, zh))
            picked = pick_ex(exs)
            if picked:
                out[k] = picked
                n_kb += 1
        fh.close()
    print('KyleBing: +%d (total %d)' % (n_kb, len(out)))

    # 3. BNC_COCA_EN2CN
    n_bnc = 0
    bz = os.path.join(DL, 'bnc.zip')
    if os.path.isfile(bz):
        z = zipfile.ZipFile(bz)
        for name in z.namelist():
            if '/data/' not in name or not name.endswith('.json'):
                continue
            try:
                o = json.loads(z.read(name).decode('utf-8', 'replace'))
            except Exception:
                continue
            w = o.get('word') or name.rsplit('/', 1)[-1][:-5]
            k = nk(w)
            if not k or k in out:
                continue
            exs = []
            for s in (o.get('sentences') or []):
                en = s.get('sentence') or ''
                zh = s.get('translation') or ''
                if en and zh:
                    exs.append((en, zh))
            picked = pick_ex(exs)
            if picked:
                out[k] = picked
                n_bnc += 1
    print('BNC_COCA_EN2CN: +%d (total %d)' % (n_bnc, len(out)))

    # 4. 短语补例句（en_b 缺例句短语）：Akiyama 精确匹配 + 语料严格词边界子串匹配
    n_phrase = phrase_pass(out)
    print('短语补例句: +%d (total %d)' % (n_phrase, len(out)))

    with io.open(OUT, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
    print('写入 %s：%d 词，%.2f MB' % (OUT, len(out), os.path.getsize(OUT) / 1048576.0))
    return 0


def _read_enb_noex_phrases():
    """读 rawfile/dictv5/en_b 里 ex 字段为空的短语 (key, 显示文本)。"""
    sys.path.insert(0, os.path.join(ROOT, '.tmp_sim'))
    from walk_tree import from94
    base = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile', 'dictv5', 'en_b')
    if not os.path.isdir(base):
        return []
    files = {}
    for f in os.listdir(base):
        if f.endswith('.dat'):
            with open(os.path.join(base, f), 'rb') as fh:
                files[f] = fh.read()
    res = []

    def rec(d, off, ln, pref):
        kb = files.get('key%d.dat' % d)
        if kb is None:
            return
        for e in kb[off:off + ln].decode('utf-8', 'replace').split('\x1e'):
            if not e:
                continue
            p = e[1:].split('\x1f')
            if len(p) < 2:
                continue
            o, l = from94(p[0]), from94(p[1])
            if e[0] == '_':
                vb = files.get('value%d.dat' % d)
                if vb is not None:
                    v = vb[o:o + l].decode('utf-8', 'replace')
                    parts = v.split('|')
                    if len(parts) > 5 and ' ' in parts[1] and not parts[5].strip():
                        res.append((pref, parts[1]))
            elif l > 0:
                rec(d + 1, o, l, pref + e[0])

    rec(0, 0, len(files['key0.dat']), '')
    return res


def _bnc_ok(en, zh):
    """BNC 源（有道抓取）质量过滤：中文不能比英文长太多（机翻乱码常膨胀）。"""
    if not zh:
        return False
    e_len = len(en)
    z_len = len(zh)
    if e_len <= 0 or z_len > 110:
        return False
    if z_len > e_len * 1.7 + 12:
        return False
    return True


def phrase_pass(out):
    """给 en_b 缺例句短语补例句：先 Akiyama 精确短语表，再全语料严格词边界子串匹配。"""
    noex = _read_enb_noex_phrases()
    if not noex:
        return 0
    print('短语待补：%d' % len(noex))

    # 语料句对（按质量优先级排列：A库真题 > ol > kb > tat > bnc）
    pairs = []
    a = load_a(os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin'))
    for r in a:
        ex, tr = r[4] or '', r[5] or ''
        if ex and tr:
            for e, t in zip(ex.split('；'), tr.split('；')):
                if e.strip() and t.strip():
                    pairs.append((e.strip(), t.strip(), 'adict'))

    olz = os.path.join(DL, 'open-learner-dict-jsonl.zip')
    if os.path.isfile(olz):
        z = zipfile.ZipFile(olz)
        for name in ('jsonl/core.jsonl', 'jsonl/phrases.jsonl'):
            for line in z.read(name).decode('utf-8', 'replace').splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    o = json.loads(line)
                except Exception:
                    continue
                for s in o.get('senses', []):
                    for ex in (s.get('examples') or []):
                        en, zh = (ex.get('en') or '').strip(), (ex.get('zh') or '').strip()
                        if en and zh:
                            pairs.append((en, zh, 'ol'))

    for fp in sorted(glob.glob(os.path.join(DL, 'kb', '*.jsonl'))):
        try:
            fh = io.open(fp, encoding='utf-8')
        except Exception:
            continue
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            for s in (o.get('sentences') or []):
                en, zh = (s.get('sentence') or '').strip(), (s.get('translation') or '').strip()
                if en and zh:
                    pairs.append((en, zh, 'kb'))
        fh.close()

    zt = os.path.join(DL, 'cmn-eng.zip')
    if os.path.isfile(zt):
        zz = zipfile.ZipFile(zt)
        for ln in zz.read('cmn.txt').decode('utf-8', 'replace').splitlines():
            p = ln.split('\t')
            if len(p) >= 2 and p[0].strip() and p[1].strip():
                pairs.append((p[0].strip(), p[1].strip(), 'tat'))

    bz = os.path.join(DL, 'bnc.zip')
    if os.path.isfile(bz):
        zb = zipfile.ZipFile(bz)
        for name in zb.namelist():
            if '/data/' not in name or not name.endswith('.json'):
                continue
            try:
                o = json.loads(zb.read(name).decode('utf-8', 'replace'))
            except Exception:
                continue
            for s in (o.get('sentences') or []):
                en, zh = (s.get('sentence') or '').strip(), (s.get('translation') or '').strip()
                if en and zh:
                    pairs.append((en, zh, 'bnc'))
    print('  语料句对：%d' % len(pairs))

    # n-gram 倒排索引（2~4 词窗口），按优先级顺序记录
    ng = defaultdict(list)
    for i, (en, zh, src) in enumerate(pairs):
        toks = TOK_RE.findall(en.lower())
        for L in (2, 3, 4):
            for j in range(len(toks) - L + 1):
                k = tuple(toks[j:j + L])
                lst = ng[k]
                if len(lst) < 80:
                    lst.append(i)
    print('  n-gram 键：%d' % len(ng))

    # Akiyama 短语例句（LLM 生成，短语精确匹配）
    ak = {}
    akp = os.path.join(DL, 'englishPhrase.json')
    if os.path.isfile(akp):
        try:
            data = json.load(open(akp, encoding='utf-8'))
        except Exception:
            data = []
        for o in data:
            ph = (o.get('phrase') or '').strip().lower()
            if not ph:
                continue
            for t in (o.get('translations') or []):
                en, zh = (t.get('sentence') or '').strip(), (t.get('tran') or '').strip()
                if en and zh:
                    ak[nk(ph)] = (en, zh)
                    break

    added = 0
    by_src = defaultdict(int)
    for pref, disp in noex:
        if pref in out:
            continue
        picked = None
        src_used = ''
        if pref in ak:
            en, zh = ak[pref]
            p = pick_ex([(en, zh)])
            if p:
                picked = p
                src_used = 'ak'
        if picked is None:
            pt = TOK_RE.findall(disp.lower())
            n = len(pt)
            if n >= 2:
                cand = ng.get(tuple(pt))
                if cand:
                    for i in cand:
                        en, zh, src = pairs[i]
                        if src == 'bnc' and not _bnc_ok(en, zh):
                            continue
                        st = TOK_RE.findall(en.lower())
                        ok = False
                        for j in range(len(st) - n + 1):
                            if st[j:j + n] == pt:
                                ok = True
                                break
                        if not ok:
                            continue
                        p = pick_ex([(en, zh)])
                        if p:
                            picked = p
                            src_used = src
                            break
        if picked:
            out[pref] = picked
            added += 1
            by_src[src_used] += 1
    print('  短语补例句来源：%s' % dict(by_src))
    return added


if __name__ == '__main__':
    raise SystemExit(main())
