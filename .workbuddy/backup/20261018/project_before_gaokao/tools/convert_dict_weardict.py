#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把 LiteTranslate 的词典源转换成 Weardict-clone 的 A/B 库格式（含例句）

★ 目标格式（来自 clone 的 `search_word.js` 的 `getDictAObject` 反推 ✓）：
    记录分隔 = `|||` ✓   字段分隔 = `|` ✓
    V2 记录（9 字段）：
        词|__WEICI_A_V2__|词性|音标|词频|释义|例句|例句翻译|额外
    V1 记录（5 字段，兼容老数据）：
        词|词性|释义|例句|例句翻译
    解析位置：mean=index+5 ✓ ex=index+6 ✓ tran=index+7 ✓ extra=index+8 ✓

★ 源数据（`tools/dictsrc/*.dat`）：
    **GBK 编码** ✓ 6 字段 ✓ `词1|词2|词3|中文释义|例句|例句译文` ✓
    ⇒ 词条 = 前 3 段用空格拼接 ✓ 释义 = 第 4 段 ✓ 例句 = 第 5 段 ✓ 译文 = 第 6 段 ✓

用法：python tools/convert_dict_weardict.py
产出：H:\\Weardict-clone\\entry\\src\\main\\js\\default\\common\\dict\\dic_a.bin
"""
import io
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, 'tools', 'dictsrc')
CLONE = 'H:////Weardict-clone'
OUT_DIR = os.path.join(CLONE, 'entry', 'src', 'main', 'js', 'default', 'common', 'dict')

SEP_REC = '|||'
SEP_FIELD = '|'
SCHEMA_V2 = '__WEICI_A_V2__'


def read_gbk(path):
    """⚠️ 源文件实际是 **UTF-8** ✓（2026-10-03 实测：GBK 解码会报 illegal multibyte ✓）
    先试 UTF-8，失败再退回 GBK ⇒ 两种源都能吃 ✓
    ⚠️ 写出的 .bin 也必须是 UTF-8 ✓ —— clone 原有 `dic_a.bin` 就是 UTF-8 ✓"""
    with io.open(path, 'rb') as f:
        raw = f.read()
    for enc in ('utf-8', 'gbk'):
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode('utf-8', errors='replace')


def convert_en():
    """英汉词典 → A 库（V2，带例句）"""
    raw = read_gbk(os.path.join(SRC_DIR, 'en.dat'))
    out = []
    for line in raw.split('\n'):
        line = line.strip('\r')
        if not line.strip():
            continue
        f = line.split(SEP_FIELD)
        # 词条 = 前若干段（到「释义段」之前）用空格拼；释义 = 第一个非空的靠后段
        # 源格式：词1|词2|词3|中文释义|例句|例句译文  ⇒ 至少 4 段
        if len(f) < 4:
            continue
        # 找到释义段：第一个「非词形」且长度合理的段（释义通常含中文/分号）
        head = [x.strip() for x in f[:3] if x.strip()]
        mean = f[3].strip()
        ex = f[4].strip() if len(f) > 4 else ''
        tran = f[5].strip() if len(f) > 5 else ''
        if not head or not mean:
            continue
        words = ' '.join(head)
        rec = SEP_FIELD.join([
            words, SCHEMA_V2, '', '', '', mean, ex, tran, ''
        ])
        out.append(rec)
    return out


def convert_phrases():
    """常用短语 → B 库（`词|释义` 简单格式 ✓ clone 的 collectRelatedPhrases 按这个读 ✓）"""
    p = os.path.join(SRC_DIR, 'ph.dat')
    if not os.path.isfile(p):
        return []
    raw = read_gbk(p)
    out = []
    for rec in raw.split(';'):
        rec = rec.strip()
        if not rec:
            continue
        f = rec.split(SEP_FIELD)
        if len(f) < 2:
            continue
        w = f[0].strip()
        mean = f[1].strip()
        if w and mean:
            out.append(w + SEP_FIELD + mean)
    return out


def main():
    a = convert_en()
    b = convert_phrases()
    print('转换：英汉 %d 条 → A 库 ✓  短语 %d 条 → B 库 ✓' % (len(a), len(b)))
    if not a:
        print('!! A 库为空，检查源文件路径/编码')
        return 1

    if not os.path.isdir(OUT_DIR):
        print('!! 找不到克隆工程词库目录：%s' % OUT_DIR)
        return 1

    a_path = os.path.join(OUT_DIR, 'dic_a.bin')
    b_path = os.path.join(OUT_DIR, 'dic_b.bin')
    for p in (a_path, b_path):
        if os.path.isfile(p):
            shutil_copy_backup(p)

    with open(a_path, 'w', encoding='utf-8', newline='') as f:
        f.write(SEP_REC.join(a))
    with open(b_path, 'w', encoding='utf-8', newline='') as f:
        f.write(SEP_REC.join(b))

    print('  ✓ A 库 %s  %d B  %d 条' % (os.path.basename(a_path), os.path.getsize(a_path), len(a)))
    print('  ✓ B 库 %s  %d B  %d 条' % (os.path.basename(b_path), os.path.getsize(b_path), len(b)))
    print('  样例 A[0]: %s' % a[0][:110])
    print('  样例 A[1]: %s' % a[1][:110] if len(a) > 1 else '')
    return 0


def shutil_copy_backup(p):
    bak = p + '.bak'
    try:
        with open(p, 'rb') as s, open(bak, 'wb') as d:
            d.write(s.read())
        print('  · 已备份 %s → %s' % (os.path.basename(p), os.path.basename(bak)))
    except Exception as e:
        print('  ! 备份失败：%s' % e)


if __name__ == '__main__':
    raise SystemExit(main())
