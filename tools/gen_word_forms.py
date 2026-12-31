#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gen_word_forms.py —— 英文单词「联想」词形变化库（2026-12-26）

数据源：ECDICT-master/ecdict.csv 的 exchange 字段
  exchange 形如 `p:was/3:is/d:been/i:being`，key 含义：
    s 复数 / 3 三单 / p 过去式 / d 过去分词 / i 现在分词(ing) / r 比较级 / t 最高级
产出：entry/src/main/resources/rawfile/word_forms/b0.txt .. b1023.txt（1024 桶）
  每行 `原形|s=复数|3=三单|p=过去式|d=过去分词|i=现在分词|r=比较级|t=最高级`（缺的项省略）
  按原形归一化键（小写去 - ' 空格）做 256 桶，哈希与 dictv5.js lemmaBucketOf 一致：
    h = (h * 31 + ord(ch)) & 0xFF
  每桶严格 < 4096B（真机 readText 一次整桶读完）。

用法： python tools/gen_word_forms.py [--zip H:/下载/ECDICT-master.zip]
"""

import argparse
import collections
import csv
import io
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'entry', 'src', 'main', 'resources', 'rawfile')
OUT_DIR = os.path.join(RAW, 'word_forms')
DEFAULT_ZIP = r'H:\下载\ECDICT-master.zip'

ALLOWED = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ '-./")
FORM_KEYS = ['s', '3', 'p', 'd', 'i', 'r', 't', 'j', 'n']
LABEL = {'s': '复数', '3': '三单', 'p': '过去式', 'd': '过去分词', 'i': '现在分词', 'r': '比较级', 't': '最高级'}


def word_ok(w):
    if not w or len(w) > 40:
        return False
    letters = 0
    for c in w:
        if c not in ALLOWED:
            return False
        if ('a' <= c <= 'z') or ('A' <= c <= 'Z'):
            letters += 1
    return letters >= 1


def normalize_key(s):
    out = []
    for c in str(s or '').lower():
        if c not in ('-', "'", '\u2019', ' ', '\u3000'):
            out.append(c)
    return ''.join(out)


BUCKET_N = 1024


def bucket_of(nk):
    h = 0
    for ch in nk:
        h = (h * 31 + ord(ch)) & (BUCKET_N - 1)
    return h


def num(v):
    try:
        n = int(float(v or 0))
        return n if n > 0 else 0
    except Exception:
        return 0


def parse_exchange(ex):
    """返回 {s: [forms], 3: [...], ...}，值去重保序。"""
    out = {}
    for part in str(ex or '').split('/'):
        if ':' not in part:
            continue
        k, v = part.split(':', 1)
        k = k.strip()
        if k not in FORM_KEYS:
            continue
        forms = []
        for f in v.split(','):
            f = f.strip().lower()
            if not f or len(f) > 40:
                continue
            if not word_ok(f):
                continue
            if f not in forms:
                forms.append(f)
        if forms:
            out.setdefault(k, []).extend([f for f in forms if f not in out.get(k, [])])
    return out


# ==================== 2026-12-27：规则补全主词库剩余词 ====================
# 背景：ECDICT 只有约 4.4 万词带 exchange 变形数据；主词库（高考词库 dic_a）里还有
#   1,800 多个小写单词查不到词形。这里按 ECDICT 释义首词性用保守规则生成：
#   名词→复数(s)、形容词→比较级/最高级(r/t)、动词→三单/过去式/过去分词/现在分词(3/p/d/i)。
# 只做「单字规则」能确定的形式：
#   - 多音节形容词（more/most ...）、副词、介词、连词、代词、数词等一律不生成；
#   - 不可数/抽象/运动项目/学科名词按后缀与显式清单跳过；
#   - 2 音节形容词只处理 -y/-le/-ow 结尾（ashy→ashier、subtle→subtler、narrow→narrower）；
#   - 只有主词性为 n / a / v 且释义中不含 func 词性（prep/conj/pron/num/art/aux 等）才处理；
#   - 末尾 RULE_SKIP_* 是人工复核后剔除的非可数词/封闭词/已变形词。
FUNC_TAGS = {'prep', 'conj', 'pron', 'num', 'art', 'int', 'interj', 'aux', 'modal', 'det'}
POS_MAP = {'n': 'n', 'pl': 'n', 'v': 'v', 'vt': 'v', 'vi': 'v', 'a': 'a', 'adj': 'a'}
CLOSED_WORDS = set("""a an the this that these those my your his her its our their some any no every each either neither both all few many much more most less least enough several such another other what which who whom whose when where why how if then than so very too also only just even still yet already again never ever always often soon now here there up down in out on off over under above below before after between among through during without within against about around along across behind beside beyond towards toward upon via per plus except besides despite unlike until till since while whereas although though because unless whether and or but nor for as at by from of to with into onto near next last first second third one two three four five six seven eight nine ten east west north south northern southern eastern western northeast northwest southeast southwest""".split())
UNCOUNTABLE = set("""advice information furniture equipment luggage baggage news homework housework work weather money music water air milk bread rice meat paper blood sand snow electricity gas oil petrol traffic transportation education knowledge progress research health happiness sadness anger patience courage honesty assistance aid applause laughter silence violence peace pollution garbage rubbish trash food fruit clothing jewellery jewelry machinery scenery crockery cutlery stationery poetry literature archaeology astronomy biology geography history mathematics maths physics chemistry economics politics linguistics aerobics athletics gymnastics acupuncture yoga aviation agriculture industry business tourism trade fun luck wealth warmth breadth chaos asthma cholera diabetes bronchitis scurvy cocaine caffeine calcium potassium sodium radium aluminium helium oxygen hydrogen nitrogen carbon wildlife aircraft series species crossroads means shellfish offspring deer fish sheep software hardware sportswear footwear popcorn garlic dirt fame gratitude gunfire gunpowder saliva sunshine eyesight mankind mastery slavery wine data media bacteria paperwork""".split())
UNCOUNTABLE_SUFFIX = ('tion', 'sion', 'ment', 'ness', 'ity', 'ship', 'ism', 'ics', 'ology',
                      'graphy', 'nomy', 'sophy', 'ance', 'ence', 'ing', 'th', 'hood', 'dom')
NOUN_IRREGULAR = {
    'basis': 'bases', 'grandchild': 'grandchildren', 'stateswoman': 'stateswomen',
    'passerby': 'passersby', 'behalf': 'behalves', 'bookshelf': 'bookshelves',
}
# 人工复核剔除：看起来是名词/形容词但实际不可数、属运动项目/学科、或只是形容词作名词用的词
RULE_SKIP_NOUN = set("""aerospace archery artemisinin badminton baleen bathwater behalf bingo botany bravery china commerce cookery countryside daybreak diplomacy due eastward entire expectant flu fluency hockey little main maize meanwhile melancholy midday military natural outdoor outside paramount particular plenty polyphony poverty public reggae rockabilly rugby safety scurvy sideway soccer somewhat southward spaghetti substantial sudden supreme tentative thistledown tofu vigour welfare woolen wormwood zoology anywhere nightfall oolong permafrost tonight westward worse""".split())
RULE_SKIP_ADJ = set('auld else same'.split())
RULE_SKIP_VERB = set('based snowboarding shall would the'.split())


def _primary_pos(row):
    """从 ECDICT translation 的首行词性标记判断主词性；含 func 词性则返回 None。"""
    t = str(row.get('translation') or '').replace('\\n', '\n')
    tags = []
    for line in t.split('\n'):
        m = re.match(r'\s*([a-z]{1,5})\.\s*', line, re.I)
        if not m:
            continue
        tag = m.group(1).lower()
        if tag in FUNC_TAGS:
            return None
        if tag in POS_MAP:
            tags.append(POS_MAP[tag])
    return tags[0] if tags else None


def _syllables(w):
    x = re.sub(r'[^a-z]', '', w.lower())
    if x.endswith('e') and not x.endswith('le') and len(x) > 2:
        x = x[:-1]
    return len(re.findall(r'[aeiouy]+', x))


def _rule_plural(w):
    if w in NOUN_IRREGULAR:
        return NOUN_IRREGULAR[w]
    if w.endswith(('ch', 'sh', 'x', 'z')):
        return w + 'es'
    if w.endswith('s'):
        return None
    if w.endswith('y') and len(w) > 1 and w[-2] not in 'aeiou':
        return w[:-1] + 'ies'
    if w.endswith('o') and len(w) > 1 and w[-2] not in 'aeiou':
        return w + 'es'
    if w.endswith('fe'):
        return w[:-2] + 'ves'
    if w.endswith('f') and not w.endswith('ff'):
        return w[:-1] + 'ves'
    return w + 's'


def _rule_adjective(w):
    """返回 (比较级, 最高级)；多音节/长后缀返回 None。"""
    if not re.fullmatch(r'[a-z]{3,}', w) or w in CLOSED_WORDS:
        return None
    if w.endswith(('able', 'ible', 'ous', 'ful', 'less', 'ive', 'al', 'ic', 'ical',
                   'ant', 'ent', 'ary', 'ory', 'ing', 'ed', 'ish', 'ly', 'like')):
        return None
    syl = _syllables(w)
    if syl > 2:
        return None
    if syl == 2 and not re.search(r'(y|le|ow)$', w):
        return None
    if w.endswith('y') and len(w) > 1 and w[-2] not in 'aeiou':
        return w[:-1] + 'ier', w[:-1] + 'iest'
    if w.endswith('e'):
        return w + 'r', w + 'st'
    if syl == 1 and len(w) >= 3 and w[-1] not in 'aeiouwxy' and w[-2] in 'aeiou' and w[-3] not in 'aeiou':
        return w + w[-1] + 'er', w + w[-1] + 'est'
    return w + 'er', w + 'est'


def _rule_verb(w):
    """返回 {k: [form]}：3 三单 / p 过去式 / d 过去分词 / i 现在分词。"""
    if not re.fullmatch(r'[a-z]{3,}', w):
        return None
    if w.endswith(('s', 'x', 'z', 'ch', 'sh', 'o')):
        third = w + 'es'
    elif w.endswith('y') and len(w) > 1 and w[-2] not in 'aeiou':
        third = w[:-1] + 'ies'
    else:
        third = w + 's'
    if w.endswith('e'):
        past, ing = w + 'd', w[:-1] + 'ing'
    elif w.endswith('y') and len(w) > 1 and w[-2] not in 'aeiou':
        past, ing = w[:-1] + 'ied', w + 'ing'
    elif _syllables(w) == 1 and len(w) >= 3 and w[-1] not in 'aeiouwxy' and w[-2] in 'aeiou' and w[-3] not in 'aeiou':
        past, ing = w + w[-1] + 'ed', w + w[-1] + 'ing'
    else:
        past, ing = w + 'ed', w + 'ing'
    return {'3': [third], 'p': [past], 'd': [past], 'i': [ing]}


def rule_forms_for_missing(rows, ecdict_rows):
    """给主词库中 ECDICT 没有变形数据的单词按保守规则补词形；返回新增条数。"""
    src = os.path.join(ROOT, 'tools', 'dictsrc_gaokao', 'dic_a.bin')
    if not os.path.isfile(src):
        return 0
    try:
        sys.path.insert(0, os.path.join(ROOT, 'tools'))
        import gen_dict_v5
        words = set(r[0].strip() for r in gen_dict_v5.load_a(src) if r[0] and ' ' not in r[0].strip())
    except Exception as e:
        print('规则补全跳过（无法读主词库）: %s' % e)
        return 0
    added = 0
    for w in sorted(words):
        if not re.fullmatch(r'[a-z]{2,}', w):
            continue
        nk = normalize_key(w)
        if nk in rows or not nk:
            continue
        row = ecdict_rows.get(nk)
        if not row:
            continue
        pos = _primary_pos(row)
        if not pos:
            continue
        forms = None
        if pos == 'n':
            if w in UNCOUNTABLE or w in CLOSED_WORDS or w in RULE_SKIP_NOUN:
                continue
            if any(len(w) > len(suf) + 2 and w.endswith(suf) for suf in UNCOUNTABLE_SUFFIX):
                continue
            p = _rule_plural(w)
            if p and p != w and len(p) <= 40:
                forms = {'s': [p]}
        elif pos == 'a':
            if w in RULE_SKIP_ADJ:
                continue
            af = _rule_adjective(w)
            if af:
                forms = {'r': [af[0]], 't': [af[1]]}
        elif pos == 'v':
            if w in CLOSED_WORDS or w in RULE_SKIP_VERB:
                continue
            forms = _rule_verb(w)
        if not forms:
            continue
        rows[nk] = (10 ** 9, w, forms)
        added += 1
    return added


# ==================== 2026-12-31：派生联想（名词→形容词 / 动词→名词） ====================
# 用 ECDICT 词性自动校验：对词形库里每个原形按后缀规则生成候选，候选必须在 ECDICT 里存在
# 且具备目标词性（adj / noun）、词频排名 <= 50000；按词频取前 2 个，避免生僻错词。
# 输出键：j=形容词、n=名词（candidates 用逗号分隔，最多 2 个）。
DERIV_RANK_MAX = 50000


def _word_rank(row):
    if not row:
        return 10 ** 9
    frq = num(row.get('frq')) or 10 ** 9
    bnc = num(row.get('bnc')) or 10 ** 9
    return min(frq, bnc)


def _pos_set(row):
    t = str(row.get('translation') or '').replace('\\n', '\n')
    p = set()
    for line in t.split('\n'):
        m = re.match(r'\s*([a-z]{1,5})\.\s*', line, re.I)
        if not m:
            continue
        tag = m.group(1).lower()
        if tag in ('n', 'pl'):
            p.add('n')
        elif tag in ('v', 'vt', 'vi'):
            p.add('v')
        elif tag in ('a', 'adj'):
            p.add('a')
    d = str(row.get('definition') or '')
    for m in re.finditer(r'(?:^|\n)(n|v|a|s|r)\.\s', d):
        q = m.group(1)
        if q == 'n':
            p.add('n')
        elif q == 'v':
            p.add('v')
        elif q in ('a', 's'):
            p.add('a')
    return p


def _adj_seq(w):
    seq = []
    def A(x):
        if x not in seq:
            seq.append(x)
    if w.endswith('e'):
        st = w[:-1]
        for suf in ('al', 'ous', 'ive', 'ic', 'ary'):
            A(st + suf)
    if w.endswith('y') and len(w) > 2:
        st = w[:-1]
        for suf in ('ical', 'ic', 'ous', 'al'):
            A(st + suf)
    if w.endswith('ce'):
        A(w[:-2] + 'tial'); A(w[:-2] + 'cial')
    if w.endswith('cy'):
        A(w[:-2] + 'tic'); A(w[:-2] + 'tical')
    if w.endswith('sis'):
        A(w[:-3] + 'tic')
    if w.endswith('ion'):
        A(w[:-3] + 'ional'); A(w[:-2] + 'al'); A(w + 'al'); A(w + 'ary')
    if (len(w) >= 3 and w[-1] not in 'aeiouwxy' and w[-2] in 'aeiou' and w[-3] not in 'aeiou'
            and len(re.findall(r'[aeiouy]+', w)) == 1):
        A(w + w[-1] + 'y')
    for suf in ('al', 'ial', 'ic', 'ical', 'ous', 'ive', 'ful', 'less', 'y', 'ish', 'ly', 'ary', 'en', 'an', 'ian', 'ese'):
        if w.endswith('e') and suf[0] in 'aeiouy':
            continue
        A(w + suf)
    return seq


def _noun_seq(w):
    seq = []
    def A(x):
        if x not in seq:
            seq.append(x)
    if w.endswith('e'):
        st = w[:-1]
        if w.endswith('de'):
            A(w[:-2] + 'sion')
        if w.endswith('te'):
            A(st + 'ion'); A(st + 'ition')
        for suf in ('ation', 'tion', 'sion', 'ion', 'ment', 'er', 'or', 'ance', 'ence', 'ure', 'al', 'y', 'ing'):
            A(st + suf)
    if w.endswith('y') and len(w) > 1:
        st = w[:-1]
        for suf in ('ication', 'ial', 'ier', 'iness'):
            A(st + suf)
    if (len(w) >= 3 and w[-1] not in 'aeiouwxy' and w[-2] in 'aeiou' and w[-3] not in 'aeiou'
            and len(re.findall(r'[aeiouy]+', w)) == 1):
        A(w + w[-1] + 'ing'); A(w + w[-1] + 'er')
    for suf in ('ation', 'tion', 'sion', 'ion', 'ment', 'er', 'or', 'ance', 'ence', 'ure', 'al', 'th', 'y', 'ing', 'ness', 'dom'):
        if w.endswith('e') and suf[0] in 'aeiouy':
            continue
        A(w + suf)
    return seq


def _pick_deriv(w, seq, valid, ecdict_rows, limit=2):
    cands = []
    seen = set([w])
    for i, s in enumerate(seq):
        if s in seen or s not in valid:
            continue
        if not re.fullmatch(r'[a-z]{2,40}', s):
            continue
        seen.add(s)
        rk = _word_rank(ecdict_rows.get(s))
        if rk > DERIV_RANK_MAX:
            continue
        cands.append((rk, i, s))
    cands.sort()
    return [c[2] for c in cands[:limit]]


def add_derivations(rows, ecdict_rows):
    pos_map = {}
    for w, row in ecdict_rows.items():
        if not re.fullmatch(r'[a-z]{2,40}', w):
            continue
        p = _pos_set(row)
        if p:
            pos_map[w] = p
    adj_set = set(w for w, p in pos_map.items() if 'a' in p)
    noun_set = set(w for w, p in pos_map.items() if 'n' in p)
    added = 0
    for nk in list(rows.keys()):
        if not re.fullmatch(r'[a-z]{2,40}', nk):
            continue
        p = pos_map.get(nk)
        if not p:
            continue
        score, w, forms = rows[nk]
        changed = False
        if 'n' in p:
            cands = _pick_deriv(nk, _adj_seq(nk), adj_set, ecdict_rows, 2)
            if cands:
                forms['j'] = cands
                changed = True
        if 'v' in p:
            cands = _pick_deriv(nk, _noun_seq(nk), noun_set, ecdict_rows, 2)
            if cands:
                forms['n'] = cands
                changed = True
        if changed:
            added += 1
    return added


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--zip', default=DEFAULT_ZIP)
    args = ap.parse_args()

    # nk -> (rank, word, exchange)
    rows = {}
    ecdict_rows = {}
    with zipfile.ZipFile(args.zip) as z:
        fobj = z.open('ECDICT-master/ecdict.csv')
        reader = csv.DictReader(io.TextIOWrapper(fobj, encoding='utf-8', errors='replace', newline=''))
        for row in reader:
            w = (row.get('word') or '').strip()
            ex = (row.get('exchange') or '').strip()
            nk0 = normalize_key(w)
            # 优先保留精确单词行（避免 "care less" 这类短语行抢占 "careless" 的词性/词频）
            if nk0:
                prev0 = ecdict_rows.get(nk0)
                if prev0 is None or (w.lower() == nk0 and str(prev0.get('word') or '').strip().lower() != nk0):
                    ecdict_rows[nk0] = row
            if not ex or not word_ok(w) or ' ' in w:
                continue
            nk = normalize_key(w)
            if not nk or len(nk) > 40:
                continue
            rk = min(num(row.get('frq')) or 10 ** 9, num(row.get('bnc')) or 10 ** 9)
            tag = row.get('tag') or ''
            forms = parse_exchange(ex)
            if not forms:
                continue
            score = rk - (20000 if tag else 0)
            prev = rows.get(nk)
            if prev is None or score < prev[0]:
                rows[nk] = (score, w.lower(), forms)

    rule_added = rule_forms_for_missing(rows, ecdict_rows)
    deriv_added = add_derivations(rows, ecdict_rows)

    # 组织每行：原形|s=..|3=..|p=..|d=..|i=..|r=..|t=..
    buckets = collections.defaultdict(list)
    for nk in sorted(rows.keys()):
        _, w, forms = rows[nk]
        segs = [w]
        for k in FORM_KEYS:
            fl = forms.get(k)
            if fl:
                segs.append(k + '=' + ','.join(fl[:3]))
        line = '|'.join(segs)
        if len(line.encode('utf-8')) > 320:
            continue
        buckets[bucket_of(nk)].append((nk, line))

    if not os.path.isdir(OUT_DIR):
        os.makedirs(OUT_DIR)
    max_bucket = 0
    overflow = 0
    total_lines = 0
    for b in range(BUCKET_N):
        lines = buckets.get(b, [])
        # 桶内按 nk 排序，稳定输出
        lines.sort()
        buf = []
        size = 0
        for nk, line in lines:
            lb = len((line + '\n').encode('utf-8'))
            if size + lb > 4090:
                overflow += 1
                continue
            buf.append(line)
            size += lb
        total_lines += len(buf)
        if size > max_bucket:
            max_bucket = size
        with io.open(os.path.join(OUT_DIR, 'b%d.txt' % b), 'w', encoding='utf-8', newline='\n') as fh:
            fh.write('\n'.join(buf))
            if buf:
                fh.write('\n')
    print('word_forms 写入 %d 条（桶 %d 个，最大桶 %d B，超 4090B 跳过 %d 条；其中规则补全 %d 条、派生联想 %d 条）' % (total_lines, BUCKET_N, max_bucket, overflow, rule_added, deriv_added))


if __name__ == '__main__':
    main()
