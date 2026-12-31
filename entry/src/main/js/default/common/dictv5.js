/*
 * dictv5.js —— devdemo 的 lookupDictV5 引擎（kqakqakqa/hmlitewearable_devdemo）
 *
 * 词典格式：rawfile/dictv5/en/key<d>.dat + value<d>.dat
 *   key0.dat 分块读全 → 逐字符下钻 → 父条目给的 (offset,length) 精确读下一层
 *   → 遇到 '_' 叶子记 bestMatch → value<depth>.dat 取释义
 *
 * 相对官方 demo 的改动（都是真机踩过的坑）：
 *   ① 官方用 `$app.getImports().file`；本工程用顶层 `import File from '@system.file'`
 *   ② 官方 key0 固定读 1024 B；这里**分块读全**（中文首字多时会读漏）
 *   ③ readText 的 position/length 是**字节**：分块推进按 UTF-8 字节算，不用 t.length
 *   ④ 回调形参兼容：success(d) 可能是 {text:"..."} 也可能是裸字符串
 *   ⑤ 每次 readText 挂 1.2s 单次超时 + 整条查询 8s 总超时（lite 可能不回调）
 *   ⑥ 全文件**禁止正则字面量**（jerry-snapshot 不支持 Regexp ⇒ 不产 .bc ⇒ 黑屏）
 *
 * 生成器：tools/gen_dict_v5.py   自测：tools/test_dict_v5.py
 */
import File from '@system.file';

var SEP_ENTRY = '\u001e';
var SEP_OFFLEN = '\u001f';
var CHUNK = 4096;
var ONE_READ_TIMEOUT = 1200;
var TOTAL_TIMEOUT = 8000;

function textOf(d) {
    if (d === undefined || d === null) { return ''; }
    if (typeof d === 'string') { return d; }
    if (d.text !== undefined) { return d.text || ''; }
    return '';
}

/* UTF-8 字节长度（不能用正则；surrogate pair 两个 unit 各算 2 = 4 字节）*/
function utf8Len(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c < 0x80) { n += 1; }
        else if (c < 0x800) { n += 2; }
        else if (c >= 0xD800 && c <= 0xDFFF) { n += 2; }
        else { n += 3; }
    }
    return n;
}

function from94(s) {
    var r = 0;
    for (var i = 0; i < s.length; i++) {
        r = r * 94 + (s.charCodeAt(i) - 33);
    }
    return r;
}

/* 查询键归一化：小写 + 去连字符/撇号/空格（xray <-> X-ray <-> x ray）*/
export function normalizeKey(s) {
    var src = String(s || '').toLowerCase();
    var out = '';
    for (var i = 0; i < src.length; i++) {
        var c = src.charAt(i);
        if (c !== '-' && c !== "'" && c !== '\u2019' && c !== ' ' && c !== '\u3000') {
            out += c;
        }
    }
    return out;
}

/* 单次 readText（带超时 + settled 守卫），回调 (text) */
function readOnce(uri, position, length, cb) {
    var settled = false;
    var done = function (t) {
        if (settled) { return; }
        settled = true;
        cb(t);
    };
    try {
        var opt = {
            uri: uri,
            success: function (d) { done(textOf(d)); },
            fail: function () { done(''); }
        };
        /* ★ 2026-11-15：position/length **只在需要时传**。
         *   真机 readText 对「请求长度 > 文件实际长度」会直接 fail
         *   （key0.dat 只有 173~275 B，却请求 4096 ⇒ fail ⇒ 整棵树读不出来）。
         *   不传 length 时真机按文件头读（≤4096 或全部），这是最保险的取法。*/
        if (position !== undefined && position !== null) { opt.position = position; }
        if (length !== undefined && length !== null) { opt.length = length; }
        File.readText(opt);
    } catch (e) {
        done('');
    }
    setTimeout(function () { done(''); }, ONE_READ_TIMEOUT);
}

