#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
为 rawfile 下的「行式资源」生成稀疏偏移索引 xxx.idx
（当前用于 dict.txt 英汉词库、dict_cn.txt 中文反查表）

【为什么需要它】
Lite Wearable 上 @system.file.readText 单次至多读 4KB（官方 length 默认 4096；
要读取的文件内容超过 4KB 会上报错误码 302）。大文件「整表分块读全」要几十次 I/O，
真机上要等一两秒才就绪 —— 表现为「第一次查词查不到、过一会才又出结果」。

改成「索引 + 按需读」后只要 **2 次** I/O：
  ① 读 xxx.idx（~2KB，1 块）→ 内存里得到采样点（行字节偏移 + 行首关键词）
  ② 二分采样点定位 → 只读目标那一段（≈1.5KB，1 块）→ 段内线性找

【分段方式：贪心按字节 + 自动调优，不按固定行数】
早期版本按「固定 16 行」取样，词库扩到 5000 后有两个隐患：
  · 行数多 → 索引本身膨胀，可能超 1 块；
  · 个别词条很长（多义项）→ 某些段远超预期，「读两段」会撞上 4KB 上限被截断。
所以改成**贪心按字节分段**，并**自动收小阈值**直到「两段 ≤ 4KB」。
运行时一次读**两段**（多读一段是为了覆盖 w 落在段边界时的前缀命中候选）。

【xxx.idx 格式】纯文本，UTF-8，\\n 分隔：
  第 1 行  : <源文件总字节数>|<总行数>|<采样点数>     ← 头，供运行时完整性自校验
  之后每行 : <该行在源文件中的字节偏移>|<该行首关键词>
  （关键词 = 该行 '|' 之前的部分）

⚠️ 采样点一律落在「行首」，所以 position 永远不会切在多字节 UTF-8 字符中间。
⚠️ 头里的「采样点数」让运行时能判断索引是否读完整（对不上就拒绝使用），
   避免拿到残缺索引后静默查错。

用法：
  python tools/gen_dict_idx.py                 # 默认处理 dict.txt
  python tools/gen_dict_idx.py dict_cn.txt     # 处理指定文件
