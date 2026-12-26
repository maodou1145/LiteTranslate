#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_dict_v5.py —— 把「维克多高考词库」转成 devdemo 的 lookupDictV5 索引树。

★ 引擎来源：kqakqakqa/hmlitewearable_devdemo 的 lookupDictV5.js
  （本工程读取器：entry/src/main/js/default/common/dictv5.js）

输出：
  entry/src/main/resources/rawfile/dictv5/en/key<d>.dat + value<d>.dat
      —— 英→中主词库（A 库完整词条 + B 库短语合并），键为小写词形 + 归一化变体
  （中文反查树 dictv5/cn 由独立脚本 tools/gen_dict_cn.py 生成）

格式（严格对齐官方 demo，字节口径）：
  key<d>.dat   深度 d 各节点的「子条目块」，块间 \\x1e
  子条目 = <子字符> + to94(子节点块在 key<d+1>.dat 的起始字节) + \\x1f + to94(长度)
  叶子   = '_'  + to94(取值在 value<d>.dat 的起始字节)  + \\x1f + to94(长度)
  value<d>.dat 深度 d 各节点的取值，UTF-8 连续存放

值格式（'|' 分隔，字段内原始 '|' 已替换为全角 '｜'）：
  A 库  A|word|part|phonetic|mean|ex|tran|relWord1|relMean1|...
        （末尾成对存放「关联短语」，对齐旧 collectRelatedPhrases 的行为）
  B 库  B|word|mean|relWord1|relMean1|...   （关联短语最多 6 组）

三个踩过的坑（改生成器前先读）：
  1. position/length 是 **UTF-8 字节**，不是字符数
  2. key<d>.dat 的 d = 节点所在深度，差一层全部查不到
  3. 必须自底向上铺排，父条目才知道子块在下一层的区间

