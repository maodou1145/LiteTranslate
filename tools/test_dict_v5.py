# -*- coding: utf-8 -*-
"""离线验证 dict_en / dict_cn 是否真的能被官方 lookupDictV5 逻辑查到。

★ 本脚本**逐行照抄**官方 demo 的 lookupDictV5.js 语义：
    step(readOff, readLen):
      readText(key<depth>.dat, position=readOff, length=readLen)   ← 字节口径
      entries = text.split(\\x1e)
      targetChar = searchKey[depth]
      for entry:
        char = entry[0]
        parts = entry[1:].split(\\x1f)
        vOff = from94(parts[0]); vLen = from94(parts[1])
        if char == '_': bestMatch = (searchKey[:depth], vOff, vLen, depth)
        if char == targetChar:
          if depth == len(searchKey): break
          depth += 1; return step(vOff, vLen)
      没命中下一层 ⇒ 返回 bestMatch（用 value<depth>.dat 取释义）

用法：python tools/test_dict_v5.py [词...]
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAWDIR = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')

SEP_ENTRY = '\x1e'
SEP_OFFLEN = '\x1f'
CH_START = 33
BASE = 94


def from94(s):
    r = 0
    for c in s:
        r = r * BASE + (ord(c) - CH_START)
    return r


class FakeFile(object):
    """模拟 $app.getImports().file.readText —— position/length 按**字节** ✓"""

    def __init__(self, base_dir):
        self.base = base_dir

    def readWhole(self, uri):
        path = os.path.join(self.base, uri)
        with open(path, 'rb') as f:
            return f.read().decode('utf-8', errors='ignore')

    def readText(self, uri, position, length):
        path = os.path.join(self.base, uri)
        if not os.path.isfile(path):
            raise IOError('not found: %s' % uri)
        with open(path, 'rb') as f:
            f.seek(position)
            raw = f.read(length)
        # 官方 readText 返回的是**字符串** ⇒ 这里按 UTF-8 解（截断处可能半个字符，容错 ✓）
        return raw.decode('utf-8', errors='ignore')


def lookup_dict(api, base_dir, key, verbose=False):
    search_key = key.lower()
    depth = 0
    best = {'key': '', 'off': -1, 'len': -1, 'depth': -1}

    def read_value(vpos, vlen, vdepth):
        try:
            return api.readText('%s/value%d.dat' % (base_dir, vdepth), vpos, vlen)
        except IOError:
            return None

    def step(read_off, read_len):
        nonlocal depth
        try:
            if depth == 0 and read_off == 0:
                text = api.readWhole('%s/key0.dat' % base_dir)
            else:
                text = api.readText('%s/key%d.dat' % (base_dir, depth), read_off, read_len)
        except IOError:
            if best['off'] != -1:
                return best['key'], read_value(best['off'], best['len'], best['depth'])
            return '', None

        if verbose:
            print('    depth=%d off=%d len=%d 读到 %d 字符' % (depth, read_off, read_len, len(text)))

        entries = text.split(SEP_ENTRY)
        target = search_key[depth] if depth < len(search_key) else None

        for entry in entries:
            if not entry:
                continue
            ch = entry[0]
            parts = entry[1:].split(SEP_OFFLEN)
            if len(parts) < 2:
                continue
            v_off = from94(parts[0])
            v_len = from94(parts[1])

            if ch == '_':
                best['key'] = search_key[:depth]
                best['off'] = v_off
                best['len'] = v_len
                best['depth'] = depth

            if target is not None and ch == target:
                if depth == len(search_key):
                    break
                depth += 1
                return step(v_off, v_len)

        if best['off'] != -1:
            return best['key'], read_value(best['off'], best['len'], best['depth'])
        return '', None

    return step(0, 1024)


def main():
    api = FakeFile(RAWDIR)
    ok = 0
    total = 0

    print('═══ 英→中 dict_en ═══')
    for w in ['abandon', 'hello', 'apple', 'Good morning', 'Thank you', 'You\'re welcome']:
        total += 1
        try:
            k, v = lookup_dict(api, 'dict_en', w)
        except Exception as e:
            print('  %-12s ✗ 异常 %s' % (w, e))
            continue
        if v:
            ok += 1
            print('  %-12s ✓ [%s] %s' % (w, k, v.replace('\n', ' / ')[:70]))
        else:
            print('  %-12s ✗ 查不到' % w)

    print('═══ 中→英 dict_cn（不分桶（key0 分块读全 ✓））═══')
    for w in ['一', '你好', '早上好', '谢谢', '不客气', '再见', '苹果']:
        total += 1
        try:
            k, v = lookup_dict(api, 'dict_cn', w)
        except Exception as e:
            print('  %-12s ✗ 异常 %s' % (w, e))
            continue
        if v:
            ok += 1
            print('  %-12s ✓ [%s] %s' % (w, k, v.replace('\n', ' / ')[:70]))
        else:
            print('  %-12s ✗ 查不到' % w)

    print()
    print('命中 %d / %d' % (ok, total))
    return 0 if ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