/* 按字节分块读完一个区间（区间可能跨多块，但每块按完整 UTF-8 边界生成）*/
function readRange(uri, position, length, cb) {
    var acc = '';
    var i = 0;
    var finished = false;
    var finish = function () {
        if (finished) { return; }
        finished = true;
        cb(acc);
    };
    var part = function () {
        if (finished) { return; }
        var remaining = length - i * CHUNK;
        if (remaining <= 0) { finish(); return; }
        var ask = remaining > CHUNK ? CHUNK : remaining;
        readOnce(uri, position + i * CHUNK, ask, function (t) {
            if (finished) { return; }
            if (!t) { finish(); return; }
            acc += t;
            if (utf8Len(t) < ask) { finish(); return; }
            i++;
            setTimeout(part, 0);
        });
    };
    part();
}

/* key0.dat 读到不满一屏为止（官方 demo 只读 1024 B，会漏掉后面的首字符）
 * ★ 首块不传 position/length 裸读：真机对「length > 文件长度」直接 fail。
 * ★ 后续块固定 4096 会在末块越过文件尾 ⇒ 同样 fail ⇒
 *   降级成「只传 position、不传 length」再读一次取剩余；
 *   只有明显不足一块才认作尾块，避免真机忽略 position 时重复累加。*/
function readWhole(uri, cb) {
    var acc = '';
    var pos = 0;
    var guard = 0;
    var finished = false;
    var finish = function () {
        if (finished) { return; }
        finished = true;
        cb(acc);
    };
    /* ★ 2026-12-20 修正：首块回到**显式 position:0 + length:4096**
     *   （11-14 真机验收英文可用时就是这种写法；lite 的 length 上限 4096，
     *    超过文件大小会按实际内容返回，不会 fail）。
     *   仍保留两级降级：full(4096) 失败/空 → small(1024) → bare(不传 length)。
     *   这样两种真机语义都覆盖：正常走 full 一次读完；若设备确实对越界 length
     *   返回 fail，会自动降级，不会把整棵树读空。*/
    var step = function (mode) {
        if (finished) { return; }
        if (guard > 64) { finish(); return; }
        guard++;
        var p = pos > 0 ? pos : null;
        var len = null;
        if (mode === 'full') { p = 0; len = CHUNK; }
        else if (mode === 'small') { p = 0; len = 1024; }
        else if (mode === 'chunk') { p = pos; len = CHUNK; }
        readOnce(uri, p, len, function (t) {
            if (finished) { return; }
            if (mode === 'bare') {
                if (t && utf8Len(t) < CHUNK) { acc += t; }
                finish(); return;
            }
            var ask = mode === 'small' ? 1024 : CHUNK;
            if (!t) {
                if (mode === 'full') { setTimeout(function () { step('small'); }, 0); return; }
                if (mode === 'small') { setTimeout(function () { step('bare'); }, 0); return; }
                if (mode === 'chunk') { setTimeout(function () { step('bare'); }, 0); return; }
                finish(); return;
            }
            acc += t;
            var n = utf8Len(t);
            if (n < ask) { finish(); return; }
            pos += n;
            setTimeout(function () { step('chunk'); }, 0);
        });
    };
    step('full');
}
export function lookup(baseDir, key, then) {
    var search = normalizeKey(key);
    var depth = 0;
    var best = null;
    var done = false;

    var finish = function (value) {
        if (done) { return; }
        done = true;
        if (then) {
            then(depth === search.length, best ? best.key : '', value);
        }
    };

    var finishBest = function () {
        if (done) { return; }
        if (!best) { finish(null); return; }
        readRange(baseDir + '/value' + best.depth + '.dat', best.off, best.len, function (v) {
            finish(v || null);
        });
    };

    var handle = function (text) {
        if (done) { return; }
        var target = depth < search.length ? search.charAt(depth) : null;
        var next = null;
        var entries = String(text || '').split(SEP_ENTRY);
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            if (!entry) { continue; }
            var ch = entry.charAt(0);
            var parts = entry.substring(1).split(SEP_OFFLEN);
            if (parts.length < 2) { continue; }
            var off = from94(parts[0]);
            var len = from94(parts[1]);
            if (ch === '_') {
                best = { off: off, len: len, depth: depth, key: search.substring(0, depth) };
            }
            if (target !== null && ch === target) {
                next = { off: off, len: len };
                break;
            }
        }
        if (!next) { finishBest(); return; }
        if (depth > 64) { finishBest(); return; }
        depth++;
        readRange(baseDir + '/key' + depth + '.dat', next.off, next.len, handle);
    };

    setTimeout(function () {
        if (!done) {
            console.log('[LT] V5:总超时 词=' + key + ' depth=' + depth);
            finishBest();
        }
    }, TOTAL_TIMEOUT);

    if (!search) { finish(null); return; }
    readWhole(baseDir + '/key0.dat', handle);
}

