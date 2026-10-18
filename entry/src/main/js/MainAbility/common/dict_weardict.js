/*
 * dict_weardict.js —— 腕上词典 6.4.0 的数据，放在 resources/rawfile/dict/
 *
 * ★ 表端路径：internal://app/rawfile/dict/
 *   ⚠️ 必须带 /app（lite 铁律，少写会静默失败）
 *   ⚠️ 不要再用腕上词典原版的 `..\..\run\<bundleName>\assets\js\...` ——
 *      那条路要先探测 bundleName（写占位→list→逐个 get 试），
 *      而 lite 上这种「猜路径」的 file.get 可能既不 success 也不 fail ⇒ 查询永远卡在「正在查询」。
 *
 * ★ 数据格式（已对照原版 search_word.js 逐行核实）
 *   map = dic_a_<首字母>_map.bin，JSON：{ "p": [[length, position], ...] }
 *         ⚠️ 键是**第二个字母**，不是首字母！首字母只决定读哪个 map 文件。
 *         ⚠️ 值是**块数组**，同一第二位字母可能切多块，必须逐块找。
 *   data = dic_a.bin 的 [position, position+length) 字节区间，按 `|` 分字段
 *          dic_a：词 | 词性 | 释义 | 例句 | 例句翻译   （5 个/条）
 *          dic_b：词 | 释义                        （2 个/条，10 万条兜底）
 *
 * ★ 三条铁律（都踩过）
 *   ① readText 的 position/length 是**字节**，推进要用「请求的字节数」，不能用返回串的 length。
 *   ② 每层文件 I/O 都要挂超时兜底 —— lite 上 readText 可能既不 success 也不 fail。
 *   ③ 全文件**不许出现正则字面量** —— jerry-snapshot 不支持 Regexp，整页快照会失败。
 */
import file from '@system.file';

var DICT_DIR = 'internal://app/rawfile/dict/';
var LIMIT_CHUNK = 4096;       /* readText 单次上限 */
var T_CHUNK = 2500;           /* 单块 readText 超时 */

/* 去首尾空白（手写，绝不用正则）*/
function trimStr(s) {
  var t = String(s || '');
  var i = 0;
  var j = t.length;
  var c = 0;
  while (i < j) {
    c = t.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13) { i++; } else { break; }
  }
  while (j > i) {
    c = t.charCodeAt(j - 1);
    if (c === 32 || c === 9 || c === 10 || c === 13) { j--; } else { break; }
  }
  return t.substring(i, j);
}

/* 分块读一段字节区间（position/length 都是字节 ✓）*/
function readChunked(uri, position, length, cb) {
  var acc = '';
  var pos = position;
  var left = length;
  var guard = 0;
  var done = false;
  var fin = function () {
    if (done) { return; }
    done = true;
    cb(acc);
  };
  var step = function () {
    if (left <= 0 || guard > 64) { fin(); return; }
    guard++;
    var ask = left > LIMIT_CHUNK ? LIMIT_CHUNK : left;
    var settled = false;
    try {
      setTimeout(function () {
        if (!settled) { settled = true; fin(); }
      }, T_CHUNK);
    } catch (e) {}
    file.readText({
      uri: uri,
      position: pos,
      length: ask,
      success: function (d) {
        if (settled) { return; }
        settled = true;
        var t = (d && d.text) || '';
        if (!t) { fin(); return; }
        acc += t;
        pos += ask;          /* ★ 按请求字节数推进 */
        left -= ask;
        step();
      },
      fail: function () {
        if (settled) { return; }
        settled = true;
        fin();
      }
    });
  };
  step();
}

/* 读整个 map 文件。
 * ⚠️ 不用 file.get —— 本工程实测它不可靠（lookup.js 里有同样的结论）。
 * map 都是纯 ASCII 的 JSON，最大 1615 B ⇒ 一次 readText(0, 4096) 必然读完；
 * 万一正好 4096 再多读一块。ASCII 下字符数 == 字节数，进度推进安全。*/
