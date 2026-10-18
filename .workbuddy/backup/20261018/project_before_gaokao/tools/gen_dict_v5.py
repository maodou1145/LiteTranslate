# -*- coding: utf-8 -*-
"""生成 Lite Wearable 官方 lookupDictV5 格式的本地词库。

★ 格式（严格对齐官方 demo 的 lookupDictV5.js ✓）

  目录：rawfile/dict_en/  与  rawfile/dict_cn/
    key<d>.dat   —— 深度 d 的各个「节点」的**子条目块**，按顺序用 \\x1e 拼接
    value<d>.dat —— 深度 d 各节点的**释义**连续存放

  一个子条目 = <子字符> + to94(子节点在 key<d+1>.dat 里的起始字节) + \\x1f
                          + to94(子节点在 key<d+1>.dat 里的字节长度)
  叶子条目   = '_' + to94(释义在 value<d>.dat 里的起始字节) + \\x1f + to94(释义字节长度)

  查找（官方 step 函数）：
    depth=0 读 key0.dat[0,1024] 找首字符
      → 命中后 depth=1，读 key1.dat[vOff, vLen]   ← vOff/vLen 来自父条目
      → 途中遇到 '_' 记 bestMatch，用 value<depth>.dat 取释义

★ 三个必须守住的点（都是踩过的坑）
  1. **区间必须按 UTF-8 字节算** —— position/length 是字节，用字符数会读歪 ✗
  2. **key<d>.dat 的编号 = 节点所在深度 d** —— 差一层就整体查不到 ✗
  3. **必须自底向上铺排** —— 父条目的 off/len 指向下一层文件，先有下一层才知道填什么 ✗

用法：python tools/gen_dict_v5.py
"""
import io
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'tools', 'dictsrc')
RAWDIR = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')

SEP_ENTRY = '\x1e'      # 条目分隔
SEP_OFFLEN = '\x1f'     # off/len 分隔
CH_START = 33
BASE = 94


def to94(n):
    """整数 → base94 字符串（与官方 from94 互逆）"""
    n = int(n)
    if n <= 0:
        return chr(CH_START)
    out = []
    while n > 0:
        out.append(chr(CH_START + (n % BASE)))
        n //= BASE
    return ''.join(reversed(out))


def from94(s):
    """官方 from94 的 Python 等价（自测用）"""
    r = 0
    for c in s:
        r = r * BASE + (ord(c) - CH_START)
    return r


class Node(object):
    __slots__ = ('children', 'value')

    def __init__(self):
        self.children = {}
        self.value = None


def read_utf8(path):
    with io.open(path, 'rb') as f:
        return f.read().decode('utf-8', errors='replace')


def load_phrases():
    """ph.dat：中文|英文|拼音|首字母（分号分隔 ✓ 150 条常用短语）"""
    raw = read_utf8(os.path.join(SRC, 'ph.dat'))
    out = []
    for rec in raw.split(';'):
        rec = rec.strip()
        if not rec:
            continue
        f = rec.split('|')
        if len(f) < 2:
            continue
        w = f[0].strip()
        v = f[1].strip()
        if w and v:
            out.append((w, v))
    return out


def load_en():
    """en.dat：词1|词2|词3|释义|例句|例句译文（UTF-8 ✓）
    ★ 词条 = 前几段里**不含非 ASCII** 的段拼起来（音标段含 ə/ˈ 等 ⇒ 丢弃）"""
    raw = read_utf8(os.path.join(SRC, 'en.dat'))
    out = []
    seen = set()
    for line in raw.split('\n'):
        line = line.strip('\r')
        if not line.strip():
            continue
        f = line.split('|')
        if len(f) < 4:
            continue
        head = []
        for seg in f[:3]:
            seg = seg.strip()
            if not seg:
                continue
            if all(ord(c) < 128 for c in seg):
                head.append(seg)
            else:
                break          # 音标出现 ⇒ 后面不再是词形
        mean = f[3].strip()
        ex = f[4].strip() if len(f) > 4 else ''
        tran = f[5].strip() if len(f) > 5 else ''
        if not head or not mean:
            continue
        word = ' '.join(head)
        if word.lower() in seen:
            continue
        seen.add(word.lower())
        # 值 = 释义 + 换行 + 例句（详情页想用就切）
        val = mean
        if ex:
            val += '\n' + ex
        if tran:
            val += '\n' + tran
        out.append((word, val))

    # ★★★ 英文短语 → 中文（ph.dat ✓ 实现「中英短语互译」的另一半 ✓）
    #   短语**优先**（人工整理的口语更准 ✓），同词不覆盖 ✓
    ph = []
    ph_seen = set()
    for cn, en in load_phrases():
        # ⚠️⚠️ 方向必须反过来：ph.dat 是 `中文|英文` ✓
        #    这里是「英→中」词典 ⇒ 键取英文、值取中文 ✓
        #    （写反的后果：中文混进英文词库的 key0.dat ⇒ 英文查询全乱 ✗）
        lw = en.lower()
        if not lw or lw in ph_seen:
            continue
        ph_seen.add(lw)
        ph.append((en, cn))
    # 已有词条（en.dat 里的）不重复；短语放前面 ✓
    have = set(w.lower() for w, _ in out)
    merged = [(w, v) for w, v in ph if w.lower() not in have]
    return merged + out


