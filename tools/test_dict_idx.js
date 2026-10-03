/*
 * 离线验证 index.js 的「稀疏索引 + 按需分段读」算法。
 * 用 Node 的 Buffer 切片模拟 @system.file.readText 的 {position, length}（单位=字节）。
 * 复刻 index.js 里的 strToInt / dictParseIdx / dictSegIndex / dictFindInSeg / lookupIn。
 *
 * 对两份数据各跑一遍：
 *   ① dict.txt   英汉词库（5000 词，行 = 单词|音标|释义）
 *   ② dict_cn.txt 中文反查表（行 = 中文词|英文1,英文2）
 */
const fs = require('fs');
const path = require('path');

const RAWFILE = 'H:/LiteTranslate/entry/src/main/resources/rawfile';

function strToInt(s) {
  var v = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 48 || c > 57) break;
    v = v * 10 + (c - 48);
  }
  return v;
}

function dictParseIdx(txt) {
  if (!txt) return null;
  var lines = txt.split('\n');
  if (lines.length < 4) return null;
  var hdr = lines[0].split('|');
  if (hdr.length < 3) return null;
  var total = strToInt(hdr[0]), rows = strToInt(hdr[1]), cnt = strToInt(hdr[2]);
  if (total <= 0 || rows <= 0 || cnt < 2) return null;
  var samp = [];
  for (var i = 1; i < lines.length; i++) {
    var ln = lines[i];
    if (!ln) continue;
    var p = ln.indexOf('|');
    if (p <= 0) continue;
    var word = ln.substring(p + 1);
    if (!word) continue;
    samp.push({ off: strToInt(ln.substring(0, p)), word: word });
  }
  if (samp.length !== cnt) return null;
  return { samp: samp, total: total, rows: rows };
}

function dictSegIndex(samp, w) {
  var lo = 0, hi = samp.length - 1, hit = -1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (samp[mid].word <= w) { hit = mid; lo = mid + 1; } else { hi = mid - 1; }
  }
  return hit;
}

function dictFindInSeg(seg, w) {
  if (!seg) return null;
  var n = seg.length, pos = 0;
  while (pos < n) {
    var nl = seg.indexOf('\n', pos);
    var end = (nl < 0) ? n : nl;
    var line = seg.substring(pos, end);
    var L = line.length;
    if (L && line.charCodeAt(L - 1) === 13) line = line.substring(0, L - 1);
    var p = line.indexOf('|');
    var key = (p < 0) ? line : line.substring(0, p);
    var kl = key.toLowerCase();
    if (kl === w) return line;
    if (kl > w) return (kl.length > w.length && kl.indexOf(w) === 0) ? line : null;
    pos = end + 1;
  }
  return null;
}

/* 对一份 (txt, idx) 建立完整的查询闭包 = index.js lookupIn 的核心 */
function makeLookup(txtName) {
  const RAW = fs.readFileSync(path.join(RAWFILE, txtName));            // Buffer（字节）
  const parsed = dictParseIdx(fs.readFileSync(path.join(RAWFILE, txtName.replace(/\.txt$/, '.idx')), 'utf8'));
  if (!parsed) throw new Error(txtName + ' 的 idx 解析失败');
  let io = 0, truncated = 0;

  function lookup(w) {
    const samp = parsed.samp;
    const q = String(w).toLowerCase();
    const gi = dictSegIndex(samp, q);
    const g = (gi < 0) ? 0 : gi;
    const start = samp[g].off;
    if (start >= parsed.total) return null;
    const e2 = g + 2;
    let end = (e2 < samp.length) ? samp[e2].off : parsed.total;
    if (end > parsed.total) end = parsed.total;
    let len = end - start;
    if (len <= 0) return null;
    if (len > 4096) { len = 4096; truncated++; }
    io++;
    const seg = RAW.slice(start, start + len).toString('utf8');
    return dictFindInSeg(seg, q);
  }

  /* 参照实现：整表线性（正确答案） */
  const full = RAW.toString('utf8');
  const LINES = full.split('\n').filter(Boolean);
  const KEYS = LINES.map(l => l.split('|')[0]);
  function linLookup(w) {
    const q = String(w).toLowerCase();
    for (let i = 0; i < KEYS.length; i++) {
      const k = KEYS[i].toLowerCase();
      if (k === q) return LINES[i];
      if (k > q) return (k.length > q.length && k.indexOf(q) === 0) ? LINES[i] : null;
    }
    return null;
  }

  return { parsed, lookup, linLookup, keys: KEYS, io: () => io, truncated: () => truncated };
}

let allPass = true;

function runSuite(txtName, fullPrefixProbes) {
  console.log('════════ %s ════════', txtName);
  const T = makeLookup(txtName);
  const { parsed, lookup, linLookup, keys } = T;
  const bytes = fs.statSync(path.join(RAWFILE, txtName)).size;
  console.log('索引: total=%d B (实际 %d, 一致 %s), rows=%d, 采样点=%d',
    parsed.total, bytes, parsed.total === bytes, parsed.rows, parsed.samp.length);

  /* 1) 全量命中 */
  let ok = 0;
  const bad = [];
  for (const w of keys) {
    const r = lookup(w);
    if (r && r.split('|')[0] === w) ok++; else bad.push(w);
  }
  console.log('【1】全量命中：%d/%d  失败=%d', ok, keys.length, bad.length);
  if (bad.length) { allPass = false; console.log('     失败样例：', bad.slice(0, 8)); }

  /* 2) 与整表线性比对：全量 + 前缀 + 随机串 */
  const probes = new Set(keys);
  if (fullPrefixProbes) {
    for (const w of keys) for (let k = 1; k <= w.length; k++) probes.add(w.substring(0, k));
    for (let i = 0; i < 200; i++) probes.add('q' + Math.random().toString(36).substring(2, 8));
  } else {
    /* 中文表：每个词的单字/双字前缀 + 随机截断 */
    for (const w of keys) { probes.add(w.substring(0, 1)); if (w.length > 1) probes.add(w.substring(0, 2)); }
    for (let i = 0; i < 300; i++) {
      const w = keys[Math.floor(Math.random() * keys.length)];
      probes.add(w.substring(0, Math.max(1, w.length - 1)));
    }
  }
  let mismatch = 0, checked = 0;
  for (const w of probes) {
    checked++;
    const a = lookup(w), b = linLookup(w);
    if (a !== b) {
      mismatch++;
      if (mismatch <= 6) console.log('     ✗ %j: 段读=%j 线性=%j', w, a, b);
    }
  }
  console.log('【2】与整表线性比对：%d 个探针，不一致 = %d 处', checked, mismatch);
  if (mismatch) allPass = false;

  /* 3) 边界 */
  const b0 = lookup(keys[0]), b1 = lookup(keys[keys.length - 1]);
  console.log('【3】边界：首=%j 中=%j 尾=%j',
    keys[0], keys[keys.length >> 1], keys[keys.length - 1]);
  if (!b0 || !b1) { allPass = false; console.log('     ✗ 首/尾查不到'); }

  if (T.truncated() > 0) { allPass = false; console.log('     ✗ 出现过 4KB 截断 %d 次', T.truncated()); }
  console.log('');
  return T;
}

const t1 = runSuite('dict.txt', true);
const t2 = runSuite('dict_cn.txt', false);
console.log('I/O 次数：dict=%d  dict_cn=%d（每次查询 1 次）', t1.io(), t2.io());
console.log(allPass ? '✅ 全部通过' : '❌ 有问题');
process.exit(allPass ? 0 : 1);
