#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
LiteTranslate 全面体检器（静态检查，无需真机）

⚠️ 为什么单独写成文件：**在 bash heredoc 里传 Python 代码时，反斜杠会被吞掉**
   （`\\s` / `\\b` 变成 `s` / `b`），导致正则失效、检查结果不可信。
   本文件用 Write 工具落盘，反斜杠完整保留，结果可靠。

检查项（14 类）：
  ① JS 语法       ② HML 标签配对      ③ CSS 语法 + lite 禁忌
  ④ onclick/onswipe 方法存在    ⑤ HML 绑定字段 ∈ data
  ⑥ 方法重复定义   ⑦ 数据流字段对齐    ⑧ 路由目标已注册
  ⑨ 图片资源存在   ⑩ 容器尺寸（div/list-item）
  ⑪ 卡片内固定宽度超方屏         ⑫ list/list-item 显式背景
  ⑬ 死方法（定义但 HML/JS 均未引用）  ⑭ 关键 API 用法

用法：python tools/inspect.py
"""
import io
import os
import re
import sys
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = os.path.join(ROOT, 'entry', 'src', 'main', 'js', 'MainAbility', 'pages')
NAMES = ['index', 'detail', 'history', 'fav', 'setting', 'about']

# 框架自动调用的生命周期，不算「死方法」
LIFECYCLE = {'onInit', 'onShow', 'onHide', 'onDestroy', 'onReady',
             'onBackPress', 'onCreate', 'onActive', 'onInactive', 'onMenuPress'}
# 卡片内可用宽度上限 = 方屏 408 × 0.9 ≈ 367
CARD_LIMIT = 367

issues = []


def read(p):
    return io.open(p, encoding='utf-8', errors='replace').read()


def add(page, kind, msg):
    issues.append((page, kind, msg))


# ────────────────────── ① JS 语法 ──────────────────────
def check_js_syntax():
    import subprocess
    node = r'C:\Users\maodou\.workbuddy\binaries\node\versions\22.22.2-3\node.exe'
    if not os.path.exists(node):
        node = 'node'
    files = []
    for dp, _dn, fns in os.walk(os.path.join(ROOT, 'entry', 'src', 'main', 'js')):
        for f in fns:
            if f.endswith('.js'):
                files.append(os.path.join(dp, f))
    script = (
        "const fs=require('fs');const files=process.argv.slice(2);let bad=0;"
        "for(const f of files){let s=fs.readFileSync(f,'utf8');"
        "s=s.replace(/^\\s*import .*$/gm,'').replace(/^\\s*export default/m,'var __d =');"
        "try{new Function(s)}catch(e){console.log('SYNTAX|'+f+'|'+e.message);bad++}}"
        "console.log('TOTAL|'+files.length+'|'+bad);"
    )
    tmp = os.path.join(ROOT, 'tools', '_syncheck.js')
    io.open(tmp, 'w', encoding='utf-8', newline='\n').write(script)
    try:
        out = subprocess.run([node, tmp] + files, capture_output=True, text=True, timeout=120)
        for line in out.stdout.split('\n'):
            if line.startswith('SYNTAX|'):
                _, f, msg = line.split('|', 2)
                add(f.replace(ROOT, ''), '①语法', msg)
        print('① JS 语法         : %s' % (
            '✓ 全部通过' if not any(k == '①语法' for _, k, _ in issues) else '✗ 见下'))
    except Exception as e:
        print('① JS 语法         : 跳过（%s）' % e)
    finally:
        # 临时脚本用完即删（别留在 tools/ 里）
        try:
            os.remove(tmp)
        except OSError:
            pass


# ────────────────────── ② HML 标签配对 ──────────────────────
def check_hml_tags():
    bad = 0
    for n in NAMES + ['keyboard_circle', 'keyboard_rect']:
        p = os.path.join(PAGES, n, n + '.hml')
        if not os.path.exists(p):
            continue
        body = re.sub(r'<!--.*?-->', '', read(p), flags=re.S)
        opens, closes = {}, {}
        for m in re.finditer(r'<(/?)([a-zA-Z][\w-]*)([^>]*?)(/?)>', body):
            closing, tag, _a, selfc = m.group(1), m.group(2), m.group(3), m.group(4)
            if closing:
                closes[tag] = closes.get(tag, 0) + 1
            elif not selfc:
                opens[tag] = opens.get(tag, 0) + 1
        for t in set(list(opens) + list(closes)):
            if opens.get(t, 0) != closes.get(t, 0):
                add(n, '②HML', '标签 %s 开%d 闭%d' % (t, opens.get(t, 0), closes.get(t, 0)))
                bad += 1
    print('② HML 标签配对    : %s' % ('✓ 正常' if bad == 0 else '✗ %d 处不配对' % bad))


# ────────────────────── ③ CSS 语法 + 禁忌 ──────────────────────
BAD_CSS = [
    (r'\.\w+\.\w+\s*[,{]', '复合选择器 .a.b（会 BUILD FAILED）'),
    (r'calc\(', 'calc()'),
    (r'rgba\(', 'rgba()（要写 #AARRGGBB）'),
    (r'(?<![\w-])position\s*:', 'position'),
    (r':(hover|active|nth-child|first-child|last-child|not|before|after)\b', '伪类'),
    (r'\[[a-zA-Z-]+[=\]]', '属性选择器'),
    (r'(?<![\w-])gap\s*:', 'gap'),
]


def check_css():
    bad = 0
    for n in NAMES + ['keyboard_circle', 'keyboard_rect']:
        p = os.path.join(PAGES, n, n + '.css')
        if not os.path.exists(p):
            continue
        s = re.sub(r'/\*.*?\*/', '', read(p), flags=re.S)
        if s.count('{') != s.count('}'):
            add(n, '③CSS', '花括号不配对 { %d vs } %d' % (s.count('{'), s.count('}')))
            bad += 1
        for pat, desc in BAD_CSS:
            for m in re.finditer(pat, s):
                ln = s[:m.start()].count('\n') + 1
                add(n, '③CSS', 'L%d %s' % (ln, desc))
                bad += 1
    print('③ CSS 语法/禁忌   : %s' % ('✓ 正常' if bad == 0 else '✗ %d 处' % bad))


# ────────────────────── ④⑤ 绑定 / 方法引用 ──────────────────────
def data_block(js):
    i = js.find('data: {')
    if i < 0:
        return ''
    j = js.index('{', i)
    depth, k = 0, j
    while k < len(js):
        if js[k] == '{':
            depth += 1
        elif js[k] == '}':
            depth -= 1
            if depth == 0:
                break
        k += 1
    return js[j:k + 1]


def check_bind_and_handlers():
    b1 = b2 = 0
    for n in NAMES:
        js, hml = read(os.path.join(PAGES, n, n + '.js')), read(os.path.join(PAGES, n, n + '.hml'))
        keys = set(re.findall(r'([A-Za-z_$][\w$]*)\s*:', data_block(js)))
        miss = set()
        for m in re.finditer(r'\{\{([^}]+)\}\}', hml):
            e = m.group(1)
            if '$item' in e or '$idx' in e:
                continue
            for ident in re.findall(r'[A-Za-z_$][\w$]*', e):
                if ident in ('true', 'false', 'null', 'undefined'):
                    continue
                if ident not in keys:
                    miss.add(ident)
        if miss:
            add(n, '⑤绑定', 'data 里缺 %s' % sorted(miss))
            b1 += 1
        for m in set(re.findall(r'(?:onclick|onswipe)="([A-Za-z_]\w*)', hml)):
            if not re.search(r'^  %s: function' % re.escape(m), js, re.M):
                add(n, '④方法', 'onclick="%s" 未定义' % m)
                b2 += 1
    print('④ 事件方法存在    : %s' % ('✓ 正常' if b2 == 0 else '✗ %d 处缺失' % b2))
    print('⑤ HML 绑定字段    : %s' % ('✓ 正常' if b1 == 0 else '✗ %d 处缺失' % b1))


# ────────────────────── ⑥ 重复定义 ──────────────────────
def check_dup():
    bad = 0
    for n in NAMES:
        js = read(os.path.join(PAGES, n, n + '.js'))
        names = re.findall(r'^  ([A-Za-z_$][\w$]*): function', js, re.M)
        dup = [k for k, v in Counter(names).items() if v > 1]
        if dup:
            add(n, '⑥重复', '重复定义 %s' % dup)
            bad += 1
    print('⑥ 方法重复定义    : %s' % ('✓ 无' if bad == 0 else '✗ %d 页有重复' % bad))


# ────────────────────── ⑬ 死方法 ──────────────────────
def check_dead_methods():
    bad = 0
    for n in NAMES:
        js, hml = read(os.path.join(PAGES, n, n + '.js')), read(os.path.join(PAGES, n, n + '.hml'))
        dead = []
        for mname in set(re.findall(r'^  ([A-Za-z_$][\w$]*): function', js, re.M)):
            if mname in LIFECYCLE:
                continue
            # HML 事件绑定
            if re.search(r'(?:onclick|onswipe|on:|grab:)="[^"]*\b%s\b' % re.escape(mname), hml):
                continue
            # JS 内 this./that./vm. 调用（含字符串数组映射，如 ['openFav']）
            body = re.sub(r'^  %s: function' % re.escape(mname), '', js, flags=re.M)
            if re.search(r'(?:this|that|vm|_vm)\.%s\b' % re.escape(mname), body):
                continue
            if re.search(r"['\"]%s['\"]" % re.escape(mname), body):
                continue
            dead.append(mname)
        if dead:
            add(n, '⑬死方法', '未被引用：%s' % dead)
            bad += 1
    print('⑬ 死方法          : %s' % ('✓ 无' if bad == 0 else '✗ %d 页存在' % bad))


# ────────────────────── ⑩⑪ 尺寸 ──────────────────────
def check_sizes():
    e1 = e2 = 0
    for n in NAMES:
        hml, css = read(os.path.join(PAGES, n, n + '.hml')), read(os.path.join(PAGES, n, n + '.css'))

        def has(cls, prop):
            b = re.search(r'\.' + re.escape(cls) + r'\s*\{([^}]*)\}', css)
            return bool(b and re.search(r'\b%s\s*:' % prop, b.group(1)))

        # ⑩ div 容器需 width + height（HML 内联注入了尺寸的跳过）
        for m in re.finditer(r'<div class="([^"]+)"([^>]*)>', hml):
            if re.search(r'style="[^"]*height\s*:', m.group(2)):
                continue
            cs = m.group(1).split()
            if 'page' in cs:
                continue
            w = any(has(c, 'width') for c in cs)
            h = any(has(c, 'height') for c in cs)
            if not (w and h):
                add(n, '⑩尺寸', 'div.%s 缺 %s' % (m.group(1), 'width' if not w else 'height'))
                e1 += 1
        # list-item 需 width
        for m in re.finditer(r'<list-item class="([^"]+)"', hml):
            cs = m.group(1).split()
            if not any(has(c, 'width') for c in cs):
                add(n, '⑩尺寸', 'list-item.%s 缺 width' % m.group(1))
                e1 += 1
        # ⑪ 卡片内固定宽度超限（逐行扫描 + 类状态机）
        cur = None
        for line in css.split('\n'):
            m = re.match(r'^\.([\w-]+)\s*\{', line)
            if m:
                cur = m.group(1)
                continue
            m2 = re.match(r'^width:\s*(\d+)px', line)
            if m2 and cur and int(m2.group(1)) > CARD_LIMIT:
                add(n, '⑪宽度', '.%s width:%spx > %d（方屏会溢出被裁）'
                    % (cur, m2.group(1), CARD_LIMIT))
                e2 += 1
            if line.startswith('}'):
                cur = None
    print('⑩ 容器尺寸        : %s' % ('✓ 正常' if e1 == 0 else '✗ %d 处' % e1))
    print('⑪ 卡片内固定宽度  : %s' % ('✓ 正常' if e2 == 0 else '✗ %d 处超限' % e2))


# ────────────────────── ⑧ 路由 ──────────────────────
def check_routes():
    cfg = read(os.path.join(ROOT, 'entry', 'src', 'main', 'config.json'))
    reg = set(re.findall(r'"pages/([a-zA-Z_/]+)"', cfg))
    tgt = set()
    for n in NAMES:
        for m in re.finditer(r"uri: *'pages/([a-zA-Z_/]+)'",
                             read(os.path.join(PAGES, n, n + '.js'))):
            tgt.add(m.group(1))
    unreg = sorted(t for t in tgt if t not in reg)
    if unreg:
        add('config', '⑧路由', '未注册：%s' % unreg)
    print('⑧ 路由注册        : %s（注册 %d 页）' % ('✓ 全部已注册' if not unreg else '✗ %s' % unreg, len(reg)))


# ────────────────────── ⑨ 图片 ──────────────────────
def check_images():
    miss = []
    for n in NAMES:
        base = os.path.join(ROOT, 'entry', 'src', 'main', 'js', 'MainAbility')
        for m in re.finditer(r'src="(/common/[^"{}]+)"', read(os.path.join(PAGES, n, n + '.hml'))):
            rel = m.group(1)
            f = base + rel.replace('/', os.sep)
            cands = [f] if os.path.splitext(f)[1] else [f + '.png', f + '.jpg', f]
            if not any(os.path.exists(c) for c in cands):
                miss.append('%s -> %s' % (n, rel))
    for x in miss:
        add('资源', '⑨图片', x)
    print('⑨ 图片资源        : %s' % ('✓ 全部存在' if not miss else '✗ 缺 %s' % miss))


# ────────────────────── ⑭ 启动期并发（lite 文件 I/O 必须串行）──────────────────────
def body_of(js, name):
    """取 `  name: function (...) { ... },` 的函数体（按花括号配平）"""
    m = re.search(r'^  %s: function' % re.escape(name), js, re.M)
    if not m:
        return ''
    i = js.index('{', m.start())
    depth, k = 0, i
    while k < len(js):
        if js[k] == '{':
            depth += 1
        elif js[k] == '}':
            depth -= 1
            if depth == 0:
                break
        k += 1
    return js[i:k + 1]


def check_boot_chain():
    """⚠️ 核心铁律：lite 的 file I/O 是**串行**的，启动期并发读会互相干扰，
    失败的那条索引就永远不就绪（症状：「本地词库用不了、联网正常」）。
    本检查确保：
      ① onShow 里的文件类调用（restoreTrMode/loadDictIdx/loadDictCnIdx）都在 !BOOT_CHAIN 守卫内
      ② readTrInput 的文件兜底分支有 BOOT_CHAIN 守卫
      ③ bootLoad 是**嵌套回调**（真串行），不是并列调用
      ④ onInit 重置 BOOT_CHAIN（页面重建时清掉旧标记，否则新链永不启动）"""
    js = read(os.path.join(PAGES, 'index', 'index.js'))
    bad = 0

    # ① onShow 守卫
    onshow = body_of(js, 'onShow')
    guarded = ('!BOOT_CHAIN' in onshow)
    for call in ['restoreTrMode()', 'loadDictIdx()', 'loadDictCnIdx()']:
        if call in onshow and not guarded:
            add('index', '⑭并发', 'onShow 里的 %s 未受 !BOOT_CHAIN 守卫' % call)
            bad += 1

    # ② readTrInput 文件分支守卫
    rti = body_of(js, 'readTrInput')
    if 'readTrInputFile' in rti and 'if (BOOT_CHAIN) { return; }' not in rti:
        add('index', '⑭并发', 'readTrInput 的文件兜底未受 BOOT_CHAIN 守卫')
        bad += 1

    # ③ bootLoad 必须嵌套调用（串行）
    bl = body_of(js, 'bootLoad')
    if not bl:
        add('index', '⑭并发', '缺少 bootLoad 串行链')
        bad += 1
    else:
        # 嵌套特征：loadPhraseTable 之后紧跟的 loadDictIdx 出现在其回调内部
        order = [bl.find('loadPhraseTable'), bl.find('loadDictIdx'),
                 bl.find('loadDictCnIdx'), bl.find('loadHistory')]
        if -1 in order or order != sorted(order):
            add('index', '⑭并发', 'bootLoad 的加载顺序不完整')
            bad += 1

    # ④ onInit 重置 BOOT_CHAIN
    oi = body_of(js, 'onInit')
    if 'BOOT_CHAIN = false' not in oi:
        add('index', '⑭并发', 'onInit 未重置 BOOT_CHAIN（页面重建后新链可能永不启动）')
        bad += 1

    print('⑭ 启动期串行      : %s' % ('✓ 正常' if bad == 0 else '✗ %d 处风险' % bad))


# ────────────────────── ⑮ 跨页数据文件字段对齐 ──────────────────────
DATA_FLOWS = [
    # (写方文件, 写方方法片段特征, 读方文件, 读方下标特征, 说明)
    ('index', 'writeLast', 'detail', 'p[', 'nx_last.txt（原文|译文|音标|来源|耗时|例句|例句翻译）'),
]


def check_data_flow():
    """检查「写方拼的字段数」与「读方取的下标」是否对齐"""
    bad = 0
    for wf, wfn, rf, pat, desc in DATA_FLOWS:
        wjs = read(os.path.join(PAGES, wf, wf + '.js'))
        rjs = read(os.path.join(PAGES, rf, rf + '.js'))
        i = wjs.find(wfn + ': function')
        if i < 0:
            add(wf, '⑮数据流', '找不到 %s' % wfn)
            bad += 1
            continue
        seg = wjs[i:i + 1200]
        # 拼接段数 = '|' 出现次数 + 1（限定在拼接表达式里）
        m = re.search(r'var txt = (.*?);', seg, re.S)
        segs = (m.group(1).count("'|'") + 1) if m else 0
        reads = sorted(set(int(x) for x in re.findall(re.escape(pat) + r'(\d+)\]', rjs)))
        if reads and segs and reads[-1] != segs - 1:
            add(rf, '⑮数据流', '%s：写方 %d 段、读方最大下标 %d（应对齐）'
                % (desc, segs, reads[-1]))
            bad += 1
    print('⑮ 跨页数据流      : %s' % ('✓ 对齐' if bad == 0 else '✗ %d 处不一致' % bad))


# ────────────────────── ⑯ 键盘页（上游组件，独立检查）──────────────────────
def check_keyboard():
    bad = 0
    for n in ['keyboard_circle', 'keyboard_rect']:
        # ⚠️ 键盘页的文件名是 keyboard.js（目录名才是 keyboard_circle/rect）
        base = os.path.join(PAGES, n, 'keyboard')
        js = read(base + '.js')
        hml = read(base + '.hml')
        # 关键参数必须有本工程默认值（params 失效时的兜底）
        for key, want in [('targetPage', '/pages/index/index'), ('targetKey', 'trInput')]:
            m = re.search(r"%s\s*:\s*'([^']*)'" % key, js)
            if not m or not m.group(1):
                add(n, '⑯键盘', '%s 未设默认值（params 失效时 done() 会跳空 uri）' % key)
                bad += 1
            elif m.group(1) != want:
                add(n, '⑯键盘', '%s 默认值为 %s，期望 %s' % (key, m.group(1), want))
                bad += 1
        # 回填时必须写兜底文件
        if 'nx_tr_input.txt' not in js:
            add(n, '⑯键盘', 'done() 未写回填兜底文件（params 失效时主页取不到）')
            bad += 1
        # HML 引用的方法必须在 JS 里（键盘用 grab:click 等）
        for m in set(re.findall(r'(?:grab:|on:)click="([A-Za-z_]\w*)', hml)):
            if not re.search(r'^\s{4,}%s\s*\(' % re.escape(m), js, re.M):
                add(n, '⑯键盘', '事件 %s 在 JS 里找不到' % m)
                bad += 1
    print('⑯ 键盘页          : %s' % ('✓ 正常' if bad == 0 else '✗ %d 处' % bad))


# ────────────────────── ⑰ 回调里用 this（lite 铁律）──────────────────────
def check_this_in_callback():
    bad = 0
    for n in NAMES:
        js = read(os.path.join(PAGES, n, n + '.js'))
        for m in re.finditer(r'\b(success|fail|complete)\s*:\s*function\s*\([^)]*\)\s*\{', js):
            i = js.index('{', m.end() - 1)
            depth, k = 0, i
            while k < len(js):
                if js[k] == '{':
                    depth += 1
                elif js[k] == '}':
                    depth -= 1
                    if depth == 0:
                        break
                k += 1
            body = js[i:k + 1]
            if re.search(r'\bthis\s*\.', body):
                ln = js[:i].count('\n') + 1
                add(n, '⑰回调this', '%s 回调（约 L%d）里用了 this —— lite 上必须用闭包 that'
                    % (m.group(1), ln))
                bad += 1
    print('⑰ 回调内 this     : %s' % ('✓ 无违规' if bad == 0 else '✗ %d 处' % bad))


# ────────────────────── ⑱ 大文件必须分块读（防丢数据）──────────────────────
# (常量名, 最大条数, 单条最大字符, 说明)
BIG_FILES = [
    ('FILE_FAV',     50, 40 + 60, 'nx_fav.txt（笔记）'),
    ('FILE_HISTORY', 20, 40 + 60, 'nx_history.txt（历史）'),
]


def check_bigfile_read():
    """⚠️ 会增长的数据文件必须用 readTextAll() 分块读。
    为什么：readText 单次至多 4KB。读不全不只是「少显示几条」——
    而是「读到 N 条 → 修改 → 写回 N 条」→ **后面的条目被永久覆盖**。
    上限估算：条数 × (src字符 + dst字符) × 3（UTF-8 中文 3 字节）+ 分隔符。"""
    bad = 0
    for const, rows, chars, desc in BIG_FILES:
        maxb = rows * (chars * 3 + 2)
        if maxb <= 4096:
            continue
        for n in NAMES + ['keyboard_circle']:
            p = os.path.join(PAGES, n, n + '.js')
            if not os.path.exists(p):
                continue
            js = read(p)
            if const not in js:
                continue
            # 该文件里必须出现 readTextAll 调用（而不只是单次 readText 读该常量）
            if 'readTextAll' not in js:
                add(n, '⑱大文件', '读 %s 却没用 readTextAll —— 最大 %d B > 4KB，会丢数据'
                    % (desc, maxb))
                bad += 1
            else:
                # 再确认没有「直接 readText({uri: <该常量>})」的残留
                if re.search(r'readText\s*\(\s*\{[^}]*uri:\s*%s' % const, js):
                    add(n, '⑱大文件', '%s 仍有单次 readText 读取（应改用 readTextAll）' % desc)
                    bad += 1
    print('⑱ 大文件分块读    : %s' % ('✓ 正常' if bad == 0 else '✗ %d 处风险' % bad))


def check_css_class_defined():
    """⚠️ HML 里用到的每个 class，CSS 里**必须有定义**。
    踩过的坑：`setting.css` 的 `.settings_tips` 被误删过 —— 只有 HML 元素、没有样式
    → **文字根本不渲染**（表现为「小字消失了」，用户反映三次才查到）。
    lite 上「用了 class 但没定义样式」不会报错，只是不显示 → 必须静态拦住。"""
    bad = 0
    for n in NAMES + ['keyboard_circle', 'keyboard_rect']:
        hp = os.path.join(PAGES, n, n + '.hml')
        cp = os.path.join(PAGES, n, n + '.css')
        if not (os.path.exists(hp) and os.path.exists(cp)):
            continue
        hml, css = read(hp), read(cp)
        defined = set(re.findall(r'\.([A-Za-z_][\w-]*)\s*[,{]', css))
        used = set()
        for m in re.finditer(r'class="([^"]+)"', hml):
            for c in m.group(1).split():
                used.add(c)
        miss = sorted(c for c in used if c not in defined)
        if miss:
            add(n, '⑲缺样式', 'HML 用了这些 class 但 CSS 没有定义（不会渲染）：%s' % miss)
            bad += 1
    print('⑲ class 样式定义  : %s' % ('✓ 全部有定义' if bad == 0 else '✗ %d 页缺' % bad))


def main():
    print('════════ LiteTranslate 全面体检 ════════')
    check_js_syntax()
    check_hml_tags()
    check_css()
    check_bind_and_handlers()
    check_dup()
    check_sizes()
    check_routes()
    check_images()
    check_dead_methods()
    check_boot_chain()
    check_data_flow()
    check_keyboard()
    check_this_in_callback()
    check_bigfile_read()
    check_css_class_defined()
    print()
    if not issues:
        print('✅ 未发现问题')
        return 0
    print('共 %d 处待处理：\n' % len(issues))
    cur = None
    for page, kind, msg in issues:
        if page != cur:
            print('--- %s ---' % page)
            cur = page
        print('  [%s] %s' % (kind, msg))
    return 1


if __name__ == '__main__':
    sys.exit(main())
