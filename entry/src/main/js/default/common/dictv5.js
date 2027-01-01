/*
 * dictv5.js —— 词典读取 / 查找引擎（完整版）
 *
 * 核心查词（lookup / parseEntry / normalizeKey 及 readText 4096 分块降级链路）已抽到
 * dictv5_core.js（show_word 只查词的页面改引 core，避免页面快照堆 64KB 溢出）；
 * 本文件保留全部导出（named + default），行为与原来一致（tiny 分支无 lemma/forms）。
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

/* 英文精确查词（回调原始 V5 value 字符串或 null）：
 * 顺序：en 精确 -> en_b 精确(allowExt 时)；tiny 分支不含词形还原，仅查精确词条。*/
export function lookupEnRaw(baseEn, baseEnB, word, allowExt, then) {
    var settled = false;
    var tmr = null;
    var finish = function (val) {
        if (settled) { return; }
        settled = true;
        if (tmr) { clearTimeout(tmr); tmr = null; }
        if (then) { then(val || null); }
    };
    tmr = setTimeout(function () { finish(null); }, 11000);

    try {
        lookup(baseEn, word, function (m, k, v) {
            if (m && v) { finish(v); return; }
            if (!allowExt || !baseEnB) { finish(null); return; }
            lookup(baseEnB, word, function (m2, k2, v2) {
                finish((m2 && v2) ? v2 : null);
            });
        });
    } catch (e) {
        finish(null);
    }
}

/* 同上，直接返回 parseEntry 后的对象（cb(objOrNull)） */
export function lookupEnObj(baseEn, baseEnB, word, allowExt, then) {
    lookupEnRaw(baseEn, baseEnB, word, allowExt, function (val) {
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
    lookupEnRaw: lookupEnRaw,
    lookupEnObj: lookupEnObj,
    readFileSlice: readFileSlice,
    readWholeText: readWholeText
};