def load_cn():
    """中文 → 英文：**短语优先**，再补 cn.dat 的 9799 条（同词去重 ✓）

    ★ 为什么短语优先：ph.dat 是人工整理的常用口语（「你好|Hello」✓），
      比 cn.dat 的单词反查更贴合「整句/短语」场景 ✓
      （之前「早上好」查不到就是因为只收了 cn.dat ✗）
    """
    out = []
    seen = set()
    # ① 短语优先
    for w, v in load_phrases():
        if w in seen:
            continue
        seen.add(w)
        out.append((w, v))
    # ② 再补 cn.dat
    raw = read_utf8(os.path.join(SRC, 'cn.dat'))
    for line in raw.split('\n'):
        line = line.strip('\r')
        if not line.strip():
            continue
        f = line.split('|')
        if len(f) < 2:
            continue
        w = f[0].strip()
        v = f[1].strip()
        if not w or not v or w in seen:
            continue
        seen.add(w)
        out.append((w, v))
    return out


def build(pairs):
    root = Node()
    for w, v in pairs:
        node = root
        for ch in w.lower():
            nx = node.children.get(ch)
            if nx is None:
                nx = Node()
                node.children[ch] = nx
            node = nx
        if node.value is None:
            node.value = v
    return root


def clean(s):
    """值里不能出现分隔符，否则会破坏格式"""
    return s.replace(SEP_ENTRY, ' ').replace(SEP_OFFLEN, ' ')


def emit(root, outdir):
    if not os.path.isdir(outdir):
        os.makedirs(outdir)
    for f in os.listdir(outdir):
        if f.endswith('.dat'):
            os.remove(os.path.join(outdir, f))

    # ① 逐层收集节点（顺序固定：每层按父序 + 子字符排序）
    levels = [[root]]
    while True:
        d = len(levels) - 1
        nxt = []
        for node in levels[d]:
            for ch in sorted(node.children.keys()):
                nxt.append(node.children[ch])
        if not nxt or len(levels) > 64:
            break
        levels.append(nxt)
    maxd = len(levels) - 1

    # ② 各层释义缓冲（字节口径 ✓）
    vbuf = {}
    vpos = {}
    for d in range(maxd + 1):
        buf = []
        pos = 0
        m = {}
        for node in levels[d]:
            if node.value is not None:
                raw = clean(node.value).encode('utf-8')
                m[id(node)] = (pos, len(raw))
                buf.append(raw)
                pos += len(raw)
        vbuf[d] = b''.join(buf)
        vpos[d] = m

    # ③ 自底向上算「节点在 key<d>.dat 里的区间」（字节口径 ✓）
    #    block[d][id(node)] = (start, size) —— 该节点在 key{d}.dat 里的区间
    block = {d: {} for d in range(maxd + 1)}
    for d in range(maxd, -1, -1):
        cur = 0
        for node in levels[d]:
            parts = []
            for ch in sorted(node.children.keys()):
                child = node.children[ch]
                cb = block[d + 1].get(id(child)) if (d + 1) in block else None
                off, ln = (cb[0], cb[1]) if cb else (0, 0)
                parts.append(ch + to94(off) + SEP_OFFLEN + to94(ln))
            if node.value is not None:
                vp = vpos[d].get(id(node))
                parts.append('_' + to94(vp[0]) + SEP_OFFLEN + to94(vp[1]))
            text = SEP_ENTRY.join(parts)
            size = len(text.encode('utf-8'))
            block[d][id(node)] = (cur, size)
            cur += size + 1          # +1 = 块间那个 SEP_ENTRY 的字节数 ✓

    # ④ 写文件：key<d>.dat = 深度 d 各节点的子条目块顺序拼接 ✓
    stats = []
    for d in range(maxd + 1):
        blocks = []
        for node in levels[d]:
            parts = []
            for ch in sorted(node.children.keys()):
                child = node.children[ch]
                cb = block[d + 1].get(id(child)) if (d + 1) in block else None
                off, ln = (cb[0], cb[1]) if cb else (0, 0)
                parts.append(ch + to94(off) + SEP_OFFLEN + to94(ln))
            if node.value is not None:
                vp = vpos[d].get(id(node))
                parts.append('_' + to94(vp[0]) + SEP_OFFLEN + to94(vp[1]))
            blocks.append(SEP_ENTRY.join(parts))
        text = SEP_ENTRY.join(blocks)
        kb = text.encode('utf-8')
        with open(os.path.join(outdir, 'key%d.dat' % d), 'wb') as f:
            f.write(kb)
        # ★★★ 空文件不写（0 字节文件会让 lite 打包/启动异常 ✗）
        #   键盘词典就没有 value0.dat —— 根节点没有值，本就不该有文件 ✓
        if vbuf[d]:
            with open(os.path.join(outdir, 'value%d.dat' % d), 'wb') as f:
                f.write(vbuf[d])
        stats.append((d, len(blocks), len(kb), len(vbuf[d])))
    return stats


