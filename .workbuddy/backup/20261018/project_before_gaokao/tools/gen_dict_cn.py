#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_dict_cn.py —— 由 dict.txt 生成「中文 → 英文」反查表 rawfile/dict_cn.txt

【为什么需要】
原来「本地模式」只支持 **英→中**（对单词二分）和 **中→英的整句短语**（phrase.txt，150 条）。
用户输入单个中文词（如「鹅」）时无从下手，只能提示「切联网」。
所以把 dict.txt 每条释义里的**中文词**抽出来做倒排索引，就能支持中文查英文。

【输出格式】rawfile/dict_cn.txt
  一行一条：中文词|英文1,英文2,…
  · **按中文词升序**（与 JS 的字符串比较一致：中文都在 BMP，
    Python 的 code point 序 == JS 的 UTF-16 code unit 序）
  · 同一个中文词的多个英文合并到一行，用 ',' 连接（最多 MAX_EN 个）

【抽取规则】
  dict.txt 的释义形如：`v. 抛弃，遗弃  n. 放任，放纵`
  （义项之间用**双空格**分隔 —— 与 index.js 的 joinSenses 约定一致）
  1. 按双空格切成义项；
  2. 每个义项去掉开头的词性标记（n. / v. / vt. / adj. / adv. …）；
  3. 按 ，、,；; 切成一个个中文词；
  4. 过滤：长度 1~MAX_LEN、必须含中文字符、不含 ……（）<>[]|"' 数字串等噪声。

生成后会自动再跑一次 gen_dict_idx.py 产出 dict_cn.idx（查词按需读要用）。

用法：
  python tools/gen_dict_cn.py
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RAWFILE = os.path.join(ROOT, "entry", "src", "main", "resources", "rawfile")
SRC = os.path.join(RAWFILE, "dict.txt")
OUT = os.path.join(RAWFILE, "dict_cn.txt")

MAX_LEN = 6          # 中文词最大字符数（再长基本是短语，不适合单词反查）
MAX_EN = 6           # 同一中文词最多保留几个英文
MIN_EN_LEN = 2       # 英文单词最短长度

# 义项开头的词性标记，如 "n." "vt." "adj."
POS_RE = re.compile(r"^[A-Za-z]{1,5}\.\s*")
# 中文词里不允许出现的噪声字符（含全角引号/书名号等，释义里常见）
BAD_CHARS = set("…（）()<>[]|/\\\"'`~!@#$%^&*_=+{}:：？！。，,；;、·—－-“”‘’《》〈〉「」『』【】")
# 至少要有一个中文字
CJK_RE = re.compile(r"[\u4e00-\u9fff]")
SPLIT_RE = re.compile(r"[，,；;、]+")


def extract(meaning):
    """释义 → 该词条贡献的中文词列表"""
    out = []
    for sense in meaning.split("  "):
        sense = sense.strip()
        if not sense:
            continue
        sense = POS_RE.sub("", sense)          # 去词性
        for w in SPLIT_RE.split(sense):
            w = w.strip().strip("的")           # 去掉尾巴上的「的」
            if not w or len(w) > MAX_LEN:
                continue
            if not CJK_RE.search(w):
                continue
            if any(c in BAD_CHARS for c in w):
                continue
            if re.search(r"\d", w):
                continue
            out.append(w)
    return out


def main():
    if not os.path.exists(SRC):
        print("找不到 " + SRC)
        return 1

    cn2en = {}
    rows = 0
    with open(SRC, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line:
                continue
            parts = line.split("|")
            if len(parts) < 3:
                continue
            en = parts[0].strip()
            if len(en) < MIN_EN_LEN:
                continue
            rows += 1
            for cn in extract(parts[2]):
                s = cn2en.get(cn)
                if s is None:
                    s = set()
                    cn2en[cn] = s
                if len(s) < MAX_EN:
                    s.add(en)

    lines = []
    for cn in sorted(cn2en.keys()):
        ens = sorted(cn2en[cn])
        lines.append("%s|%s" % (cn, ",".join(ens)))

    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")

    size = os.path.getsize(OUT)
    print("读入词条 %d 条" % rows)
    print("生成 %s" % OUT)
    print("  中文词 %d 个 / %d B = %.1f KB" % (len(lines), size, size / 1024.0))
    sample = [lines[0], lines[len(lines) // 2], lines[-1]] if lines else []
    for s in sample:
        print("  样例:", s)

    # 顺手生成 dict_cn.idx（查词按需读要靠它）
    try:
        import gen_dict_idx
        gen_dict_idx.build("dict_cn.txt")
    except Exception as e:
        print("  [WARN] 生成 dict_cn.idx 失败：%s" % e)
    return 0


if __name__ == "__main__":
    sys.exit(main())
