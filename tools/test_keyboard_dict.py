#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""离线验证：把 common/keyboard/lookupDictV5.js 的逻辑**原样**用 Python 重演一遍，
直接读生成出来的 rawfile/enst、rawfile/cnst，看它们**真的查得出来**。

这一步是必须的：我之前只「生成」了 trie，从没验证过它能不能被那份查找代码查到。
用法：python tools/test_keyboard_dict.py abandon access hello abandon 你好 早上好
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')

SEP_ENTRY = '\x1e'
SEP_OFFLEN = '\x1f'
CH_START = 33
BASE = 94


def from94(s):
    """与 lookupDictV5.js 里的 from94 逐字一致"""
    result = 0
    for i in range(len(s)):
        result = result * BASE + (ord(s[i]) - CH_START)
    return result


class Missing(Exception):
    pass


def read_text(base_dir, depth, pos, length):
    """模拟 File.readText({uri: baseDir + '/key|value' + depth + '.dat',
                            position, length})"""
    kind = 'key' if pos is not None and False else None
    path = None
    if pos is None or length is None:
        path = os.path.join(RAW, base_dir.split('/')[-1], 'key%d.dat' % depth)
    else:
        path = os.path.join(RAW, base_dir.split('/')[-1], 'key%d.dat' % depth)
    if not os.path.isfile(path):
        raise Missing(path)
    with open(path, 'r', encoding='utf-8', errors='ignore') as f:
        f.seek(pos or 0)
        return f.read(length)


def read_value(base_dir, depth, pos, length):
    path = os.path.join(RAW, base_dir.split('/')[-1], 'value%d.dat' % depth)
    if not os.path.isfile(path):
        return None
    with open(path, 'r', encoding='utf-8', errors='ignore') as f:
        f.seek(pos)
        return f.read(length)


def lookup_dict(base_dir, key, verbose=False):
    """**完全照搬 lookupDictV5.js 的 step()**"""
    search_key = key.lower()
    _d = [0]          # 用容器避免 Python 闭包把 depth 当成局部变量
    best_match = {'key': '', 'off': -1, 'len': -1, 'depth': -1}

    def step(read_off, read_len):
        try:
            text = read_text(base_dir, _d[0], read_off, read_len)
        except Missing as e:
            if verbose:
                print('    fail(文件不存在): %s' % os.path.basename(str(e)))
            if best_match['off'] != -1:
                v = read_value(base_dir, best_match['depth'], best_match['off'], best_match['len'])
                return best_match['key'], v
            return '', None

        entries = text.split(SEP_ENTRY)
        target_char = search_key[_d[0]] if _d[0] < len(search_key) else None
        if verbose:
            print('    depth=%d 读到 %d 字符, %d 条, target=%r'
                  % (_d[0], len(text), len(entries), target_char))

        for e in entries:
            if not e:
                continue
            char = e[0]
            parts = e[1:].split(SEP_OFFLEN)
            v_off = from94(parts[0]) if len(parts) > 0 and parts[0] else 0
            v_len = from94(parts[1]) if len(parts) > 1 and parts[1] else 0

            if char == '_':
                best_match['key'] = search_key[:_d[0]]
                best_match['off'] = v_off
                best_match['len'] = v_len
                best_match['depth'] = _d[0]

            if target_char is not None and char == target_char:
                if _d[0] == len(search_key):
                    return (best_match['key'], read_value(base_dir, depth, v_off, v_len)) \
                        if best_match['off'] == -1 else \
                        (best_match['key'], read_value(base_dir, best_match['depth'],
                                                       best_match['off'], best_match['len']))
                _d[0] += 1
                return step(v_off, v_len)

        if best_match['off'] != -1:
            v = read_value(base_dir, best_match['depth'], best_match['off'], best_match['len'])
            return best_match['key'], v
        return '', None

    return step(0, 1024)


def main():
    tests = sys.argv[1:] or ['abandon', 'access', 'hello', 'you', 'good morning']
    print('=== 英→中（rawfile/enst）===')
    ok = 0
    for w in tests:
        k, v = lookup_dict('internal://app/rawfile/enst', w, verbose=(len(tests) == 1))
        if v:
            ok += 1
            print('  %-16s ✓ key=%-16s → %s' % (w, k or '-', v[:40]))
        else:
            print('  %-16s ✗ 查不到' % w)
    cn_tests = ['你好', '早上好', '谢谢']
    print('=== 中→英（rawfile/cnst）===')
    for w in cn_tests:
        k, v = lookup_dict('internal://app/rawfile/cnst', w, verbose=(len(cn_tests) == 1))
        if v:
            ok += 1
            print('  %-16s ✓ key=%-16s → %s' % (w, k or '-', v[:40]))
        else:
            print('  %-16s ✗ 查不到' % w)
    print()
    print('命中 %d / %d' % (ok, len(tests) + len(cn_tests)))
    return 0 if ok else 1


if __name__ == '__main__':
    raise SystemExit(main())