/* 解析词条取值 → 页面统一对象（search_word 与 show_word 共用）
 *   A|word|part|phonetic|mean|ex|tran|relWord1|relMean1|...
 *   B|word|mean|relWord1|relMean1|...
 */
export function parseEntry(v) {
    var p = String(v || '').split('|');
    if (p.length < 3) { return null; }
    var rel = [];
    var start = 0;
    var obj = null;
    if (p[0] === 'A' && p.length >= 7) {
        obj = {
            words: p[1], part: p[2], phonetic: p[3], frequency: '',
            mean: p[4], ex: p[5], tran: p[6], extra: '',
            type: 'a', related: rel
        };
        start = 7;
    } else if (p[0] === 'B') {
        obj = {
            words: p[1], part: '', phonetic: '', frequency: '',
            mean: p[2], ex: '', tran: '', extra: '',
            type: 'b', related: rel
        };
        start = 3;
    } else {
        return null;
    }
    for (var i = start; i + 1 < p.length && rel.length < 6; i += 2) {
        if (p[i]) { rel.push({ words: p[i], mean: p[i + 1] || '' }); }
    }
    return obj;
}

/* 中文反查：与英文同一套 V5 树，只是键前面多一个 ASCII 桶字符
 *   （首字有两千多个，直接当第一层会把 key0 撑爆；40 个桶字符足够分散）
 *   语义是**从头匹配**：输「苹果」✓、「苹」✓（前缀）、「果」✗ */
export function lookupCn(baseDir, q, then) {
    var s = String(q || '');
    if (!s) {
        then(false, '', null);
        return;
    }
    /* ⚠️ 桶字符只用 0-9a-z：lookup() 内部会 toLowerCase()，大写桶字符会被打小写
     *   ⇒ 键永远对不上（「大流行」查不到就是这个原因）。*/
    var SAFE36 = '0123456789abcdefghijklmnopqrstuvwxyz';
    var head = SAFE36.charAt(s.charCodeAt(0) % 36);
    lookup(baseDir, head + s, then);
}

/* ---------------- 2026-12-26 考纲扩充：词形还原（lemma 哈希桶） ---------------- */

function lemmaBucketOf(nk) {
    var h = 0;
    for (var i = 0; i < nk.length; i++) {
        h = (h * 31 + nk.charCodeAt(i)) & 255;
    }
    return h;
}

/* 查变形词对应的原形（rawfile/lemma/b0..b255.txt，每桶 <4096B 一次读全），回调 cb(原形或'') */
export function lookupLemma(baseLemmaDir, word, cb) {
    var nk = normalizeKey(word);
    if (!baseLemmaDir || !nk) { cb(''); return; }
    var uri = baseLemmaDir + '/b' + lemmaBucketOf(nk) + '.txt';
    var settled = false;
    var tmr = null;
    var finish = function (w) {
        if (settled) { return; }
        settled = true;
        if (tmr) { clearTimeout(tmr); tmr = null; }
        cb(w || '');
    };
    var parseText = function (txt) {
        if (!txt) { return false; }
        var lines = String(txt).split('\n');
        for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (ln.length > nk.length && ln.charAt(nk.length) === '=' &&
                ln.substring(0, nk.length) === nk) {
                finish(ln.substring(nk.length + 1));
                return true;
            }
        }
        return false;
    };
    tmr = setTimeout(function () { finish(''); }, 2500);
    readOnce(uri, 0, CHUNK, function (t) {
        if (settled) { return; }
        if (t && parseText(t)) { return; }
        if (t) { finish(''); return; }
        /* 首块失败时降级裸读一次 */
        readOnce(uri, null, null, function (t2) {
            if (settled) { return; }
            if (t2 && parseText(t2)) { return; }
            finish('');
        });
    });
}

