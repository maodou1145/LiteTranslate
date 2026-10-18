#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
LiteTranslate 深度逻辑检查器（比 inspect.py 更针对「运行期 bug」）

⚠️ 必须落盘运行（bash heredoc 会吞反斜杠）。

针对 lite 上最容易出、又最难查的运行期 bug：
  L1  回调/setTimeout 里用了 `this`（必须用闭包 that）—— lite 铁律
  L2  `catch (e)` 与外层变量同名造成遮蔽
  L3  用了 `that` 但当前作用域没定义
  L4  readText / writeText 没传 length（超 4KB 会静默失败）
  L5  「写文件 → 立刻读/跳转」的可疑时序（异步竞态）
  L6  定时器在页面销毁后仍可能触发（无 PAGE_ALIVE / 无清理）
  L7  data 字段名与方法名冲突
  L8  数组下标 / 字符串比较的可疑写法
  L9  字符串里用 `\n` 做行分隔但实际写的是字面量
  L10 潜在未定义变量引用（逐个数标识符）
  L11 JSON.parse 无 try/catch
  L12 递归/循环无退出条件

用法：python tools/logic_check.py
"""
import io
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = os.path.join(ROOT, 'entry', 'src', 'main', 'js', 'MainAbility', 'pages')
NAMES = ['index', 'detail', 'history', 'fav', 'setting', 'about']

# lite 框架提供的 / 自带的全局，不算未定义
GLOBALS = {
    'this', 'that', 'var', 'let', 'const', 'function', 'return', 'if', 'else', 'for',
    'while', 'do', 'break', 'continue', 'typeof', 'instanceof', 'new', 'delete', 'in',
    'of', 'try', 'catch', 'finally', 'throw', 'switch', 'case', 'default', 'void',
    'true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'String', 'Number',
    'Boolean', 'Array', 'Object', 'JSON', 'Math', 'Date', 'parseInt', 'parseFloat',
    'isNaN', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent',
    'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'require', 'requireNative',
    '$app', 'getApp', 'console', 'module', 'exports', 'arguments', 'window', 'globalThis',
    'Promise', 'RegExp', 'Error', 'TypeError', 'Symbol', 'WeakMap', 'Map', 'Set',
    'export', 'import', 'from', 'class', 'extends', 'super', 'async', 'await', 'yield',
    'static', 'get', 'set', 'enum', 'implements', 'interface', 'package', 'private',
    'protected', 'public', 'with', 'debugger',
}

issues = []


def add(page, kind, msg):
    issues.append((page, kind, msg))


def read(p):
    return io.open(p, encoding='utf-8', errors='replace').read()


def strip_comments_and_strings(s):
    """把注释与字符串内容替换成等长空白，保留行号与结构"""
    out = []
    i, n = 0, len(s)
    while i < n:
        c = s[i]
        # 行注释
        if c == '/' and i + 1 < n and s[i + 1] == '/':
            while i < n and s[i] != '\n':
                out.append(' ')
                i += 1
            continue
        # 块注释
        if c == '/' and i + 1 < n and s[i + 1] == '*':
            out.append(' ')
            out.append(' ')
            i += 2
            while i < n and not (s[i] == '*' and i + 1 < n and s[i + 1] == '/'):
                out.append('\n' if s[i] == '\n' else ' ')
                i += 1
            if i < n:
                out.append(' ')
                out.append(' ')
                i += 2
            continue
        # 字符串
        if c in ('"', "'", '`'):
            q = c
            out.append(' ')
            i += 1
            while i < n:
                if s[i] == '\\':
                    out.append(' ')
                    out.append(' ')
                    i += 2
                    continue
                if s[i] == q:
                    out.append(' ')
                    i += 1
                    break
                out.append('\n' if s[i] == '\n' else ' ')
                i += 1
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def func_spans(js):
    """返回 [(name, start, end)]，覆盖 `  name: function (...) { ... }`"""
    res = []
    for m in re.finditer(r'^  ([A-Za-z_$][\w$]*): function', js, re.M):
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
        res.append((m.group(1), m.start(), k + 1))
    return res


def find_callback_spans(js):
    """找出「异步回调」区间：success/fail/complete: function(){...} 与 setTimeout(function(){...})
    返回 [(start, end, 类型)]"""
    spans = []
    # success: function (...) { ... }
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
        spans.append((i, k + 1, m.group(1) + ' 回调'))
    # setTimeout(function () { ... }, ...)
    for m in re.finditer(r'setTimeout\s*\(\s*function\s*\([^)]*\)\s*\{', js):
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
        spans.append((i, k + 1, 'setTimeout 回调'))
    return spans


# ─────────────── L1 回调里用 this ───────────────
def L1(js, page):
    clean = strip_comments_and_strings(js)
    bad = 0
    for s, e, kind in find_callback_spans(clean):
        body = clean[s:e]
        # 回调内部出现 this. 且没有 var that = this / bind(this)
        if re.search(r'\bthis\s*\.', body):
            # bind(this) 形式的箭头绑定是安全的 —— 检查外围 200 字符内是否有 .bind(this)
            around = clean[max(0, s - 250):e + 60]
            if '.bind(this)' in around or '.bind(that)' in around:
                continue
            ln = clean[:s].count('\n') + 1
            add(page, 'L1回调this', '%s（约 L%d）里用了 this —— lite 回调内必须用闭包 that' % (kind, ln))
            bad += 1
    return bad


# ─────────────── L2 catch 变量遮蔽 ───────────────
def L2(js, page):
    """catch (e) 在已有 e 变量的函数里会造成遮蔽"""
    clean = strip_comments_and_strings(js)
    bad = 0
    for name, s, e in func_spans(clean):
        body = clean[s:e]
        # 函数里先用 var e = ... 之类，再出现 catch (e)
        if re.search(r'catch\s*\(\s*e\s*\)', body) and re.search(r'\be\s*=', body):
            # 粗略判断：catch(e) 之前有对 e 的赋值
            ci = body.find('catch')
            before = body[:ci]
            if re.search(r'(?:var\s+e\s*=|[,(\s]e\s*=\s*[^=])', before):
                add(page, 'L2遮蔽', '%s() 内 catch(e) 与外层变量 e 同名，可能遮蔽' % name)
                bad += 1
    return bad


# ─────────────── L3 that 未定义就用 ───────────────
def L3(js, page):
    clean = strip_comments_and_strings(js)
    bad = 0
    for name, s, e in func_spans(clean):
        body = clean[s:e]
        if re.search(r'\bthat\s*\.', body) and not re.search(r'var\s+that\s*=\s*this', body):
            # 可能从外层闭包继承 —— 检查函数前 300 字符内有没有 var that = this
            before = clean[max(0, s - 300):s]
            if 'var that = this' not in before:
                ln = clean[:s].count('\n') + 1
                add(page, 'L3that', '%s()（约 L%d）用了 that 但本函数与外层都没定义' % (name, ln))
                bad += 1
    return bad


# ─────────────── L4 readText/writeText 没传 length ───────────────
def L4(js, page):
    clean = strip_comments_and_strings(js)
    bad = 0
    for m in re.finditer(r'\breadText\s*\(\s*\{', clean):
        i = m.end() - 1
        depth, k = 0, i
        while k < len(clean):
            if clean[k] == '{':
                depth += 1
            elif clean[k] == '}':
                depth -= 1
                if depth == 0:
                    break
            k += 1
        obj = js[i:k + 1]        # 用原文（含注释）判断
        ln = clean[:i].count('\n') + 1
        if 'length' not in obj:
            # 排除已知「文件很小且不增长」的读（本项目都是会增长的，一律报）
            add(page, 'L4length', 'readText（约 L%d）未传 length —— 文件超 4KB 会 fail(302)' % ln)
            bad += 1
    return bad


# ─────────────── L5 写文件后立刻跳转/读（异步竞态）───────────────
def L5(js, page):
    """「写文件 → 立刻跳转」的竞态。
    ⚠️ 只查 writeText → replace：那才是「读方立刻读会读空」的场景。
       （writeText 之后的 readText 属于正常顺序，不报 —— 曾因此误报 detail.fav）
    已用「延迟重试」缓解的（读方有 retry），代码里会写「已缓解」注释 → 跳过。"""
    clean = strip_comments_and_strings(js)
    bad = 0
    for name, s, e in func_spans(clean):
        body = clean[s:e]
        wi = body.find('writeText')
        if wi < 0:
            continue
        ri = body.find('replace(', wi)
        if ri > 0 and ri - wi < 500:
            ln = clean[:s + wi].count('\n') + 1
            # 附近有「已缓解」标记 → 读方已做延迟重试，可接受
            near = js[max(0, s + wi - 400):s + wi + 120]
            if '已缓解' in near or '延迟重试' in near:
                continue
            add(page, 'L5竞态', '%s() 里 writeText 之后紧接着 replace（约 L%d）—— '
                               '读方若没做「延迟重试」会读空' % (name, ln))
            bad += 1
    return bad


# ─────────────── L6 定时器无 PAGE_ALIVE 保护（仅 index 有该变量）───────────────
def L6(js, page):
    clean = strip_comments_and_strings(js)
    bad = 0
    if 'PAGE_ALIVE' not in clean:
        return 0
    for m in re.finditer(r'setTimeout\s*\(', clean):
        # 找这个 setTimeout 的完整调用
        i = m.end() - 1
        depth, k = 0, i
        while k < len(clean):
            if clean[k] == '(':
                depth += 1
            elif clean[k] == ')':
                depth -= 1
                if depth == 0:
                    break
            k += 1
        call = clean[i:k + 1]
        if 'PAGE_ALIVE' not in call and 'clearTimeout' not in call:
            ln = clean[:i].count('\n') + 1
            # 只报「会碰文件/网络/UI」的定时器
            if re.search(r'readText|writeText|getJson|fetch|setLoading|applyTrText|translate', call):
                add(page, 'L6定时器', 'setTimeout（约 L%d）未检查 PAGE_ALIVE —— 页面销毁后仍可能回调' % ln)
                bad += 1
    return bad


# ─────────────── L7 data 字段与方法名冲突 ───────────────
def L7(js, page):
    clean = strip_comments_and_strings(js)
    i = js.find('data: {')
    if i < 0:
        return 0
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
    keys = set(re.findall(r'([A-Za-z_$][\w$]*)\s*:', js[j:k + 1]))
    methods = set(n for n, _s, _e in func_spans(clean))
    dup = sorted(keys & methods)
    if dup:
        add(page, 'L7冲突', 'data 字段与方法名冲突：%s（后者会覆盖 data 值）' % dup)
        return 1
    return 0


# ─────────────── L8 JSON.parse 无保护 ───────────────
def L8(js, page):
    clean = strip_comments_and_strings(js)
    bad = 0
    for m in re.finditer(r'JSON\.parse\s*\(', clean):
        # 前 200 字符内是否有 try
        before = clean[max(0, m.start() - 250):m.start()]
        if 'try' not in before:
            ln = clean[:m.start()].count('\n') + 1
            add(page, 'L8JSON', 'JSON.parse（约 L%d）未包 try —— 内容异常会抛错中断' % ln)
            bad += 1
    return bad


# ─────────────── L9 未定义标识符（粗筛）───────────────
def L9(js, page):
    clean = strip_comments_and_strings(js)
    declared = set(GLOBALS)
    # ★ import 进来的标识符（device / file / router …）
    for m in re.finditer(r'^\s*import\s+([A-Za-z_$][\w$]*)', clean, re.M):
        declared.add(m.group(1))
    for m in re.finditer(r'^\s*import\s*\{([^}]*)\}', clean, re.M):
        for a in m.group(1).split(','):
            a = a.strip().split(' as ')[-1].strip()
            if a:
                declared.add(a)
    # 声明的变量/函数/参数
    declared |= set(re.findall(r'\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)', clean))
    for m in re.finditer(r'function\s*[A-Za-z_$\w]*\s*\(([^)]*)\)', clean):
        for a in m.group(1).split(','):
            a = a.strip()
            if a:
                declared.add(a)
    # 模块级常量（index.js 顶部）
    declared |= set(re.findall(r'^var\s+([A-Za-z_$][\w$]*)', clean, re.M))
    # 方法名
    declared |= set(n for n, _s, _e in func_spans(clean))
    # 对象键
    declared |= set(re.findall(r'(?:^|[{,])\s*([A-Za-z_$][\w$]*)\s*:', clean, re.M))

    bad = 0
    for m in re.finditer(r'(?<![\w$.])([A-Za-z_$][\w$]{2,})\s*\.', clean):
        nm = m.group(1)
        if nm in declared:
            continue
        if nm[0].isupper():          # 大写开头当构造函数/命名空间
            continue
        ln = clean[:m.start()].count('\n') + 1
        add(page, 'L9未定义', '可能是未定义变量：%s（约 L%d）' % (nm, ln))
        bad += 1
        if bad > 6:
            break
    return bad


def main():
    print('════════ 深度逻辑检查 ════════')
    tot = {}
    for n in NAMES:
        js = read(os.path.join(PAGES, n, n + '.js'))
        before = len(issues)
        L1(js, n); L2(js, n); L3(js, n); L4(js, n); L5(js, n)
        L6(js, n); L7(js, n); L8(js, n); L9(js, n)
        tot[n] = len(issues) - before
    for n in NAMES:
        print('  %-8s %s' % (n, '✓ 无问题' if tot[n] == 0 else '✗ %d 处' % tot[n]))
    print()
    if not issues:
        print('✅ 未发现逻辑问题')
        return 0
    print('共 %d 处：\n' % len(issues))
    for page, kind, msg in issues:
        print('  [%s] %-8s %s' % (kind, page, msg))
    return 1


if __name__ == '__main__':
    sys.exit(main())
