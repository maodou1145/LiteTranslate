#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_dict.py —— 生成 LiteTranslate 的离线英汉词库

数据来源：
  · 词频排序：COCA_20000.txt（mahavivo/english-wordlists，经 jsDelivr 取）
  · 音标 + 多义项释义：有道词典 jsonapi 的 ec（英汉）词典，只取所需字段

输出：
  entry/src/main/resources/rawfile/dict.txt
  格式：一行一条「单词|音标|释义」，**按单词 ASCII 升序**（页面里靠二分查找）
  释义用**双空格**分隔多个义项（与 pages/index/index.js 的 joinSenses 约定一致）

用法：
  python tools/gen_dict.py            # 目标 2000 词
  python tools/gen_dict.py 3000       # 目标 3000 词
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(ROOT, "entry", "src", "main", "resources", "rawfile")
CACHE = os.path.join(ROOT, "tools", ".dict_cache.json")
OUT_TXT = os.path.join(RAW_DIR, "dict.txt")

COCA_URL = "https://cdn.jsdelivr.net/gh/mahavivo/english-wordlists@master/COCA_20000.txt"
YD = "https://dict.youdao.com/jsonapi?q="
YD_EC = '&dicts=%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ec%22%5D%5D%7D'

TARGET = int(sys.argv[1]) if len(sys.argv) > 1 else 2000
MAX_SENSE = 16          # 单条义项最大字数
MAX_SENSES = 3          # 最多保留义项数
MAX_MEANING = 52        # 释义整体最大字数
WORKERS = 8
UA = {"User-Agent": "Mozilla/5.0 (LiteTranslate dict builder)"}

# 义项里出现这些标记 → 说明是专名（人名/地名）而非词义，直接丢弃
DROP_TAGS = ("【名】", "【地】", "【医】", "人名", "地名", "姓氏", "缩写")

# 不收录的粗俗/敏感词
BLOCK = {
    "fuck", "fucking", "shit", "bitch", "ass", "damn", "dick", "piss",
    "cunt", "whore", "slut", "bastard", "crap", "cock", "pussy", "nigger",
}


def fetch(url, retry=3):
    for i in range(retry):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=15) as r:
                return r.read().decode("utf-8", "replace")
        except Exception:
            if i == retry - 1:
                return None
            time.sleep(0.6 * (i + 1))
    return None


def load_words():
    """取词频降序的前 N 个纯字母小写词（去重、去敏感词）"""
    txt = None
    if os.path.exists(CACHE) and os.path.getsize(CACHE) > 100:
        pass
    raw = fetch(COCA_URL)
    if raw is None:
        raise SystemExit("词频表下载失败")
    seen = []
    mark = set()
    for line in raw.splitlines():
        w = line.strip().lower()
        if not re.fullmatch(r"[a-z]{2,}", w):
            continue
        if w in mark or w in BLOCK:
            continue
        mark.add(w)
        seen.append(w)
    return seen


def clean_meaning(s):
    """去掉括号补充说明、折叠空白，避免把「双空格」义项分隔符搞坏"""
    s = re.sub(r"[（(][^）)]*[）)]", "", s)
    s = s.replace("\u3000", " ").replace("\u00a0", " ")
    s = re.sub(r"\s+", " ", s).strip()
    s = s.strip("；;，,。. ")
    return s


def parse(word, data):
    """有道 ec 响应 → (音标, 释义)"""
    try:
        d = json.loads(data)
    except Exception:
        return None
    w = (d.get("ec") or {}).get("word") or []
    if not w:
        return None
    w = w[0]
    phone = (w.get("ukphone") or w.get("usphone") or "").strip()
    senses = []
    for trs in (w.get("trs") or []):
        tr = trs.get("tr") or []
        if not tr:
            continue
        items = (tr[0].get("l") or {}).get("i") or []
        s = ""
        for el in items:
            if isinstance(el, str):
                s += el
            elif isinstance(el, dict) and el.get("#text"):
                s += str(el["#text"])
        if not s or "人名" in s or "地名" in s:
            continue
        seg = clean_meaning(s.split("；")[0])
        if not seg:
            continue
        if any(t in seg for t in DROP_TAGS):
            continue
        seg = seg[:MAX_SENSE]
        if seg not in senses:
            senses.append(seg)
        if len(senses) >= MAX_SENSES:
            break
    if not senses:
        return None
    meaning = "  ".join(senses)[:MAX_MEANING]
    return phone, meaning