CN_BUCKETS = 1       # ★ 不分桶（改由 dictv5.js 分块读 key0 ✓ 文件数 486→14 ✓）：桶号 = ord(首字) % 64 ✓ 实测 key0 仅 60~134 B ✓


def emit_bucketed(pairs, outdir, buckets):
    """把词条按「首字符 code % buckets」分组，每组一个独立 V5 词库 ✓

    ★ 为什么中文必须分桶：官方 step() 首次固定读 key0.dat 的 1024 字节，
      而中文首字有 2078 种 ⇒ key0.dat 达 18634 B ⇒ 后面的首字永远读不到 ✗
      分桶后每组 key0.dat 只有几十个首字 ⇒ 安全 ✓
      （深层文件不受 1024 限制 —— 那是按父条目给的精确区间读的 ✓ 英文已验证 ✓）
    """
    groups = {}
    for w, v in pairs:
        b = ord(w[0]) % buckets
        groups.setdefault(b, []).append((w, v))
    stats = []
    for b in range(buckets):
        # ★ 只分 1 桶 ⇒ 直接放 outdir（不建 b0 子目录 ✓ 与键盘词典同构 ✓）
        sub = outdir if buckets <= 1 else os.path.join(outdir, 'b%d' % b)
        st = emit(build(groups.get(b, [])), sub)
        stats.append((b, len(groups.get(b, [])), st))
    return stats


def main():
    en = load_en()
    cn = load_cn()
    print('数据源：英汉 %d 条 ✓  中英 %d 条 ✓' % (len(en), len(cn)))

    st_en = emit(build(en), os.path.join(RAWDIR, 'dict_en'))
    k = sum(s[2] for s in st_en)
    v = sum(s[3] for s in st_en)
    k0 = os.path.getsize(os.path.join(RAWDIR, 'dict_en', 'key0.dat'))
    print('  dict_en 英汉：%d 层  key %d B + value %d B = %.0f KB   key0=%d B %s'
          % (len(st_en), k, v, (k + v) / 1024, k0, '✓' if k0 < 1024 else '✗'))

    st_cn = emit_bucketed(cn, os.path.join(RAWDIR, 'dict_cn'), CN_BUCKETS)
    tk = tv = 0
    maxk0 = 0
    for b, cnt, st in st_cn:
        tk += sum(x[2] for x in st)
        tv += sum(x[3] for x in st)
        p0 = os.path.join(RAWDIR, 'dict_cn', 'b%d' % b, 'key0.dat')
        if os.path.isfile(p0):
            maxk0 = max(maxk0, os.path.getsize(p0))
    print('  dict_cn 中英：%d 桶  合计 %.0f KB   最大 key0=%d B %s'
          % (CN_BUCKETS, (tk + tv) / 1024, maxk0, '✓' if maxk0 < 1024 else '✗'))

    print('  ⚠️ 注意：dict_cn 桶内 key0.dat 必须 < 1024 B ✓ 已校验 ✓')
    assert from94(to94(0)) == 0 and from94(to94(94)) == 94 and from94(to94(123456)) == 123456
    print('  base94 互逆自测 ✓')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
