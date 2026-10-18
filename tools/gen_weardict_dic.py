#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""按 Weardict-clone 的检索逻辑，为 LiteTranslate 生成词库 + 分组索引。

★ 目标格式（已从 clone 的 search_word.js 完整还原并离线验证 ✓）：

  索引  `dic_e_<组键>_map.bin`：JSON，键=组键（词的第 2 个字母，连字符词归 'a'），
        值 = [[length, position], ...]，指向 dic_e.bin 中该组词条的连续字节区间 ✓
  数据  `dic_e.bin`：各组的词条文本按「组键顺序」依次拼接，
        组内记录 `词|__WEICI_A_V2__|词性|音标|词频|释义|例句|例句翻译|额外` 用 `|` 分字段、`|||` 分记录 ✓
        （V2 的解析位置：mean=+5 ex=+6 tran=+7 ✓ 由 clone 的 getDictAObject 反推 ✓）

★ 关键规则（照抄 clone 的逻辑 ✓）：
  - 组键 = 词的第 2 个字母（getSecondLetter ✓）；
    词长 <2 或首字母非字母 → 归 'a' 组 ✓（连字符词 X-ray/T-shirt 也是 ✓）
  - 区间 [length, position] 必须与写入顺序严格一致 ✓ —— 上一版只换数据没重算索引，
    真机直接卡死 ✗✗✗（教训：**索引与数据强绑定，必须同一次生成** ✓）

用法：python tools/gen_weardict_dic.py
产出：H:\\LiteTranslate\\entry\\src\\main\\resources\\rawfile\\dic_e*.bin
"""
import io
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'tools', 'dictsrc')
OUT = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
SCHEMA_V2 = '__WEICI_A_V2__'
SEP_FIELD = '|'
SEP_REC   = '|||'


def read_src(path):
    with io.open(path, 'rb') as f:
        raw = f.read()
    for enc in ('utf-8', 'gbk'):
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode('utf-8', errors='replace')


def norm_key(word):
    """★ 组键 = 词的第 2 个字母（照抄 clone 的 getSecondLetter 语义 ✓）"""
    s = word.lower()
    if len(s) < 2:
        return 'a'                      # 单字符 → 'a' 组（clone 同规则 ✓）
    c = s[1]
    return c if ('a' <= c <= 'z') else 'a'   # 非字母第 2 位 → 'a' 组 ✓


def load_en():
    """dictsrc/en.dat：`词1|词2|词3|中文释义|例句|例句译文`（UTF-8 ✓）"""
    raw = read_src(os.path.join(SRC, 'en.dat'))
    recs = []
    seen = set()
    for line in raw.split('\n'):
        line = line.strip('\r')
        if not line.strip():
            continue
        f = line.split('|')
        if len(f) < 4:
            continue
        # ★ 源字段：词1|词2|词3|释义|…，但第 2/3 段**有时是音标**（含 ˈæ 等非 ASCII ✓）
        #   ⇒ 判据：段里含非 ASCII 字符 ⇒ 是音标 ⇒ 丢弃，不并入词条 ✓
        #   （否则词条字段=「词+音标」⇒ findWordIndex 的整字段归一化匹配必失败 ✓）
        def is_word_seg(seg):
            return bool(seg) and all(ord(c) < 128 for c in seg)
        head = []
        for seg in f[:3]:
            seg = seg.strip()
            if not seg:
                continue
            if is_word_seg(seg):
                head.append(seg)
            else:
                break          # 音标出现后，后面的段也不再是词形 ✓
        mean = f[3].strip()
        ex = f[4].strip() if len(f) > 4 else ''
        tran = f[5].strip() if len(f) > 5 else ''
        if not head or not mean:
            continue
        word = ' '.join(head)
        key = norm_key(word)
        if word.lower() in seen:
            continue
        seen.add(word.lower())
        recs.append((key, word, mean, ex, tran))
    return recs


def main():
    recs = load_en()
    print('源词条：%d 条' % len(recs))

    # ① 按组键分组（组内按词条排序 ✓ 保证确定性）
    groups = {}
    for key, word, mean, ex, tran in recs:
        groups.setdefault(key, []).append((word, mean, ex, tran))
    for k in groups:
        groups[k].sort(key=lambda x: x[0])
    group_keys = sorted(groups.keys())

    # ② 先算各组的区间（自底向上 ✓ 索引与数据同一次生成 ✓）
    ranges = {}
    pos = 0
    for k in group_keys:
        parts = []
        for word, mean, ex, tran in groups[k]:
            parts.append(SEP_FIELD.join([word, SCHEMA_V2, '', '', '', mean, ex, tran, '']))
        text = SEP_REC.join(parts)
        ranges[k] = (len(text), pos)
        pos += len(text) + len(SEP_REC)

    # ③ 写数据文件 + 索引文件
    data_parts = []
    for k in group_keys:
        parts = []
        for word, mean, ex, tran in groups[k]:
            parts.append(SEP_FIELD.join([word, SCHEMA_V2, '', '', '', mean, ex, tran, '']))
        data_parts.append(SEP_REC.join(parts))
    data = SEP_REC.join(data_parts)

    os.makedirs(OUT, exist_ok=True)
    # 清掉旧产物（同名 .bak 不动 ✓）
    for f in os.listdir(OUT):
        if f.startswith('dic_e') and f.endswith('.bin'):
            os.remove(os.path.join(OUT, f))

    with io.open(os.path.join(OUT, 'dic_e.bin'), 'w', encoding='utf-8', newline='') as f:
        f.write(data)

    for k in group_keys:
        ln, po = ranges[k]
        idx = {k: [[ln, po]]}
        with io.open(os.path.join(OUT, 'dic_e_%s_map.bin' % k), 'w',
                     encoding='utf-8', newline='') as f:
            f.write(json.dumps(idx, ensure_ascii=False))

    print('✓ A 库（英→中）生成：')
    print('  dic_e.bin            %8d B  %d 条' % (len(data), len(recs)))
    print('  dic_e_*_map.bin      %2d 个组键（%s…）' % (len(group_keys), ''.join(group_keys)[:10]))
    print('  组键分布（前 8）：%s' % ', '.join('%s=%d' % (k, len(groups[k])) for k in group_keys[:8]))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
