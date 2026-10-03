/*
 * 端到端链路模拟：把 index.js / detail.js 的核心逻辑复刻出来跑一遍
 * 目的：在不装真机的情况下验证「输入 → 查库 → 写 nx_last → 详情页解析」字段是否对齐
 *
 * 用法：node tools/simulate_flow.js
 */
const fs = require('fs');
const RAW = 'H:/LiteTranslate/entry/src/main/resources/rawfile/';

/* ── 复刻自 index.js ── */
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
  var samp = [];
  for (var i = 1; i < lines.length; i++) {
    var ln = lines[i];
    if (!ln) continue;
    var p = ln.indexOf('|');
    if (p <= 0) continue;
    samp.push({ off: strToInt(ln.substring(0, p)), word: ln.substring(p + 1) });
  }
  if (samp.length !== strToInt(hdr[2])) return null;
  return { samp: samp, total: strToInt(hdr[0]), rows: strToInt(hdr[1]) };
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
    var p = line.indexOf('|');
    var key = (p < 0) ? line : line.substring(0, p);
    var kl = key.toLowerCase();
    if (kl === w) return line;
    if (kl > w) return (kl.length > w.length && kl.indexOf(w) === 0) ? line : null;
    pos = end + 1;
  }
  return null;
}
function dictSplit(line) {
  if (!line) return null;
  var p = line.split('|');
  if (p.length < 4) return null;
  return { w: p[0] || '', ph: p[1] || '', pos: p[2] || '', mean: p[3] || '', ex: p[4] || '', tr: p[5] || '' };
}
function trimStr(s) {
  var t = String(s || ''), a = 0, b = t.length;
  while (a < b) { var c = t.charCodeAt(a); if (c === 32 || c === 9 || c === 10 || c === 13) a++; else break; }
  while (b > a) { var c2 = t.charCodeAt(b - 1); if (c2 === 32 || c2 === 9 || c2 === 10 || c2 === 13) b--; else break; }
  return t.substring(a, b);
}
function oneLine(s, max) {
  var t = String(s || '').split('|').join(' ').split('\n').join(' ').split('\r').join(' ');
  return trimStr(t).substring(0, max);
}
function phraseFind(table, zh) {
  var t = trimStr(zh), low = t.toLowerCase();
  var list = [];
  for (const it of String(table || '').split(';')) {
    var p = it.split('|');
    if (p.length >= 4 && p[0]) list.push(p);
  }
  for (var i = 0; i < list.length; i++) if (list[i][0] === t) return list[i];
  for (var j = 0; j < list.length; j++) if (list[j][2] === low || list[j][3] === low) return list[j];
  for (var k = 0; k < list.length; k++) if (list[k][2].indexOf(low) === 0) return list[k];
  return null;
}

/* ── 装载数据 ── */
const RAWBYTES = fs.readFileSync(RAW + 'dict.txt');
const DICT = dictParseIdx(fs.readFileSync(RAW + 'dict.idx', 'utf8'));
const CNBYTES = fs.readFileSync(RAW + 'dict_cn.txt');
const CN = dictParseIdx(fs.readFileSync(RAW + 'dict_cn.idx', 'utf8'));
const PHRASE = fs.readFileSync(RAW + 'phrase.txt', 'utf8');

function lookupIn(bytes, parsed, uri, word) {
  const w = trimStr(word).toLowerCase();
  if (!w || !parsed) return null;
  const gi = dictSegIndex(parsed.samp, w);
  const g = (gi < 0) ? 0 : gi;
  const start = parsed.samp[g].off;
  if (start >= parsed.total) return null;
  const e2 = g + 2;
  let end = (e2 < parsed.samp.length) ? parsed.samp[e2].off : parsed.total;
  if (end > parsed.total) end = parsed.total;
  let len = end - start;
  if (len <= 0) return null;
  if (len > 4096) len = 4096;
  return dictFindInSeg(bytes.slice(start, start + len).toString('utf8'), w);
}
function hasCjk(t) {
  for (var i = 0; i < t.length; i++) {
    var c = t.charCodeAt(i);
    if (c >= 0x4e00 && c <= 0x9fff) return true;
  }
  return false;
}

/* ── 模拟 localTranslate + recordTr + writeLast ── */
function run(text) {
  const t = trimStr(text);
  let dst = '', phone = '', src = '', ex = '', tr = '';
  if (hasCjk(t)) {
    const ph = phraseFind(PHRASE, t);
    if (ph) { dst = ph[1]; src = '本地短语'; }
    else {
      const line = lookupIn(CNBYTES, CN, 'dict_cn.txt', t);
      if (line) {
        const p2 = line.indexOf('|');
        const d = (p2 < 0) ? '' : line.substring(p2 + 1);
        dst = d.split(',').join(' / ');
        src = '本地词库';
      }
    }
  } else {
    const line = lookupIn(RAWBYTES, DICT, 'dict.txt', t);
    const e = dictSplit(line);
    if (e) { dst = e.mean; phone = e.ph; ex = e.ex; tr = e.tr; src = '本地词库'; }
  }
  // writeLast 口径（index.js 现状）
  const last = oneLine(t, 60) + '|' + oneLine(dst, 120) + '|' + oneLine(phone, 30) + '|'
             + oneLine(src, 20) + '|' + 12 + '|' + oneLine(ex, 100) + '|' + oneLine(tr, 70);
  // detail.js 的 loadLast 口径
  const p = last.split('|');
  const view = {
    原文: p[0], 译文: p[1], 音标: p[2] || '—', 来源: p[3] || '—',
    耗时: p[4] + ' ms', 例句: p[5] || '(无)', 例句翻译: p[6] || '(无)'
  };
  return { input: text, ok: !!dst, dst, src, fields: p.length, view, last };
}

const CASES = ['你好', '谢谢', '鹅', 'goose', 'look after', 'take care of', 'abandon', '今天天气很好', 'AIDS'];
let bad = 0;
for (const c of CASES) {
  const r = run(c);
  console.log('【%s】 %s', c, r.ok ? '' : '❌ 查不到');
  if (r.ok) {
    console.log('   译文=%s   来源=%s   字段数=%d', r.dst.substring(0, 50), r.src, r.fields);
    if (r.view.例句 !== '(无)') console.log('   例句=%s', r.view.例句.substring(0, 60));
  }
  if (r.ok && r.fields !== 7) { console.log('   ❌ 字段数不是 7'); bad++; }
  if (r.ok && (!r.view.原文 || !r.view.译文)) { console.log('   ❌ 详情页解析出空字段'); bad++; }
  console.log('');
}
console.log(bad === 0 ? '✅ 链路字段全部对齐' : '❌ 发现 ' + bad + ' 处字段问题');
process.exit(bad === 0 ? 0 : 1);
