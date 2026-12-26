#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_exam_sentences.py —— 生成「常考例文」数据（高考真题 / 教材常考句）

数据源：A 库 tools/dictsrc_gaokao/dic_a.bin 里 **带出处标注**（`（2016 北京）`、`（人教⑥ – 4）` 等）的例句：
  - 真题：出处含年份（如 `（2008 湖南）`、`（2010 北京）`）
  - 教材：出处含教材名（人教/外研/译林/北师大/冀教/牛津/苏教/岳麓/教科/上海）
  - 其他（名言/注释等）剔除

产出（rawfile/exam_sentences/）：
  <tag>.txt  每行一条：`类型\t英文\t中文\t出处`（\t 分隔，按 真题 在前 教材 在后）
  <tag>.idx  每 PAGE_SIZE(20) 条一页：`起点字节,区间字节长度`
  all.txt / all.idx  全部常考例文（不分考纲）

tag 取 8 类考纲：zk gk cet4 cet6 ky ielts toefl gre（词条按 ECDICT 考纲标签归属，一条例文可属多个 tag）。
"""

import csv
import io
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from gen_dict_v5 import load_a, normalize_key, key_clean

RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
OUT_DIR = os.path.join(RAW, 'exam_sentences')
DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'
EXAM_TAGS = ['zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts', 'toefl', 'gre']
PAGE_SIZE = 20

JIAOCAI_KEYS = ['人教', '外研', '译林', '北师大', '冀教', '牛津', '苏教', '岳麓', '教科', '上海', '沪教']
MARK_RE = re.compile(r'（[^（）]{1,24}）')


def nk(s):
    return normalize_key(key_clean(s))


def mark_kind(m):
    """出处标注分类：真题 / 教材 / ''(其他)。"""
    if re.search(r'20\d\d', m):
        return '真题'
    for k in JIAOCAI_KEYS:
        if k in m:
            return '教材'
    return ''


def clean_field(s):
    s = str(s or '')
    s = s.replace('\t', ' ').replace('\r', ' ').replace('\n', ' ')
    while '  ' in s:
        s = s.replace('  ', ' ')
    return s.strip()


def main():
    a = load_a(os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin'))

    # ECDICT 考纲标签表（词 -> tag 集合）
    tagmap = {}
    with zipfile.ZipFile(DEFAULT_ZIP) as z:
        fobj = z.open('ECDICT-master/ecdict.csv')
        for row in csv.DictReader(io.TextIOWrapper(fobj, encoding='utf-8', errors='replace', newline='')):
            w = (row.get('word') or '').strip()
            ts = set((row.get('tag') or '').split()) & set(EXAM_TAGS)
            if ts and ' ' not in w:
                tagmap.setdefault(nk(w), set()).update(ts)

    # 收集带出处标注的例句条目
    entries = []   # (word, en, zh, mark, kind, tags)
    for r in a:
        w = r[0]
        ex, tr = (r[4] or '').strip(), (r[5] or '').strip()
        if not ex or not tr:
            continue
        marks = MARK_RE.findall(tr)
        if not marks:
            continue
        kinds = [mark_kind(m) for m in marks]
        # 只保留 真题/教材 类
        good = [(m, k) for m, k in zip(marks, kinds) if k]
        if not good:
            continue
        tags = tagmap.get(nk(w), set())
        entries.append((w, ex, tr, good, tags))

    print('A 库带出处标注例句条目：%d（其中带考纲标签 %d）'
          % (len(entries), sum(1 for e in entries if e[4])))

    # 按 类型 排序：真题在前
    def sort_key(e):
        kinds = [k for _, k in e[3]]
        is_zhenti = 0 if '真题' in kinds else 1
        return (is_zhenti, e[0].lower())

    entries.sort(key=sort_key)

    if not os.path.isdir(OUT_DIR):
        os.makedirs(OUT_DIR)

    def write_list(name, rows):
        """rows: [(kind, en, zh, mark)] -> 写 txt + idx，返回统计"""
        lines = []
        for kind, en, zh, mark in rows:
            lines.append('%s\t%s\t%s\t%s' % (kind, clean_field(en), clean_field(zh), clean_field(mark)))
        # 逐行字节偏移
        offs = []
        pos = 0
        for ln in lines:
            b = ln.encode('utf-8')
            offs.append((pos, len(b)))
            pos += len(b) + 1
        full = ''.join(l + '\n' for l in lines)
        with io.open(os.path.join(OUT_DIR, name + '.txt'), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(full)
        raw = full.encode('utf-8')
        idx_lines = []
        n = len(lines)
        for p in range(0, n, PAGE_SIZE):
            last = min(p + PAGE_SIZE, n) - 1
            s0 = offs[p][0]
            e_last = offs[last][0] + offs[last][1]
            idx_lines.append('%d,%d' % (s0, e_last - s0))
        idx_text = '\n'.join(idx_lines) + '\n'
        idx_bytes = idx_text.encode('utf-8')
        with open(os.path.join(OUT_DIR, name + '.idx'), 'wb') as fh:
            fh.write(idx_bytes)
        # 逐页自校验
        for pi, line in enumerate(idx_lines):
            s_s, l_s = line.split(',')
            chunk = raw[int(s_s):int(s_s) + int(l_s)].decode('utf-8')
            got = chunk.split('\n') if chunk else []
            exp = lines[pi * PAGE_SIZE: pi * PAGE_SIZE + PAGE_SIZE]
            assert got == exp, '%s 第 %d 页切片不一致' % (name, pi)
        return n, len(idx_lines), len(raw), len(idx_bytes)

    meta = []

    def first_zh(tr, mark):
        # 中文译文：去掉出处标注，取第一段
        t = str(tr or '')
        t = t.replace(mark, '')
        t = t.split('；')[0].strip()
        return t.strip('（）() ')

    # 全部常考例文
    all_rows = []
    for w, ex, tr, good, tags in entries:
        mark, kind = good[0]
        ex1 = ex.split('；')[0].strip() if '；' in ex else ex
        all_rows.append((kind, ex1, first_zh(tr, mark), mark))
    n, pages, tbytes, ibytes = write_list('all', all_rows)
    meta.append({'tag': 'all', 'count': n, 'pages': pages, 'bytes': tbytes, 'idxBytes': ibytes})
    print('  all   ：%d 条 / %d 页，txt %.1f KB，idx %d B（逐页切片自校验全过）'
          % (n, pages, tbytes / 1024.0, ibytes))

    # 按考纲分类
    for t in EXAM_TAGS:
        rows = []
        for w, ex, tr, good, tags in entries:
            if t not in tags:
                continue
            mark, kind = good[0]
            ex1 = ex.split('；')[0].strip() if '；' in ex else ex
            rows.append((kind, ex1, first_zh(tr, mark), mark))
        n, pages, tbytes, ibytes = write_list(t, rows)
        meta.append({'tag': t, 'count': n, 'pages': pages, 'bytes': tbytes, 'idxBytes': ibytes})
        print('  %-5s：%d 条 / %d 页，txt %.1f KB，idx %d B'
              % (t, n, pages, tbytes / 1024.0, ibytes))

    with io.open(os.path.join(ROOT, 'tools', 'exam_sentences_meta.json'), 'w', encoding='utf-8') as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)
    print('常考例文数据生成完成！')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
