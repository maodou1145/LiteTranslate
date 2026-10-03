#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 Weardict 高考词典合并进 LiteTranslate 的主词库

【数据来源】_reverse/weardict/parsed/dic_a.tsv（由 parse_weardict.py 生成）
    word / phonetic / pos / freq / mean / ex / tran / extra
    · 音标其实藏在 mean 开头："[ə'bændən] 放弃；遗弃" → 拆出来
    · ex 可能有多个例句，用 ；/; 分隔 → 只取第一条
    · tran 是例句的中文翻译

【合并策略】
    · 高考词库优先（信息全：音标 + 词性 + 释义 + 例句 + 例句翻译）
    · 现有 COCA 5000 词库补充高考没有的词（只有音标 + 释义）
    · 同一单词两边都有 → 用高考的（更贴合学生，且带例句）

【输出】entry/src/main/resources/rawfile/
    dict.txt   一行一条：单词|音标|词性|释义|例句|例句翻译   （按单词 ASCII 升序）
    dict.idx   稀疏索引（末尾自动调用 gen_dict_idx.py 重建）

用法：python tools/reverse/merge_weardict.py
"""
import io
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
RAWFILE = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
SRC_A = os.path.join(ROOT, '_reverse', 'weardict', 'parsed', 'dic_a.tsv')
# ★ 从**合并前的原始 COCA 词库**读（备份），保证本脚本可反复运行而不叠加
OLD_DICT = os.path.join(ROOT, '_reverse', 'weardict', 'dict_before_merge.txt')

MAX_MEAN = 60           # 释义最大字符数
MAX_EX = 90             # 例句最大字符数
MAX_TRAN = 60           # 例句翻译最大字符数

PHON_RE = re.compile(r'^\[([^\]]*)\]\s*(.*)$')
# 词形白名单：字母开头，只含 字母/'/-/空格/点（A.M. 要留）；其余（3-D、blond(e)、fiancé、带!的）一律丢
WORD_OK = re.compile(r"^[a-zA-Z][a-zA-Z'\- .]*$")


def norm_word(w):
    """单词语形规范化；不合格返回 None"""
    w = (w or '').strip().rstrip('!?;,')       # 去掉句尾标点（Absolutely! → Absolutely）
    if not w or not WORD_OK.match(w):
        return None
    if not re.search(r'[a-zA-Z]', w):
        return None
    return w


PHRASE_OK = re.compile(r"^[a-zA-Z][a-zA-Z'\- .,]*$")


def norm_phrase(w):
    """短语词形规范化：(all) by oneself → all by oneself（去括号留内容）；
    含 … / / 等杂符的一律丢"""
    w = (w or '').strip().rstrip('!?;,.')
    w = w.replace('（', '(').replace('）', ')')
    w = w.replace('(', ' ').replace(')', ' ')     # 去括号但保留里面的词
    w = re.sub(r'\s+', ' ', w).strip()             # 压空格
    if ' ' not in w:                              # 归一化后变单词的，走单词通道
        return None
    if not w or not PHRASE_OK.match(w):
        return None
    return w
EX_SPLIT = re.compile(r'[；;]')
BAD = set('|~\t\r\n')


def clean(s, maxlen):
    if not s:
        return ''
    t = ''.join((' ' if c in BAD else c) for c in s)
    t = t.replace('　', ' ').strip()
    # 压掉连续空白
    out = []
    prev_sp = False
    for c in t:
        if c == ' ':
            if not prev_sp:
                out.append(c)
            prev_sp = True
        else:
            out.append(c)
            prev_sp = False
    t = ''.join(out).strip()
    if len(t) > maxlen:
        t = t[:maxlen]
    return t


def load_old():
    """现有 COCA 词库：单词|音标|释义"""
    d = {}
    if not os.path.exists(OLD_DICT):
        return d
    for line in io.open(OLD_DICT, encoding='utf-8'):
        line = line.rstrip('\n')
        if not line:
            continue
        p = line.split('|')
        if len(p) < 3:
            continue
        d[p[0].strip()] = (p[1].strip(), '', p[2].strip(), '', '')
    return d


def load_gaokao():
    """高考词库 → 单词: (音标, 词性, 释义, 例句, 例句翻译)"""
    d = {}
    rows = [l.rstrip('\n').split('\t') for l in io.open(SRC_A, encoding='utf-8')][1:]
    for r in rows:
        if len(r) < 8:
            continue
        word = r[0].strip()
        if not word:
            continue
        # 单词类才收（词组走另一个库），且只收纯 ASCII 词形 + 允许 . ' - 空格
        if ' ' in word:
            continue
        word = norm_word(word)
        if not word:
            continue
        pos = clean(r[2], 12)
        mean = r[4] or ''
        phon = ''
        m = PHON_RE.match(mean.strip())
        if m:
            phon = clean(m.group(1), 30)
            mean = m.group(2)
        mean = clean(mean, MAX_MEAN)
        if not mean:
            continue
        ex = ''
        tran = ''
        raw_ex = (r[5] or '').strip()
        if raw_ex:
            first = EX_SPLIT.split(raw_ex)[0].strip()
            ex = clean(first, MAX_EX)
            tran = clean(r[6], MAX_TRAN)
        # 同类词条里保留释义更长的那个
        cur = d.get(word)
        if cur is None or len(mean) > len(cur[2]):
            d[word] = (phon, pos, mean, ex, tran)
    return d


def load_gaokao_phrases():
    """高考词组（含空格的词条）→ 短语: (音标, 词性, 释义, 例句, 例句翻译)"""
    d = {}
    rows = [l.rstrip('\n').split('\t') for l in io.open(SRC_A, encoding='utf-8')][1:]
    for r in rows:
        if len(r) < 8:
            continue
        raw = r[0].strip()
        if ' ' not in raw:
            continue
        ph = norm_phrase(raw)
        if not ph:
            continue
        pos = clean(r[2], 12)
        mean = r[4] or ''
        m = PHON_RE.match(mean.strip())
        phon = ''
        if m:
            phon = clean(m.group(1), 30)
            mean = m.group(2)
        mean = clean(mean, MAX_MEAN)
        if not mean:
            continue
        ex = ''
        tran = ''
        raw_ex = (r[5] or '').strip()
        if raw_ex:
            ex = clean(EX_SPLIT.split(raw_ex)[0].strip(), MAX_EX)
            tran = clean(r[6], MAX_TRAN)
        cur = d.get(ph)
        if cur is None or len(mean) > len(cur[2]):
            d[ph] = (phon, pos, mean, ex, tran)
    return d


ABOUT_JS = os.path.join(ROOT, 'entry', 'src', 'main', 'js', 'MainAbility', 'pages',
                        'about', 'about.js')


def sync_about_fallback(dict_rows, cn_rows):
    """把词库条数写进 about.js 的 FALLBACK_* 常量（预览器读不到 rawfile 时显示用）"""
    txt = io.open(ABOUT_JS, encoding='utf-8').read()
    import re
    a = re.sub(r"var FALLBACK_DICT_ROWS = '[^']*';",
               "var FALLBACK_DICT_ROWS = '%d';" % dict_rows, txt)
    b = re.sub(r"var FALLBACK_CN_ROWS = '[^']*';",
               "var FALLBACK_CN_ROWS = '%d';" % cn_rows, a)
    if b != txt:
        io.open(ABOUT_JS, 'w', encoding='utf-8', newline='\n').write(b)
        print('about.js 兜底常量已同步：英汉 %d / 反查 %d' % (dict_rows, cn_rows))
    else:
        print('about.js 兜底常量无需改动（英汉 %d / 反查 %d）' % (dict_rows, cn_rows))


def main():
    old = load_old()
    gk = load_gaokao()
    print('现有 COCA 词条 %d 条' % len(old))
    print('高考词条（去词组）%d 条' % len(gk))

    gkp = load_gaokao_phrases()
    print('高考词组 %d 条' % len(gkp))

    # ★ 按「小写」为键去重合并：查询时会 toLowerCase，若词库同时存在 AIDS 与 aids，
    #   排序键（小写）就会和文档键（原样）不一致，二分查找必然错位。
    #   统一策略：**词条保留原大小写用于显示，但排序/索引/匹配全部走小写**。
    merged = {}
    for w, v in old.items():
        k = w.lower()
        if k not in merged:
            merged[k] = (w,) + v
    # ★ 打分：**有例句的一律优先**（例句是本轮最大增量，不能被只有释义的 COCA 词条挤掉），
    #   同样都有例句时再比释义长度。
    for w, v in gk.items():
        k = w.lower()
        cur = merged.get(k)
        if cur is None:
            merged[k] = (w,) + v
            continue
        gk_score = (1000 if v[3] else 0) + len(v[2])       # v=(phon,pos,mean,ex,tran)
        cur_score = (1000 if cur[4] else 0) + len(cur[3])  # cur=(w,phon,pos,mean,ex,tran)
        if gk_score >= cur_score:
            merged[k] = (w,) + v
    for w, v in gkp.items():
        k = w.lower()
        cur = merged.get(k)
        if cur is None:
            merged[k] = (w,) + v
            continue
        gk_score = (1000 if v[3] else 0) + len(v[2])
        cur_score = (1000 if cur[4] else 0) + len(cur[3])
        if gk_score >= cur_score:
            merged[k] = (w,) + v
    print('合并后 %d 条（单词 + 词组，去重后）' % len(merged))

    # 反查表条数（供 about 兜底常量用）
    cn_rows = 0
    cn_path = os.path.join(RAWFILE, 'dict_cn.txt')
    if os.path.exists(cn_path):
        with io.open(cn_path, encoding='utf-8') as f:
            for _ln in f:
                if _ln.strip():
                    cn_rows += 1

    lines = []
    for k in sorted(merged.keys()):
        w, phon, pos, mean, ex, tran = merged[k]
        lines.append('%s|%s|%s|%s|%s|%s' % (w, phon, pos, mean, ex, tran))
    txt = '\n'.join(lines) + '\n'

    out = os.path.join(RAWFILE, 'dict.txt')
    with io.open(out, 'w', encoding='utf-8', newline='\n') as f:
        f.write(txt)
    size = os.path.getsize(out)
    print('写出 %s  (%d B = %.0f KB, 平均 %.0f B/条)'
          % (out, size, size / 1024.0, size / float(len(lines))))
    print('含例句 %d 条' % sum(1 for v in merged.values() if v[4]))

    # ★ 同步「关于」页的内嵌兜底常量（预览器读不到 rawfile 时用它显示）
    try:
        sync_about_fallback(len(lines), cn_rows)
    except Exception as e:
        print('[WARN] 同步 about 兜底常量失败：%s' % e)

    # 重建索引
    sys.argv = [sys.argv[0]]
    sys.path.insert(0, os.path.join(ROOT, 'tools'))
    try:
        import gen_dict_idx
        gen_dict_idx.main()
    except Exception as e:
        print('[WARN] 重建 dict.idx 失败：%s' % e)


if __name__ == '__main__':
    main()
