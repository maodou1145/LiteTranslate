#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
LiteTranslate 代码体检：一次性扫出常见的 lite 陷阱与硬伤

检查项：
  A. JS 回调/内层函数里误用 this（lite 上会丢上下文）
  B. HML 里 {{xxx}} 引用的字段在 JS 的 data 里不存在
  C. HML 的 onclick 方法在 JS 里没有定义（或重复定义）
  D. CSS 里的 lite 禁忌：calc() / rgba() / position: / 伪类 / 百分比之外的坑
  E. HML 里 div 容器缺 width 或 height（缺一个整块可能不渲染）
  F. list / list-item 没有显式背景（页面底色非黑时会变黑块）
  G. 中文文案里的裸 '|'（会破坏一行一条的存储格式）

用法：python tools/check_code.py
"""
import io
import os
import re
import sys

PAGES_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                         'entry', 'src', 'main', 'js', 'MainAbility', 'pages')
PAGES = ['index', 'detail', 'history', 'fav', 'setting', 'about']
issues = []


def add(page, kind, msg):
    issues.append((page, kind, msg))


def read(path):
    return io.open(path, encoding='utf-8').read()


def check_a(page, js):
    """回调/内层函数里用了 this"""
    # 找出 function(){ ... } 里出现 this. 的片段（排除 'var that = this' 之后正常使用的场景）
    for m in re.finditer(r'function\s*\([^)]*\)\s*\{', js):
        start = m.end()
        depth = 1
        i = start
        while i < len(js) and depth:
            if js[i] == '{':
                depth += 1
            elif js[i] == '}':
                depth -= 1
            i += 1
        body = js[start:i]
        # 该函数体内出现 this. 且没见过局部绑定
        if re.search(r'\bthis\s*\.', body):
            # 常见合法情形：函数本身就是页面方法（顶层），已由下方 only-inner 过滤
            head = js[:m.start()]
            # 若这一层是 setTimeout/success/fail/回调里的，则危险
            tail = head.rstrip()[-40:]
            if re.search(r'(setTimeout|setInterval|success:|fail:|complete:|function\s*\(.*\)\s*\{)\s*$', tail) or \
               re.search(r'(success|fail|complete)\s*:\s*function', tail):
                add(page, 'A', '回调内直接用了 this（应改闭包 that）：…%s' % tail[-28:].replace('\n', ' '))


def check_b(page, hml, js):
    """HML 引用的 data 字段是否存在"""
    m = re.search(r'data:\s*\{', js)
    if not m:
        add(page, 'B', 'JS 里找不到 data 定义')
        return
    start = m.end()
    depth = 1
    i = start
    while i < len(js) and depth:
        if js[i] == '{':
            depth += 1
        elif js[i] == '}':
            depth -= 1
        i += 1
    data_body = js[start:i]
    # data 是扁平对象（无嵌套），宽松抓 key
    keys = set(re.findall(r'([A-Za-z_$][\w$]*)\s*:', data_body))
    for m2 in re.finditer(r'\{\{([^}]+)\}\}', hml):
        expr = m2.group(1)
        if '$item' in expr or '$idx' in expr:
            continue                      # for 循环里的局部变量，本就不在 data 中
        for ident in re.findall(r'[A-Za-z_$][\w$]*', expr):
            if ident in ('true', 'false', 'null', 'undefined'):
                continue
            if ident not in keys:
                add(page, 'B', 'HML 绑定 {{%s}} 里的 "%s" 不在 data 中' % (expr.strip()[:30], ident))
                break


def check_c(page, hml, js):
    """onclick 方法是否定义且唯一"""
    for name in sorted(set(re.findall(r'onclick="([A-Za-z_$][\w$]*)"', hml))):
        n = len(re.findall(r'^\s{2}%s:\s*function' % re.escape(name), js, re.M))
        if n == 0:
            add(page, 'C', 'onclick="%s" 但 JS 里没有这个方法' % name)
        elif n > 1:
            add(page, 'C', 'onclick="%s" 在 JS 里定义了 %d 次' % (name, n))


BAD_CSS = [
    # ★ 复合选择器 .a.b —— 实测报 00308018 BUILD FAILED（必须拆成独立类名）
    (r'\.[\w-]+\.[\w-]+\s*[,{]', '复合选择器 .a.b（lite 不支持，会 BUILD FAILED；改用独立类名）'),
    (r'calc\(', 'calc()（ACELite 不支持，会崩预览器）'),
    (r'rgba\(', 'rgba()（ACELite 不支持，要写 #AARRGGBB）'),
    (r'\bposition\s*:', 'position（lite 不支持）'),
    (r':(nth-child|first-child|last-child|hover|active|before|after|not)\b', '伪类/伪元素（lite 不支持，会 BUILD FAILED）'),
    (r'\bgap\s*:', 'gap（lite 支持不稳，改用 margin）'),
    # 注：list / list-item 上用 100% 是**原包验证过**的写法（滚动需要），故排除
    (r'(?<!100)%\s*[;}]', '百分比宽度（除 100% 全屏容器外，lite 不建议用）'),
]


def check_d(page, css):
    for pat, desc in BAD_CSS:
        for m in re.finditer(pat, css):
            line = css[:m.start()].count('\n') + 1
            if desc.startswith('百分比') and 'width: 100%' in css.split('\n')[line - 1]:
                continue
            add(page, 'D', 'CSS 第 %d 行：%s' % (line, desc))
            break


def check_e(page, hml, css):
    """div 容器宽高是否齐全（多 class 合并判断）"""
    for m in re.finditer(r'<div class="([^"]+)"([^>]*)>', hml):
        if re.search(r'style="[^"]*height\s*:', m.group(2)):
            continue                      # 尺寸由内联 style 注入（原包常见做法）
        classes = m.group(1).split()
        w = h = False
        for c in classes:
            b = re.search(r'\.' + re.escape(c) + r'\s*\{([^}]*)\}', css)
            if not b:
                continue
            if re.search(r'\bwidth\s*:', b.group(1)):
                w = True
            if re.search(r'\bheight\s*:', b.group(1)):
                h = True
        if 'page' in classes or 'bg-' in m.group(1):
            continue                      # .page / .bg-* 的尺寸由 HML style 注入
        if not (w and h):
            add(page, 'E', 'div.%s 缺 %s（缺一个可能整块不渲染）'
                % (m.group(1), ('width' if not w else '') + ('/height' if not h else '')))


def check_f(page, hml, css):
    """list-item 必须有**宽度**（作用同块容器，缺了整块不渲染）；
    且 list / list-item 要有显式背景（页面底色非黑时会变黑块）"""
    for m in re.finditer(r'<list-item class="([^"]+)"', hml):
        classes = m.group(1).split()
        w = False
        for c in classes:
            b = re.search(r'\.' + re.escape(c) + r'\s*\{([^}]*)\}', css)
            if b and re.search(r'\bwidth\s*:', b.group(1)):
                w = True
        if not w:
            add(page, 'F', '<list-item class="%s"> 没给 width（list-item 缺宽度会整块不渲染）'
                % m.group(1))
    for m in re.finditer(r'<list class="([^"]+)"', hml):
        classes = m.group(1).split()
        ok = False
        for c in classes:
            b = re.search(r'\.' + re.escape(c) + r'\s*\{([^}]*)\}', css)
            if b and re.search(r'background(-color)?\s*:', b.group(1)):
                ok = True
        if not ok:
            add(page, 'F', '<list class="%s"> 没写显式背景（默认黑底）' % m.group(1))


def check_h(page, css):
    """卡片内元素写死 px 宽度是否超出「方屏卡片可用宽度」(408×0.9≈367)。
    用逐行扫描（按类名找块）而不是整段正则 —— 后者在本项目上会漏报。"""
    LIMIT = 367
    cur = None
    for i, line in enumerate(css.split('\n'), 1):
        m = re.match(r'^\.([\w-]+)\s*\{', line)
        if m:
            cur = m.group(1)
            continue
        m2 = re.match(r'^width://s*(//d+)px', line)
        if m2 and cur and int(m2.group(1)) > LIMIT:
            add(page, 'H', '.%s 写死 width: %spx（方屏卡片仅 367px，会溢出被裁 → 改百分比）'
                % (cur, m2.group(1)))
        if line.startswith('}'):
            cur = None


def check_g(page, hml, js):
    """中文文案里出现裸 | 会破坏存储格式（这里只查明显的）"""
    for m in re.finditer(r'value="([^"]*\|[^"]*)"', hml):
        add(page, 'G', 'HML 文案含裸竖线：%s' % m.group(1)[:30])


def main():
    for page in PAGES:
        base = os.path.join(PAGES_DIR, page, page)
        if not os.path.exists(base + '.js'):
            continue
        js = read(base + '.js')
        hml = read(base + '.hml')
        css = read(base + '.css')
        check_a(page, js)
        check_b(page, hml, js)
        check_c(page, hml, js)
        check_d(page, css)
        check_e(page, hml, css)
        check_f(page, hml, css)
        check_g(page, hml, js)
        check_h(page, css)

    if not issues:
        print('✅ 未发现明显问题')
        return 0
    print('发现 %d 处可疑点：\n' % len(issues))
    cur = None
    for page, kind, msg in issues:
        if page != cur:
            print('--- %s ---' % page)
            cur = page
        print('  [%s] %s' % (kind, msg))
    return 1


if __name__ == '__main__':
    sys.exit(main())