/* ---------------- 2026-12-26 英文查词「联想」：词形变化（rawfile/word_forms 哈希桶） ---------------- */

function formsBucketOf(nk) {
    var h = 0;
    for (var i = 0; i < nk.length; i++) {
        h = (h * 31 + nk.charCodeAt(i)) & 1023;
    }
    return h;
}

var FORM_KEYS = ['s', '3', 'p', 'd', 'i', 'r', 't', 'j', 'n'];
var FORM_LABELS = { s: '复数', '3': '三单', p: '过去式', d: '过去分词', i: '现在分词', r: '比较级', t: '最高级', j: '形容词', n: '名词' };

function trimForm(s) {
    var str = String(s || '');
    var a = 0, b = str.length - 1;
    while (a <= b && str.charCodeAt(a) <= 32) { a++; }
    while (b >= a && str.charCodeAt(b) <= 32) { b--; }
    return a <= b ? str.substring(a, b + 1) : '';
}

/* 解析一行：原形|s=apples|3=... -> [{w:'apples',label:'复数'}, ...]
 * 顺序 s,3,p,d,i,r,t；同值去重；等于原词本身的跳过；最多 8 项 */
function buildForms(nk, line) {
    var parts = String(line || '').split('|');
    var out = [];
    var seen = {};
    seen[nk] = 1;
    var baseKey = normalizeKey(parts[0] || '');
    if (baseKey) { seen[baseKey] = 1; }
    var vals = {};
    for (var i = 1; i < parts.length; i++) {
        var seg = parts[i];
        if (!seg) { continue; }
        var eq = seg.indexOf('=');
        if (eq <= 0 || eq >= seg.length - 1) { continue; }
        var fk = seg.substring(0, eq);
        var v = seg.substring(eq + 1);
        if (!v) { continue; }
        if (vals[fk]) { vals[fk] += ',' + v; } else { vals[fk] = v; }
    }
    var add = function (raw, label) {
        var w = trimForm(raw);
        if (!w || out.length >= 12) { return; }
        var lk = w.toLowerCase();
        if (seen[lk]) { return; }
        seen[lk] = 1;
        out.push({ w: w, label: label });
    };
    for (var j = 0; j < FORM_KEYS.length; j++) {
        var key = FORM_KEYS[j];
        var rawVal = vals[key];
        if (!rawVal) { continue; }
        var vs = rawVal.split(',');
        for (var m = 0; m < vs.length; m++) {
            add(vs[m], FORM_LABELS[key]);
        }
    }
    return out;
}

/* 查英文词形变化：rawfile/word_forms/b0..b1023.txt（每桶 <4096B 一次读全），回调 cb(数组) */
export function lookupForms(baseFormsDir, word, cb) {
    var nk = normalizeKey(word);
    var settled = false;
    var tmr = null;
    var finish = function (arr) {
        if (settled) { return; }
        settled = true;
        if (tmr) { clearTimeout(tmr); tmr = null; }
        if (cb) { cb(arr || []); }
    };
    if (!baseFormsDir || !nk) { finish([]); return; }
    var uri = baseFormsDir + '/b' + formsBucketOf(nk) + '.txt';
    /* 先按 nk+'|' 严格前缀找；找不到再按「行首原形 normalizeKey 后 === nk」兜底
     * （生成器按 nk 入桶，但行首保留原形写法：x-ray|s=x-rays 在 bucket(xray) 里，
     *   严格前缀永远匹配不到，这 3200+ 条带连字符的词会整批丢联想）*/
    var parseText = function (txt) {
        if (!txt) { return false; }
        var lines = String(txt).split('\n');
        var prefix = nk + '|';
        for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (ln && ln.charAt(ln.length - 1) === '\r') { ln = ln.substring(0, ln.length - 1); }
            if (!ln) { continue; }
            if (ln.length > prefix.length && ln.indexOf(prefix) === 0) {
                finish(buildForms(nk, ln));
                return true;
            }
        }
        for (var j = 0; j < lines.length; j++) {
            var ln2 = lines[j];
            if (ln2 && ln2.charAt(ln2.length - 1) === '\r') { ln2 = ln2.substring(0, ln2.length - 1); }
            if (!ln2) { continue; }
            var bar = ln2.indexOf('|');
            if (bar <= 0) { continue; }
            if (normalizeKey(ln2.substring(0, bar)) === nk) {
                finish(buildForms(nk, ln2));
                return true;
            }
        }
        return false;
    };
    tmr = setTimeout(function () { finish([]); }, 2500);
    readOnce(uri, 0, CHUNK, function (t) {
        if (settled) { return; }
        if (t && parseText(t)) { return; }
        if (t) { finish([]); return; }
        /* 首块失败时降级裸读一次 */
        readOnce(uri, null, null, function (t2) {
            if (settled) { return; }
            if (t2 && parseText(t2)) { return; }
            finish([]);
        });
    });
}