def one(word):
    txt = fetch(YD + urllib.parse.quote(word) + YD_EC)
    if not txt:
        return word, None
    r = parse(word, txt)
    if not r:
        return word, None
    return word, r


def main():
    words = load_words()
    # 只取「目标条数 × 1.3」个候选，够补上失败名额即可，不必把 2 万词全抓一遍
    words = words[:int(TARGET * 1.3)]
    print(f"候选词 {len(words)} 个，目标 {TARGET} 条")

    cache = {}
    if os.path.exists(CACHE):
        try:
            with open(CACHE, encoding="utf-8") as f:
                cache = json.load(f)
            print(f"复用缓存 {len(cache)} 条")
        except Exception:
            cache = {}

    todo = [w for w in words if w not in cache]
    got = 0
    if todo:
        with ThreadPoolExecutor(max_workers=WORKERS) as ex:
            for word, r in ex.map(one, todo):
                if r:
                    cache[word] = {"p": r[0], "m": r[1]}
                    got += 1
                else:
                    cache[word] = None
                done = got
                if done % 100 == 0 and done:
                    print(f"  已成功 {done} 条 …")
                    with open(CACHE, "w", encoding="utf-8") as f:
                        json.dump(cache, f, ensure_ascii=False)
        with open(CACHE, "w", encoding="utf-8") as f:
            json.dump(cache, f, ensure_ascii=False)

    ok = [w for w in words if cache.get(w)]
    print(f"可用词条 {len(ok)} 条（失败 {len(words) - len(ok)}）")

    picked = ok[:TARGET]
    lines = []
    skipped = 0
    for w in sorted(picked):
        c = cache[w]
        phone = c["p"] or ""
        phone = f"/{phone}/" if phone else ""
        # 二次过滤：专名义项（缓存里可能已经存了旧结果，这里统一再筛一遍）
        senses = [s for s in c["m"].split("  ") if s and not any(t in s for t in DROP_TAGS)]
        if not senses:
            skipped += 1
            continue
        meaning = "  ".join(senses)[:MAX_MEANING]
        meaning = meaning.replace("|", " ").replace("\n", " ")
        lines.append(f"{w}|{phone}|{meaning}")
    if skipped:
        print(f"  过滤掉专名词条 {skipped} 条")

    os.makedirs(RAW_DIR, exist_ok=True)
    with open(OUT_TXT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")

    size = os.path.getsize(OUT_TXT)
    print(f"写入 {OUT_TXT}")
    print(f"  词条 {len(lines)} 条 / {size} B = {size/1024:.1f} KB")
    avg = size / max(len(lines), 1)
    print(f"  平均 {avg:.0f} B/条")
    some = [lines[0], lines[len(lines)//2], lines[-1]]
    for s in some:
        print("  样例:", s)

    # 同步重建稀疏索引 dict.idx —— 页面查词靠它按需读，改了词库必须一起重建
    print()
    try:
        import sys as _sys
        _argv = _sys.argv
        _sys.argv = [_argv[0]]      # 清掉「5000」这类参数，别被 idx 生成器当成文件名
        try:
            import gen_dict_idx
            gen_dict_idx.main()
        finally:
            _sys.argv = _argv
    except Exception as e:
        print("  [WARN] 生成 dict.idx 失败：%s" % e)


if __name__ == "__main__":
    main()
