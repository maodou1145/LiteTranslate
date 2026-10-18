#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
slim_page.py —— 页面瘦身（**只去注释、行首缩进、空行，不改任何语义**）

为什么需要它：
  Lite Wearable 的单页 JS 编译产物有体积闸门（46.6KB 建议线 / 约 55KB 黑屏线），
  而 ace-loader 几乎不做压缩 —— 源码里的注释、缩进、空行会被**原样**打进页面包。
  实测键盘页源码 35.7K 字符里 36% 是缩进与注释，去掉后体积掉 ~36%。

安全性：
  · JS 用「引号感知」的扫描器剥注释，字符串里的 "internal://app" 这类不会被误伤
  · 只做 line.strip()（去行首/行尾空白），**不合并行、不改标识符、不删代码**
  · HML 只剥 <!-- --> 注释（不动缩进：HML 的空格可能是文本内容）
  · 处理完会用 node --check 做语法校验

用法：
  python tools/slim_page.py <文件...>
"""
import os
import re
import subprocess
import sys
import tempfile

NODE = r"D:\Devceo Studio 6.1.1\DevEco Studio\tools\node\node.exe"


def strip_js(src):
    out = []
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        if c in "\"'`":
            q = c
            out.append(c)
            i += 1
            while i < n:
                if src[i] == "\\":
                    out.append(src[i:i + 2])
                    i += 2
                    continue
                out.append(src[i])
                if src[i] == q:
                    i += 1
                    break
                i += 1
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "/":
            j = src.find("\n", i)
            i = n if j < 0 else j
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "*":
            j = src.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        out.append(c)
        i += 1
    src = "".join(out)
    lines = []
    for line in src.split("\n"):
        s = line.strip()
        if s:
            lines.append(s)
        elif lines and lines[-1] != "":
            lines.append("")
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines) + "\n"


def strip_css(src):
    src = re.sub(r"/\*[\s\S]*?\*/", "", src)
    lines = []
    for line in src.split("\n"):
        s = line.strip()
        if s:
            lines.append(s)
    return "\n".join(lines) + "\n"


def strip_hml(src):
    src = re.sub(r"<!--[\s\S]*?-->", "", src)
    lines = [l for l in (x.rstrip() for x in src.split("\n")) if l.strip()]
    return "\n".join(lines) + "\n"


def check_js(path):
    """用 node 做一次语法校验（文件是 ES module，拷成 .mjs 再 --check）"""
    if not os.path.exists(NODE):
        print("  [skip] 找不到 node，跳过语法校验")
        return True
    tmp = tempfile.NamedTemporaryFile("w", suffix=".mjs", delete=False, encoding="utf-8", newline="\n")
    with open(path, encoding="utf-8") as f:
        tmp.write(f.read())
    tmp.close()
    r = subprocess.run([NODE, "--check", tmp.name], capture_output=True, text=True)
    os.unlink(tmp.name)
    if r.returncode != 0:
        print("  [FAIL] 语法校验不通过：")
        print("   ", (r.stderr or r.stdout).strip().split("\n")[0])
        return False
    return True


def main():
    paths = sys.argv[1:]
    if not paths:
        print(__doc__)
        return 1
    ok = True
    for p in paths:
        with open(p, encoding="utf-8") as f:
            src = f.read()
        ext = os.path.splitext(p)[1].lower()
        if ext == ".js":
            new = strip_js(src)
        elif ext == ".css":
            new = strip_css(src)
        elif ext == ".hml":
            new = strip_hml(src)
        else:
            print(f"  跳过 {p}（未知类型）")
            continue
        tmp = p + ".slim.tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(new)
        if ext == ".js" and not check_js(tmp):
            os.unlink(tmp)
            ok = False
            print(f"  {p}: 语法校验失败，**保留原文件**")
            continue
        os.replace(tmp, p)
        print(f"  {os.path.basename(p)}: {len(src)} → {len(new)} 字符 "
              f"（省 {100 * (1 - len(new) / max(len(src), 1)):.1f}%）")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