/* 英文精确查词 + 变形还原回退（回调原始 V5 value 字符串或 null）：
 * 顺序：en 精确 -> en_b 精确(allowExt 时) -> lemma 找原形 -> 原形的 en -> en_b
 * 只处理「本身没有精确词条」的变形（如 went->go），不会把已有词条的词强行改写。*/
export function lookupEnRaw(baseEn, baseEnB, baseLemma, word, allowExt, then) {
    var settled = false;
    var tmr = null;
    var finish = function (val) {
        if (settled) { return; }
        settled = true;
        if (tmr) { clearTimeout(tmr); tmr = null; }
        if (then) { then(val || null); }
    };
    tmr = setTimeout(function () { finish(null); }, 11000);

    var lookupExactB = function (w, onMiss) {
        if (!allowExt || !baseEnB) { onMiss(); return; }
        lookup(baseEnB, w, function (m, k, v) {
            if (m && v) { finish(v); } else { onMiss(); }
        });
    };
    var tryLemma = function () {
        if (!baseLemma) { finish(null); return; }
        lookupLemma(baseLemma, word, function (baseW) {
            if (settled) { return; }
            var bwKey = normalizeKey(baseW);
            if (!baseW || !bwKey || bwKey === normalizeKey(word)) { finish(null); return; }
            lookup(baseEn, bwKey, function (m3, k3, v3) {
                if (m3 && v3) { finish(v3); }
                else { lookupExactB(bwKey, function () { finish(null); }); }
            });
        });
    };
    try {
        lookup(baseEn, word, function (m, k, v) {
            if (m && v) { finish(v); }
            else { lookupExactB(word, tryLemma); }
        });
    } catch (e) {
        finish(null);
    }
}

/* 同上，直接返回 parseEntry 后的对象（cb(objOrNull)） */
export function lookupEnObj(baseEn, baseEnB, baseLemma, word, allowExt, then) {
    lookupEnRaw(baseEn, baseEnB, baseLemma, word, allowExt, function (val) {
        if (!val) { then(null); return; }
        var obj = parseEntry(val);
        then(obj);
    });
}

/* 通用只读文本区间（按 UTF-8 字节偏移，length<=4096 场景直接用；带 6s 超时兜底） */
export function readFileSlice(uri, position, length, cb) {
    var done = false;
    var tmr = null;
    var finish = function (t) {
        if (done) { return; }
        done = true;
        if (tmr) { clearTimeout(tmr); tmr = null; }
        cb(t || '');
    };
    tmr = setTimeout(function () { finish(''); }, 6000);
    readRange(uri, position || 0, length || 0, function (t) { finish(t); });
}

/* 读取小文本文件全文（走真机验证过的 full4096 -> small1024 -> bare 降级链） */
export function readWholeText(uri, cb) {
    readWhole(uri, cb);
}

export default {
    lookup: lookup,
    lookupCn: lookupCn,
    normalizeKey: normalizeKey,
    parseEntry: parseEntry,
    lookupLemma: lookupLemma,
    lookupForms: lookupForms,
    lookupEnRaw: lookupEnRaw,
    lookupEnObj: lookupEnObj,
    readFileSlice: readFileSlice,
    readWholeText: readWholeText
};
