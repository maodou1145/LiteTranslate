# -*- coding: utf-8 -*-
"""生成 crabKeyboard 格式的词典（key/value 两层字符 trie）。

★ 布局语义（必须与 common/keyboard/lookupDictV5.js 严格一致，否则必然查不到）：

    key{N}.dat = 深度 N-1 的各节点，按固定顺序，把它们的「子条目块」用 \x1e 串起来
    一个节点的子条目块 = 该节点每个子字符的条目 +（若该前缀本身是完整词）一个 '_' 条目
    每个条目的 base94(off)/base94(len) 指向 **该子节点在 key{N+1}.dat 里那一整段连续区间**

  ⇒ 子节点的区间在下一层文件里，所以必须**自底向上**计算 ✓

    value{N}.dat = 该层所有释义连续存放，'_' 条目的 off/len 指向这里 ✓
"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'tools', 'dictsrc')
RAWDIR = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')

SEP_ENTRY = '\x1e'
SEP_OFFLEN = '\x1f'
CH_START = 33
BASE = 94


def to94(n):
    n = int(n)
    if n <= 0:
        return chr(CH_START)
    out = []
    while n > 0:
        out.append(chr(CH_START + (n % BASE)))
        n //= BASE
    return ''.join(reversed(out))


class Node(object):
    __slots__ = ('children', 'value')

    def __init__(self):
        self.children = {}
        self.value = None


def load_pairs():
    en = []
    p = os.path.join(SRC, 'en.dat')
    if os.path.isfile(p):
        for line in open(p, encoding='utf-8', errors='ignore'):
            line = line.rstrip('\r\n')
            if not line:
                continue
            f = line.split('|')
            if len(f) < 3:
                continue
            w = f[0].strip()
            senses = ' '.join(x.strip() for x in f[2].split('  ') if x.strip())
            if w and senses:
                en.append((w, senses))
    cn = []
    p = os.path.join(SRC, 'cn.dat')
    if os.path.isfile(p):
        for line in open(p, encoding='utf-8', errors='ignore'):
            line = line.rstrip('\r\n')
            if not line:
                continue
            f = line.split('|')
            if len(f) < 2:
                continue
            if f[0].strip() and f[1].strip():
                cn.append((f[0].strip(), f[1].strip()))
    ph = []
    p = os.path.join(SRC, 'ph.dat')
    if os.path.isfile(p):
        for rec in open(p, encoding='utf-8', errors='ignore').read().split(';'):
            f = rec.strip().split('|')
            if len(f) >= 2 and f[0].strip() and f[1].strip():
                ph.append((f[0].strip(), f[1].strip()))
    return en, cn, ph


def build(words):
    root = Node()
    for w, v in words:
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


def emit(root, outdir):
    if os.path.isdir(outdir):
        for f in os.listdir(outdir):
            if f.endswith('.dat'):
                os.remove(os.path.join(outdir, f))
    os.makedirs(outdir, exist_ok=True)

    # ① 逐层收集（顺序：每层按父节点顺序 + 子字符排序 ✓ 固定）
    levels = [[root]]
    while True:
        d = len(levels) - 1
        nxt = []
        for node in levels[d]:
            for ch in sorted(node.children.keys()):
                nxt.append(node.children[ch])
        if not nxt or len(levels) > 60:
            break
        levels.append(nxt)
    maxd = len(levels) - 1

    # ② 该层释义缓冲（value{N}.dat ✓）
    vbuf = {}
    vpos = {}
    for d in range(maxd + 1):
        buf = []
        pos = 0
        m = {}
        for node in levels[d]:
            if node.value is not None:
                m[id(node)] = (pos, len(node.value))
                buf.append(node.value)
                pos += len(node.value)
        vbuf[d] = ''.join(buf)
        vpos[d] = m

    # ③ 自底向上算区间：block[d][node] = 该节点在 key{d+1}.dat 的 (start, len)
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
            size = len(SEP_ENTRY.join(parts))
            block[d][id(node)] = (cur, size)
            cur += size + 1

    # ④ 写文件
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
        # ⚠️ 暂时回到 key{d+1}.dat —— 新布局(key{d}.dat)会让应用启动卡死（真机 2026-10-03 17:09）✓
        #    旧布局虽查不到词，但**能正常启动** ✓ ⇒ 先保证可启动，再继续修数据 ✓
        open(os.path.join(outdir, 'key%d.dat' % (d + 1)), 'w', encoding='utf-8').write(text)
        open(os.path.join(outdir, 'value%d.dat' % (d + 1)), 'w', encoding='utf-8').write(vbuf[d])
        stats.append((d, len(blocks), len(text), len(vbuf[d])))
    return stats


def main():
    en, cn, ph = load_pairs()
    print('源：英汉 %d / 中→英 %d / 短语 %d' % (len(en), len(cn), len(ph)))
    seen = set()
    cn_all = []
    for w, v in cn + ph:
        if w not in seen:
            seen.add(w)
            cn_all.append((w, v))
    st_en = emit(build(en), os.path.join(RAWDIR, 'enst'))
    st_cn = emit(build(cn_all), os.path.join(RAWDIR, 'cnst'))
    print('英→中 enst：%d 层  key %d B + value %d B' %
          (len(st_en), sum(s[2] for s in st_en), sum(s[3] for s in st_en)))
    print('中→英 cnst：%d 层  key %d B + value %d B' %
          (len(st_cn), sum(s[2] for s in st_cn), sum(s[3] for s in st_cn)))
    lt = os.path.join(RAWDIR, 'ltdict')
    if not os.path.isdir(lt):
        os.makedirs(lt)
    open(os.path.join(lt, 'STAT.txt'), 'w', encoding='utf-8').write(
        'en=%d\ncn=%d\nph=%d\n' % (len(en), len(cn), len(ph)))
    print('STAT.txt: en=%d cn=%d ph=%d' % (len(en), len(cn), len(ph)))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
