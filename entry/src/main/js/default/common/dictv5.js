/*
 * dictv5.js —— 词典读取 / 查找 / lemma / 词形联想引擎（完整版）
 *
 * 核心查词（lookup / parseEntry / normalizeKey 及 readText 4096 分块降级链路）已抽到
 * dictv5_core.js（show_word 等只查词的页面改引 core，避免页面快照堆 64KB 溢出）；
 * 本文件保留全部导出（named + default），行为与原来一致。
 *
 * 词典格式：rawfile/dictv5/en/key<d>.dat + value<d>.dat
 *   key0.dat 分块读全 → 逐字符下钻 → 父条目给的 (offset,length) 精确读下一层
 *   → 遇到 '_' 叶子记 bestMatch → value<depth>.dat 取释义
 * 相对官方 demo 的改动（真机踩坑）：
 *   ① 顶层 import @system.file（不是 $app.getImports().file）
 *   ② key0 分块读全（官方只读 1024 B 会漏首字符）
 *   ③ readText position/length 是字节；分块推进按 UTF-8 字节
 *   ④ success 回调形参兼容 {text} 与裸串
 *   ⑤ 单次 readText 1.2s 超时 + 整条查询 8s 总超时
 *   ⑥ 全文件禁止正则字面量（jerry-snapshot 不支持 Regexp ⇒ 不产 .bc ⇒ 黑屏）
 *
 * 生成器：tools/gen_dict_v5.py   自测：tools/test_dict_v5.py
 */
import { normalizeKey, readOnce, readRange, readWhole, lookup, parseEntry, CHUNK } from './dictv5_core.js';
export { normalizeKey, lookup, parseEntry };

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