用法： python tools/gen_dict_v5.py
"""

import io
import os
import re
import sys
import argparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, 'tools', 'dictsrc_gaokao')
RAW_DIR = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
OUT_EN = os.path.join(RAW_DIR, 'dictv5', 'en')

SEP_ENTRY = '\x1e'
SEP_OFFLEN = '\x1f'
CH_START = 33
BASE = 94
A_SCHEMA_V2 = '__WEICI_A_V2__'
MAX_KEY_LEN = 32              # 超长短语不入树（否则前缀树深度失控、查词 I/O 暴增）



def to94(n):
    n = int(n)
    if n <= 0:
        return chr(CH_START)
    out = []
    while n > 0:
        out.append(chr(CH_START + (n % BASE)))
        n //= BASE
    return ''.join(reversed(out))


def from94(s):
    r = 0
    for c in s:
        r = r * BASE + (ord(c) - CH_START)
    return r


class Node(object):
    __slots__ = ('children', 'value')

    def __init__(self):
        self.children = {}
        self.value = None


def clean(s):
    """字段内不能出现 V5 分隔符 / 值分隔符 / 换行。"""
    s = str(s or '')
    s = s.replace(SEP_ENTRY, ' ').replace(SEP_OFFLEN, ' ')
    s = s.replace('|', '｜').replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
    return s.strip()


def clean_ex(s):
    """例句字段专用：保留 '\\n' 分行（show_word 按 \\n 英中交替展示），去掉其它危险字符。"""
    s = str(s or '')
    s = s.replace(SEP_ENTRY, ' ').replace(SEP_OFFLEN, ' ')
    s = s.replace('|', '｜').replace('\r', '\n').replace('\t', ' ')
    lines = []
    for ln in s.split('\n'):
        ln = ln.strip()
        while '  ' in ln:
            ln = ln.replace('  ', ' ')
        if ln:
            lines.append(ln)
    return '\n'.join(lines)


def key_clean(s):
    """键：小写 + 去掉 V5 分隔符；非 BMP 字符（JS 会拆成两半）直接丢弃。"""
    out = []
    for c in str(s).lower():
        if c in (SEP_ENTRY, SEP_OFFLEN, '|') or ord(c) > 0xFFFF:
            continue
        out.append(c)
    return ''.join(out)


def normalize_key(s):
    """大小写 / 连字符 / 撇号 / 空格变体归一化（xray <-> X-ray <-> x ray）。"""
    out = []
    for c in s:
        if c not in ('-', "'", '’', ' ', '\u3000'):
            out.append(c)
    return ''.join(out)


def read_utf8(path):
    with io.open(path, 'rb') as f:
        return f.read().decode('utf-8', errors='replace')


def parse_flat(path, field_count):
    """dic_a.bin / dic_b.bin 是扁平的 '|' 分隔数组，记录之间无额外分隔符。"""
    parts = read_utf8(path).split('|')
    out = []
    i = 0
    n = len(parts)
    while i + field_count <= n:
        rec = parts[i:i + field_count]
        i += field_count
        if rec[0]:
            out.append(rec)
    return out


def load_a(path):
    """兼容 5 字段与 V2 9 字段。统一输出 7 元：word/part/phonetic/mean/ex/tran/extra"""
    out = []
    parts = read_utf8(path).split('|')
    i = 0
    n = len(parts)
    while i < n:
        if not parts[i]:
            i += 1
            continue
        if parts[i + 1:i + 2] == [A_SCHEMA_V2]:
            rec = parts[i:i + 9]
            i += 9
            if len(rec) < 9:
                break
            out.append((rec[0], rec[2], rec[3], rec[5], rec[6], rec[7], rec[8]))
        else:
            rec = parts[i:i + 5]
            i += 5
            if len(rec) < 5:
                break
            mean = rec[2]
            phonetic = ''
            m = re.match(r'^\[([^\]]{1,60})\]', mean)
            if m:
                phonetic = '[' + m.group(1) + ']'
            out.append((rec[0], rec[1], phonetic, mean, rec[3], rec[4], ''))
    return out


def phonetic_from_mean(mean):
    m = re.match(r'^\[([^\]]{1,60})\]', mean)
    return '[' + m.group(1) + ']' if m else ''


def build(pairs):
    root = Node()
    for k, v in pairs:
        node = root
        for ch in k:
            nx = node.children.get(ch)
            if nx is None:
                nx = Node()
                node.children[ch] = nx
            node = nx
        if node.value is None:
            node.value = v
    return root


def emit(root, outdir):
    """自底向上铺排 V5 索引树（复制自旧工程 tools/gen_dict_v5.py，已真机验证）。"""
    if not os.path.isdir(outdir):
        os.makedirs(outdir)
    # ⚠️ 不再删除旧 .dat：一次删几十个会被 WorkBuddy 的 safe-delete 拦（>50 文件阈值），
    #    异常直接把生成脚本打断。改成直接覆盖同名文件；层数变少时残留的旧层不会被 lookup 读到。

    levels = [[root]]
    while True:
        d = len(levels) - 1
        nxt = []
        for node in levels[d]:
            for ch in sorted(node.children.keys()):
                nxt.append(node.children[ch])
        if not nxt or len(levels) > 64:
            break
        levels.append(nxt)
    maxd = len(levels) - 1

    vbuf, vpos = {}, {}
    all_vals = []
    for d in range(maxd + 1):
        buf, pos, m = [], 0, {}
        for node in levels[d]:
            if node.value is not None:
                # ⚠️ 值已由 build_en 逐字段 clean 过并用 ASCII '|' 拼好，
                #    这里**不能再 clean 一次**，否则字段分隔符会被换成全角 '｜'，页面 split('|') 全废。
                raw = node.value.encode('utf-8')
                m[id(node)] = (pos, len(raw))
                buf.append(raw)
                pos += len(raw)
                all_vals.append(len(raw))
        vbuf[d] = b''.join(buf)
        vpos[d] = m

    block = {d: {} for d in range(maxd + 1)}
    all_blocks = []
    for d in range(maxd, -1, -1):
        cur = 0
        for node in levels[d]:
            parts = []
            for ch in sorted(node.children.keys()):
                child = node.children[ch]
                cb = block[d + 1].get(id(child)) if (d + 1) in block else None
                off, ln = (cb[0], cb[1]) if cb else (0, 0)
                parts.append(ch + to94(off) + SEP_OFFLEN + to94(ln))
            if node.value is not None:
                vp = vpos[d].get(id(node))
                parts.append('_' + to94(vp[0]) + SEP_OFFLEN + to94(vp[1]))
            size = len(SEP_ENTRY.join(parts).encode('utf-8'))
            block[d][id(node)] = (cur, size)
            all_blocks.append(size)
            cur += size + 1
    stats = []
    for d in range(maxd + 1):
        blocks = []
        for node in levels[d]:
            parts = []
            for ch in sorted(node.children.keys()):
                child = node.children[ch]
                cb = block[d + 1].get(id(child)) if (d + 1) in block else None
                off, ln = (cb[0], cb[1]) if cb else (0, 0)
                parts.append(ch + to94(off) + SEP_OFFLEN + to94(ln))
            if node.value is not None:
                vp = vpos[d].get(id(node))
                parts.append('_' + to94(vp[0]) + SEP_OFFLEN + to94(vp[1]))
            blocks.append(SEP_ENTRY.join(parts))
        kb = SEP_ENTRY.join(blocks).encode('utf-8')
        with open(os.path.join(outdir, 'key%d.dat' % d), 'wb') as f:
            f.write(kb)
        if vbuf[d]:
            with open(os.path.join(outdir, 'value%d.dat' % d), 'wb') as f:
                f.write(vbuf[d])
        stats.append((d, len(blocks), len(kb), len(vbuf[d])))
    return stats, (max(all_blocks) if all_blocks else 0), (max(all_vals) if all_vals else 0)


def build_en():
    a = load_a(os.path.join(SRC_DIR, 'dic_a.bin'))
    b = parse_flat(os.path.join(SRC_DIR, 'dic_b.bin'), 2)
    print('数据源：A 库 %d 条 / B 库 %d 条' % (len(a), len(b)))

    def collect_related(rows, idx, word_of, mean_of, w0):
        """紧随其后的以 '词 ' / "词'" 开头的词条（旧 collectRelatedPhrases 等价）。"""
        rel = []
        j = idx + 1
        while j < len(rows) and len(rel) < 12:
            nw = word_of(rows[j])
            lw = nw.lower()
            if lw.startswith(w0 + ' ') or lw.startswith(w0 + "'"):
                rel.extend([clean(nw), clean(mean_of(rows[j]))])
                j += 1
            else:
                break
        return rel

    examples_map = {}
    ep = os.path.join(ROOT, 'tools', 'examples_map.json')
    if os.path.isfile(ep):
        import json as _json
        with io.open(ep, encoding='utf-8') as fh:
            examples_map = _json.load(fh)
        print('例句映射：%d 词' % len(examples_map))

    def ex_split(s):
        """A 库多句用全角 '；' 拼接 -> 改成 '\\n' 分行（show_word 按行英中交替展示）。"""
        t = clean_ex(s)
        segs = [x.strip() for x in t.replace('；', '\n').split('\n') if x.strip()]
        return '\n'.join(segs[:2])

    pairs = []
    a_fill_ex = 0
    for i, r in enumerate(a):
        w, part, phonetic, mean, ex, tran = r[0], r[1], r[2], r[3], r[4], r[5]
        if not phonetic:
            phonetic = phonetic_from_mean(mean)
        # ★ dic_b 实际是 dic_a 的「词+释义」简版（同样 11070 条、同样顺序），
        #   不是另一套短语库 ⇒ 关联短语必须按 **A 库顺序** 算，否则归一化合并后全丢。
        rel = collect_related(a, i, lambda x: x[0], lambda x: x[3], w.lower())
        ex_s, tr_s = ex_split(ex), ex_split(tran)
        if not ex_s:
            exobj = examples_map.get(normalize_key(key_clean(w)))
            if exobj:
                ex_s = clean_ex(exobj.get('en', ''))
                tr_s = clean_ex(exobj.get('zh', ''))
                if ex_s:
                    a_fill_ex += 1
        val = '|'.join(['A', clean(w), clean(part), clean(phonetic),
                        clean(mean), ex_s, tr_s] + rel)
        pairs.append((normalize_key(key_clean(w)), val))
    print('A 库补例句 %d 条（原无例句从 examples_map 补）' % a_fill_ex)

    # B 库只补 A 库没有的键；其余被归一化合并（先到先得，A 库完整词条优先）
    for i, rec in enumerate(b):
        w, mean = rec[0], rec[1]
        rel = collect_related(b, i, lambda x: x[0], lambda x: x[1], w.lower())
        val = '|'.join(['B', clean(w), clean(mean)] + rel[:12])
        pairs.append((normalize_key(key_clean(w)), val))

    # ★ 键一律归一化（查询端同样归一化）⇒ xray / X-ray / x ray 共用一个键，
    #   不必再额外插变体键（那样会重复存一份完整取值，白涨几百 KB）。
    #   同键冲突时先到先得（A 库在前，优先完整词条）。
    uniq = {}
    skipped = 0
    for k, v in pairs:
        if not k or len(k) > MAX_KEY_LEN:
            skipped += 1
            continue
        if k not in uniq:
            uniq[k] = v
    print('V5 en 键：%d（超长跳过 %d，同归一化键合并 %d）'
          % (len(uniq), skipped, len(pairs) - skipped - len(uniq)))
    return list(uniq.items()), a, b


def main():
    ap = argparse.ArgumentParser()
    args = ap.parse_args()

    pairs, a, b = build_en()
    st, max_block, max_val = emit(build(pairs), OUT_EN)
    tot_k = sum(x[2] for x in st)
    tot_v = sum(x[3] for x in st)
    k0 = os.path.getsize(os.path.join(OUT_EN, 'key0.dat'))
    print('V5 en：%d 层  key %.0f KB + value %.0f KB   key0=%d B  %s'
          % (len(st), tot_k / 1024.0, tot_v / 1024.0, k0,
             'OK' if k0 < 4096 else 'TOO BIG'))
    print('  最大节点块 %d B / 最大取值 %d B（readText 单次上限 4096 B）'
          % (max_block, max_val))
    # 校验：所有层文件都在；key0 必须能一次读全（<=4096）
    assert k0 < 4096, 'key0.dat 超过单次 readText 上限'
    assert max_block <= 4096, '存在超过 4096 B 的节点块，读取器需分块'
    assert max_val <= 4096, '存在超过 4096 B 的取值，读取器需分块'
    assert from94(to94(0)) == 0 and from94(to94(94)) == 94
    assert from94(to94(1234567)) == 1234567
    print('base94 互逆自测 OK')

    return 0


if __name__ == '__main__':
    raise SystemExit(main())
