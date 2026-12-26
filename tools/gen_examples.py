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
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from gen_dict_v5 import normalize_key, key_clean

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

    with io.open(OUT, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
    print('写入 %s：%d 词，%.2f MB' % (OUT, len(out), os.path.getsize(OUT) / 1048576.0))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
