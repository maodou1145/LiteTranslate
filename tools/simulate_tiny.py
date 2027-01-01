#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
simulate_tiny.py —— tiny-v3.0.1 离线 E2E 模拟（不构建、不依赖真机）。

模拟：页面注册与首页入口点击 -> 英文查词(A/B 精确) -> 中文反查候选一致性
      -> 4096B 读块限制 -> 联想/常用词/lemma 残留引用检查。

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

    print('== 3. 英文查词模拟（A 库 -> B 库精确）==')
    for w in ['apple', 'book', 'study', 'zebra', 'X-ray', 'due to']:
        k, v = lookup(EN, w)
        check(v is not None and v.startswith('A|'), 'A 库精确', w)
    for w in ['algorithm', 'biology', 'chemistry', 'download', 'network', 'software']:
        _, v = lookup_any(w)
        check(v is not None and v.startswith('A|'), 'A/B 联合命中(高频/考纲)', w)
    for w in ['xylylene', 'zecchino', 'zygomorphic', 'abracadabra']:
        k, v = lookup_any(w)
        check(not (k == normalize(w) and v is not None), '冷门词已剔除', w)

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
    lhits = []
    for dirpath, _, files in os.walk(JS):
        for fn in files:
            if not fn.endswith(('.js', '.hml', '.css')):
                continue
            p = os.path.join(dirpath, fn)
            txt = io.open(p, encoding='utf-8').read()
            for pat in ('lookupLemma', 'DICT_LEMMA_URI', 'lookupEnRaw(DICT_EN_URI, DICT_EN_B_URI, DICT_LEMMA_URI'):
                if pat in txt:
                    lhits.append((p, pat))
    check(not lhits, '源码无 lemma 残留', '%d 处' % len(lhits))
    check(not os.path.exists(os.path.join(RAW, 'word_forms')), 'word_forms 已删')
    check(not os.path.exists(os.path.join(RAW, 'common_words')), 'common_words 已删')
    check(not os.path.exists(os.path.join(RAW, 'lemma')), 'lemma 已删')

    print('== 7. CrabKeyboard v2.0.0-patch03 移植与 flash 词库 ==')
    flash_dir = os.path.join(RAW, 'pinyinDictV5_flash1001')
    check(os.path.isfile(os.path.join(flash_dir, 'key0.dat')), 'flash 词库已部署')
    check(not os.path.exists(os.path.join(RAW, 'pinyinDictV5_20260416')), '全量词库已移出')
    kb = {}
    for page in ('keyboard_circle', 'keyboard_rect'):
        base = os.path.join(JS, 'pages', page)
        js = io.open(os.path.join(base, 'keyboard.js'), encoding='utf-8').read()
        hml = io.open(os.path.join(base, 'keyboard.hml'), encoding='utf-8').read()
        kb[page] = js
        for pat in ("pinyinDictV5_flash1001", 'showPopup', 'moveType', 'cursorSteady',
                    'LAST_CFG', 'parseAllowTypes', "crown.on(this, 'text')", 'swState',
                    'Math.ceil(cw*30-1e-6)/30', 'targetPage:\'/pages/search_word/search_word\''):
            check(pat in js, '键盘定制/新版标记', page.replace('keyboard_', '') + ':' + pat)
        for pat in ('class="popup"', 'ref="py"', 'ref="shear"'):
            check(pat in hml, '键盘新版 HML', page.replace('keyboard_', '') + ':' + pat)
    check('const numOfLists=320/30;' in kb['keyboard_circle'] and
          'const numOfLists=370/30;' in kb['keyboard_rect'], '圆方屏行宽独立适配')
    check('(e.globalY-205)/60' in kb['keyboard_circle'] and
          '(e.globalY-230)/60' in kb['keyboard_rect'], '圆方屏触摸坐标独立适配')
    check('this.move(466,100)' in kb['keyboard_circle'] and
          'this.move(408,100)' in kb['keyboard_rect'], '圆方屏键盘切换位移独立适配')
    lk = io.open(os.path.join(JS, 'common', 'keyboard', 'lookupDictV5.js'), encoding='utf-8').read()
    check('readWhole' in lk and '4096' in lk, '词典读取器保留 4096 分块修复')

    print('\n模拟结果：%d 通过 / %d 失败' % (ok, fail))
    return 0 if fail == 0 else 1


if __name__ == '__main__':
    raise SystemExit(main())
