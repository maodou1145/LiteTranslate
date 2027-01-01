#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
simulate_tiny.py —— tiny-v3.0.1 离线 E2E 模拟（不构建、不依赖真机）。

模拟：页面注册与首页入口点击 -> 英文查词(A/B/lemma) -> 中文反查候选一致性
      -> 4096B 读块限制 -> 联想/常用词残留引用检查。

用法： python tools/simulate_tiny.py
"""
import io
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_dict_v5 import lookup, cn_lookup, normalize

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'entry', 'src', 'main')
JS = os.path.join(MAIN, 'js', 'default')
RAW = os.path.join(MAIN, 'resources', 'rawfile')
EN = os.path.join(RAW, 'dictv5', 'en')
ENB = os.path.join(RAW, 'dictv5', 'en_b')
CN = os.path.join(RAW, 'dictv5', 'cn')
LEMMA = os.path.join(RAW, 'lemma')

ok = fail = 0


def check(cond, label, detail=''):
    global ok, fail
    if cond:
        ok += 1
        print('  OK   %s %s' % (label, detail))
    else:
        fail += 1
        print('  FAIL %s %s' % (label, detail))


def lookup_any(w):
    k, v = lookup(EN, w)
    if v is None:
        k, v = lookup(ENB, w)
    return k, v


def main():
    print('== 1. config.json 与页面文件 ==')
    cfg = json.load(io.open(os.path.join(MAIN, 'config.json'), encoding='utf-8'))
    pages = cfg['module']['js'][0]['pages']
    check(len(pages) == 9, '页面数=9', '实际 %d' % len(pages))
    check('pages/index/index' == pages[0], '首页为 index')
    for p in pages:
        base = os.path.join(JS, p)
        check(all(os.path.isfile(base + ext) for ext in ('.hml', '.js', '.css')),
              '页面三件套', p.replace('pages/', ''))

    print('== 2. 首页菜单点击模拟 ==')
    idx = io.open(os.path.join(JS, 'pages/index/index.js'), encoding='utf-8').read()
    menus = re.findall(r"\{ name: '([^']+)', icon: '([^']+)' \}", idx)
    uris = re.findall(r"'(pages/[a-z_]+/[a-z_]+)'", idx.split('var URIS =')[1].split('];')[0])
    check(len(menus) == len(uris) == 6, 'MENUS/URIS 对齐且为 6 项',
          '%d / %d' % (len(menus), len(uris)))
    for (name, _), uri in zip(menus, uris):
        check(uri in pages, '入口->已注册页面', '%s -> %s' % (name, uri))
    for _, icon in menus:
        rel = '/' + icon.lstrip('/')
        check(os.path.isfile(os.path.join(JS, 'common', rel.split('/common/')[-1])),
              '菜单图标', rel)

    print('== 3. 英文查词模拟（A 库 -> B 库 -> lemma）==')
    for w in ['apple', 'book', 'study', 'zebra', 'X-ray', 'due to']:
        k, v = lookup(EN, w)
        check(v is not None and v.startswith('A|'), 'A 库精确', w)
    for w in ['algorithm', 'biology', 'chemistry', 'download', 'network', 'software']:
        _, v = lookup_any(w)
        check(v is not None and v.startswith('A|'), 'A/B 联合命中(高频/考纲)', w)
    for w in ['xylylene', 'zecchino', 'zygomorphic', 'abracadabra']:
        k, v = lookup_any(w)
        check(not (k == normalize(w) and v is not None), '冷门词已剔除', w)
    for w in ['walked', 'studies', 'bigger']:
        _, v = lookup_any(w)
        # 走 lemma 桶：变形 -> 原形 -> 查完整词条
        h = 0
        nk = normalize(w)
        for c in nk:
            h = (h * 31 + ord(c)) & 255
        lp = os.path.join(LEMMA, 'b%d.txt' % h)
        root = ''
        if os.path.isfile(lp):
            for ln in io.open(lp, encoding='utf-8').read().split('\n'):
                if ln.startswith(nk + '='):
                    root = ln.split('=', 1)[1]
                    break
        _, rv = lookup_any(root) if root else (None, None)
        check(v is not None or rv is not None, 'lemma 还原查词', '%s -> %s' % (w, root or '(无)'))

    print('== 4. 中文反查候选一致性（无悬空英文词）==')
    dangling = []
    checked = 0
    for q in ['学校', '苹果', '朋友', '学习', '重要', '因为', '白天', '工作', '软件', '网络']:
        cands = cn_lookup(q)
        check(bool(cands), '中文反查命中', q)
        for cw in (cands or []):
            _, v = lookup_any(cw)
            if v is None:
                dangling.append((q, cw))
            checked += 1
    check(not dangling, '中文候选无悬空', '%d 个候选校验，悬空 %d' % (checked, len(dangling)))

    print('== 5. 4096B 单次读块限制 ==')
    big = []
    for fn in os.listdir(LEMMA):
        p = os.path.join(LEMMA, fn)
        if fn.startswith('b') and fn.endswith('.txt') and os.path.getsize(p) >= 4096:
            big.append((fn, os.path.getsize(p)))
    check(not big, 'lemma 整桶 < 4096B', '超限 %d 个' % len(big))
    for name, base in (('en', EN), ('en_b', ENB), ('cn', CN)):
        k0 = os.path.getsize(os.path.join(base, 'key0.dat'))
        check(k0 < 4096, 'V5 key0 < 4096B', '%s=%dB' % (name, k0))

    print('== 6. 已删功能残留检查 ==')
    hits = []
    for dirpath, _, files in os.walk(JS):
        for fn in files:
            if not fn.endswith(('.js', '.hml', '.css')):
                continue
            p = os.path.join(dirpath, fn)
            txt = io.open(p, encoding='utf-8').read()
            for pat in ('lookupForms', 'word_forms', 'common_words', 'pages/forms', 'formsWord', 'formsBack'):
                if pat in txt:
                    hits.append((p, pat))
    check(not hits, '源码无联想/常用词残留', '%d 处' % len(hits))
    check(not os.path.exists(os.path.join(RAW, 'word_forms')), 'word_forms 已删')
    check(not os.path.exists(os.path.join(RAW, 'common_words')), 'common_words 已删')

    print('\n模拟结果：%d 通过 / %d 失败' % (ok, fail))
    return 0 if fail == 0 else 1


if __name__ == '__main__':
    raise SystemExit(main())
