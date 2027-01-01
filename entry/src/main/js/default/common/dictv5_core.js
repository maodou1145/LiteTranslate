/*
 * dictv5_core.js —— V5 词典树读取核心（lookup / parseEntry / normalizeKey + readText 分块链路）
 * 从 dictv5.js 拆出，供 show_word 等只需查词/解析的页面轻量引用（页面 JS 会整份编进快照，
 * 快照堆仅 64KB：show_word 全量引 dictv5 会 ERR_OUT_OF_MEMORY 失败不产 .bc）。
 * dictv5.js 从本文件 import 并 re-export 相应符号，其余能力（lookupCn/lemma/forms/...）保持不变。
 * 格式与真机踩坑说明见 dictv5.js 顶部注释。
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

export { CHUNK };