"""
import os
import sys

# 每段目标字节数候选，从大到小试，直到「两段 ≤ SEG_TWO_SEG_LIMIT」
SEG_TARGETS = (1900, 1500, 1200, 900, 600, 400)
SEG_MIN_LINES = 4            # 每段至少这么多行，防止个别超长行把索引撑得过密
SEG_TWO_SEG_LIMIT = 4000     # 运行时读两段，必须给 readText 的 4096 留余量

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RAWFILE = os.path.join(ROOT, "entry", "src", "main", "resources", "rawfile")


def segment(raw, target):
    """把 raw 贪心切成每段 ≈target 字节；返回 (采样点, 单段最大字节, 最长行字节)"""
    samp = []
    seg_bytes = 0
    seg_lines = 0
    cur_off = 0
    cur_key = None
    seg_max = 0
    max_line = 0

    pos = 0
    n = len(raw)
    while pos < n:
        nl = raw.find(b"\n", pos)
        if nl < 0:
            nl = n
        line = raw[pos:nl]
        ln = (nl - pos) + 1
        if ln > max_line:
            max_line = ln

        if cur_key is None:
            cur_off = pos
            k = line.find(b"|")
            # ⚠️ 关键词**统一小写**：运行时查询会 toLowerCase，
            # 若索引里存原样（如 "AIDS"），排序键与比较键不一致 → 二分错位查不到。
            key = line[:k if k >= 0 else len(line)].decode("utf-8", "replace").strip().lower()
            cur_key = key if key else "\u0000"      # 占位，保证采样点不丢

        seg_bytes += ln
        seg_lines += 1
        if seg_bytes >= target and seg_lines >= SEG_MIN_LINES:
            samp.append((cur_off, cur_key))
            if seg_bytes > seg_max:
                seg_max = seg_bytes
            cur_key = None
            seg_bytes = 0
            seg_lines = 0
        pos = nl + 1

    if cur_key is not None:             # 最后一段也要有采样点（否则查不到尾部）
        samp.append((cur_off, cur_key))
        if seg_bytes > seg_max:
            seg_max = seg_bytes
    return samp, seg_max, max_line


def write_parts(out_path, data, part_max=4096):
    """把索引再切成**行边界**的分片 <out>0 / <out>1 / <out>2 …（每片 ≤ part_max 字节）。

    【为什么要分片（2026-10-03，参考开源版 Weardict 的做法）】
    开源版 Weardict 的索引是**按首字母分文件**的字节级二级索引
    （dic_a_<字母>_map.bin）—— 每个索引文件天然很小，**单块就能读完**。

    我们原来的 dict.idx 是单文件 13799 B → 运行时要分 4 块读，
    而分块读牵出三种真机隐患：position 越界、file.get 不可用、残缺内容被当成功。
    ⇒ 把索引切小（每片 ≤4096 B = readText 单次上限），运行时只需**一次** readText，
      从设计上绕开「多块读」这一整类坑。分片**按行边界**切，
      运行时按序拼接后与整块 dict.idx **逐字节相同**。

    ⚠️ 超过 part_max 的单行会自成一片（本词库最长行远小于 4096，不会触发）。
    ⚠️ 词库缩小时要删掉多余的旧分片，否则运行时会把旧数据也拼进来。
    """
    parts = []
    cur = b""
    pos = 0
    n = len(data)
    while pos < n:
        nl = data.find(b"\n", pos)
        end = n if nl < 0 else nl + 1          # 行含结尾 \n，拼回即逐字节还原
        line = data[pos:end]
        if cur and len(cur) + len(line) > part_max:
            parts.append(cur)
            cur = b""
        cur += line
        pos = end
    if cur:
        parts.append(cur)

    for i, p in enumerate(parts):
        with open(out_path + str(i), "wb") as f:
            f.write(p)
    # 清理多余旧分片
    i = len(parts)
    while os.path.exists(out_path + str(i)):
        os.remove(out_path + str(i))
        i += 1
    return parts


def build(src_name):
    src = os.path.join(RAWFILE, src_name)
    if not os.path.exists(src):
        print("找不到 " + src)
        return 1
    out_path = src[:-4] + ".idx" if src.endswith(".txt") else src + ".idx"

    raw = open(src, "rb").read()
    total = len(raw)
    rows = raw.count(b"\n")          # 行式文件：每行都以 \n 结尾

    used = SEG_TARGETS[-1]
    samp = []
    seg_max = 0
    max_line = 0
    for t in SEG_TARGETS:
        samp, seg_max, max_line = segment(raw, t)
        used = t
        if seg_max * 2 <= SEG_TWO_SEG_LIMIT or t == SEG_TARGETS[-1]:
            break

    body = "\n".join("%d|%s" % (o, w) for o, w in samp)
    head = "%d|%d|%d" % (total, rows, len(samp))
    data = (head + "\n" + body + "\n").encode("utf-8")
    with open(out_path, "wb") as f:
        f.write(data)

    ok = "OK" if seg_max * 2 <= SEG_TWO_SEG_LIMIT else "!! 超限"
    print("%-13s %8d B / %5d 行  (最长行 %d B)" % (src_name, total, rows, max_line))
    print("  -> %-13s %6d B / %3d 段 (目标 %d B/段) / 单段最大 %4d B / 两段 %4d B  [%s]"
          % (os.path.basename(out_path), len(data), len(samp), used, seg_max, seg_max * 2, ok))

    # ★ 额外产出「索引分片」<out>0/1/2…（每片 ≤4096 B）——
    #   运行时按序读分片，每片只需**一次** readText，彻底避开分块读的坑。
    parts = write_parts(out_path, data)
    identical = (b"".join(parts) == data)
    print("  -> 分片 %d 片 (每片≤4096B): %s | 拼接还原逐字节相同=%s"
          % (len(parts), ",".join(str(len(p)) for p in parts),
             "是" if identical else "**否 → 异常，请检查**"))
    if not identical:
        return 1
    return 0


def main():
    names = sys.argv[1:] or ["dict.txt"]
    rc = 0
    for nm in names:
        rc |= build(nm)
    return rc


if __name__ == "__main__":
    sys.exit(main())