function readMap(uri, cb) {
  var acc = '';
  var pos = 0;
  var guard = 0;
  var done = false;
  var fin = function () {
    if (done) { return; }
    done = true;
    cb(acc);
  };
  var step = function () {
    if (guard > 4) { fin(); return; }
    guard++;
    var settled = false;
    try {
      setTimeout(function () {
        if (!settled) { settled = true; fin(); }
      }, T_CHUNK);
    } catch (e) {}
    file.readText({
      uri: uri,
      position: pos,
      length: LIMIT_CHUNK,
      success: function (d) {
        if (settled) { return; }
        settled = true;
        var t = (d && d.text) || '';
        if (!t) { fin(); return; }
        acc += t;
        if (t.length < LIMIT_CHUNK) { fin(); return; }
        pos += LIMIT_CHUNK;
        step();
      },
      fail: function () {
        if (settled) { return; }
        settled = true;
        fin();
      }
    });
  };
  step();
}

/* 归一化：小写 + 去连字符/撇号/空格 */
function norm(s) {
  var t = String(s || '').toLowerCase();
  var out = '';
  var i = 0;
  var c = '';
  for (i = 0; i < t.length; i++) {
    c = t.charAt(i);
    if (c !== '-' && c !== "'" && c !== ' ' && c !== '\u3000') { out += c; }
  }
  return out;
}

/* 在数据块里找词：先精确、再归一化。stride = 每条字段数 */
function matchIn(text, raw, lower, stride) {
  var dict = text.split('|');
  var hit = -1;
  var i = 0;
  for (i = 0; i < dict.length; i += stride) {
    if (dict[i] === lower || dict[i] === raw) { hit = i; break; }
  }
  if (hit < 0) {
    var nw = norm(raw);
    for (i = 0; i < dict.length; i += stride) {
      if (norm(dict[i]) === nw) { hit = i; break; }
    }
  }
  if (hit < 0) { return null; }
  if (stride >= 5) {
    var part = dict[hit + 1] || '';
    var mean = dict[hit + 2] || '';
    return {
      words: dict[hit],
      part: part,
      mean: part ? (part + ' ' + mean) : mean,
      ex: dict[hit + 3] || '',
      tran: dict[hit + 4] || ''
    };
  }
  return {
    words: dict[hit],
    part: '',
    mean: dict[hit + 1] || '',
    ex: '',
    tran: ''
  };
}

/* 在某一部词典里查 */
function lookupIn(dictName, stride, raw, lower, cb) {
  var first = lower.charAt(0);
  if (first < 'a' || first > 'z') { cb(null, 'noword'); return; }
  readMap(DICT_DIR + dictName + '_' + first + '_map.bin', function (txt) {
    if (!txt) { cb(null, 'nofile'); return; }
    var m = null;
    try { m = JSON.parse(txt); } catch (e) { m = null; }
    if (!m) { cb(null, 'nofile'); return; }

    /* ★ 键是第二个字母（数字 → 'a'，没有第二位 → 'a'）*/
    var second = lower.charAt(1);
    if (!second) { second = 'a'; }
    if (second >= '0' && second <= '9') { second = 'a'; }

    var blocks = m[second];
    if (!blocks || !blocks.length) { cb(null, 'noword'); return; }
    nextBlock(blocks, 0);
  });

  function nextBlock(blocks, i) {
    if (i >= blocks.length) { cb(null, 'noword'); return; }
    var L = blocks[i][0];
    var P = blocks[i][1];
    if (!L || L <= 0) { nextBlock(blocks, i + 1); return; }
    readChunked(DICT_DIR + dictName + '.bin', P, L, function (text) {
      if (!text) { nextBlock(blocks, i + 1); return; }
      var r = matchIn(text, raw, lower, stride);
      if (r) { cb(r, ''); return; }
      nextBlock(blocks, i + 1);
    });
  }
}

/**
 * 英汉查词：先 dic_a（1 万条，带例句）→ 未命中再 dic_b（10 万条，只有释义）。
 * cb(result|null, reason)  reason: '' | 'nofile' | 'noword' | 'timeout'
 */
export function lookup(word, cb) {
  var raw = trimStr(word);
  var lower = raw.toLowerCase();
  if (!raw) { cb(null, 'noword'); return; }

  lookupIn('dic_a', 5, raw, lower, function (r, why) {
    if (r) { cb(r, ''); return; }
    lookupIn('dic_b', 2, raw, lower, function (r2, why2) {
      if (r2) { cb(r2, ''); return; }
      cb(null, why2 || why || 'noword');
    });
  });
}

/* 兼容旧调用（路径已固定为 rawfile，不再探测 bundleName）*/
export function detectBundleName(cb) {
  if (cb) { cb('rawfile'); }
}

export default { detectBundleName: detectBundleName, lookup: lookup };
