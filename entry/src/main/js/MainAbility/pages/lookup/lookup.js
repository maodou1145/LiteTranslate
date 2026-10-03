/*
 * 翻译页 —— **2026-10-03 从零重写**
 *
 * 【为什么整体重写】
 * 之前这一页里塞了：自建索引格式 + 分块读 + 重试 + 超时 + 启动串行链 + 模式闸门
 * + 代际计数 + TRIED 一次性锁 …… 2000 行，全是补丁。那套自造机器在真机上
 * 读不出索引（指纹 `B1 + I-1`），且牵连出 gate 卡死、历史被清空等一连串问题。
 *
 * 【现在怎么写】
 * 词典**完全用上游 crabKeyboard 那套**：数据是它的 key/value 两层字符 trie
 * （rawfile/enst 英→中、rawfile/cnst 中→英，由 tools/gen_keyboard_dict.py 生成），
 * 查它的 `common/keyboard/lookupDictV5.js`（**一个字没改**，逐字复用）。
 *
 * ⇒ 由此，本页**不再需要**：
 *   · 索引预加载（trie 是按需读区间）⇒ 启动串行链整段消失
 *   · 分块读 / 重试 / 超时兜底 / RAWFILE_PREFIX 探测
 *   · 模式闸门（modeGate / replayPending / MODE_WAITERS / BOOT_CHAIN）
 *   · 代际计数（PAGE_GEN）与 TRIED 一次性锁
 *   本页只剩三件事：**按模式查词 → 写结果盘 → 跳详情页**。
 */
import file from '@system.file';
import device from '@system.device';
import router from '@system.router';
import appSys from '@system.app';
import fetchSys from '@system.fetch';
/* ★ 上游那份词典实现，逐字复用 */
import lookupDict from '../../common/keyboard/lookupDictV5';

/* ── 词典目录（上游格式；生成器见 tools/gen_keyboard_dict.py）── */
var DICT_DIR = 'internal://app/rawfile/enst';    /* 英 → 中 */
var CN_DIR = 'internal://app/rawfile/cnst';      /* 中 → 英（已含 150 条常用短语） */

/* ── 应用内数据文件 ── */
var FILE_LAST = 'internal://app/nx_last.txt';     /* 最近一次结果 → 详情页读它 */
var FILE_HISTORY = 'internal://app/nx_history.txt';
var FILE_TRMODE = 'internal://app/nx_trmode.txt';
var HISTORY_MAX = 10;

/* 联网接口 */
var YD = 'https://dict.youdao.com/jsonapi?q=';
var YD_EC = '&dicts=%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ec%22%5D%5D%7D';
var YD_CE = '&dicts=%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ce%22%5D%5D%7D';
var MYMEM = 'https://api.mymemory.translated.net/get?q=';

/* 翻译模式（跨页共享：优先应用级全局，其次文件） */
var MODE = 'net';
var MODE_FILE_OK = false;

export default {
  data: {
    loading: false,
    loadingText: '正在查询…',
    screenW: '466px',
    screenH: '466px',
    trDst: '',
    trInfo: '',
    toastText: '', toastShow: false, toastTop: '402px', toastLeft: '83px'
  },

  onInit: function () {
    var that = this;              /* ★ 回调里的 this 不是页面对象，必须捕获 */
    this.step('V14 启动');
    this.fetchApi = null;
    this.applyMetrics();
    this.restoreMode(function () {
      that.step('V14 模式就绪');
      that.readTrInput();
    });
  },

  /* lite 的 onInit 不保证触发 ⇒ onShow 兜底：
     若 onInit 没跑过（页面停在「V14 词库就绪」没往下走），这里把流程接上。*/
  onShow: function () {
    var that = this;
    this.applyMetrics();
    if (this._started) { return; }
    this._started = true;
    if (this._gotText) { return; }
    this._gotText = true;
    this.restoreMode(function () { that.readTrInput(); });
  },

  /* ★ 把当前步骤直接显示在界面上 —— 预览器/真机都能靠截图判断卡在哪一步 ✓ */
  step: function (msg) {
    this.loading = true;
    this.loadingText = String(msg || '');
  },

  /* ★ 当前步骤直接显示在界面上 —— 靠截图就能知道卡在哪一步 ✓ */
  step: function (msg) {
    this.loading = true;
    this.loadingText = String(msg || '');
  },

  /* ── 屏幕尺寸 ── */
  applyMetrics: function () {
    var that = this;
    try {
      device.getInfo({
        success: function (d) {
          var w = 466, h = 466;
          if (d) {
            if (d.windowWidth) { w = d.windowWidth; }
            if (d.windowHeight) { h = d.windowHeight; }
          }
          var sw = w + 'px', sh = h + 'px';
          if (that.screenW !== sw) { that.screenW = sw; }
          if (that.screenH !== sh) { that.screenH = sh; }
        },
        fail: function () { }
      });
    } catch (e) { }
  },

  /* ── 翻译模式：只读一次（不再有闸门/挂起/重放那一套）── */
  restoreMode: function (done) {
    var that = this;
    if (MODE_FILE_OK) { if (done) { done(); } return; }
    var g = appModeGet();
    if (isMode(g)) { MODE = g; MODE_FILE_OK = true; if (done) { done(); } return; }
    /* 冷启动兜底：读一次模式文件；1.5s 内无论回不回来都继续（默认联网） */
    var settled = false;
    var fin = function () { if (settled) { return; } settled = true; MODE_FILE_OK = true; if (done) { done(); } };
    try { setTimeout(fin, 1500); } catch (e) { }
    try {
      file.readText({
        uri: FILE_TRMODE, length: 32,
        success: function (res) {
          var t = (res && typeof res.text === 'string') ? res.text : '';
          if (isMode(t)) { MODE = t; }
          fin();
        },
        fail: function () { fin(); }
      });
    } catch (e) { fin(); }
  },

  /* ── 取待翻译文本（params 优先；键盘回填文件兜底）── */
  readTrInput: function () {
    if (this._gotText) { return; }        /* onInit/onShow 可能都调，只跑一次 */
    var t = trimStr(String(this.trInput || ''));
    this._gotText = true;
    if (this.trInput) { this.trInput = ''; }
    this.step('V14 取词');
    if (t) { this.clearTrFile(); this.translate(t); return; }
    /* 兜底：读键盘回填文件（延迟一下，给来源页写入留时间） */
    var that = this;
    try { setTimeout(function () { that.readTrFile(0); }, 400); } catch (e) { }
  },

  readTrFile: function (n) {
    var that = this;
    if (n > 3) {
      /* ★ 没等到文本（预览器里无法走键盘回填 ✓）：
         **绝不能停在「加载中」** —— 收掉遮罩 + 明确提示从主页进入 ✓ */
      this.loading = false;
      this.toast('请从主页选择「开始翻译」');
      return;
    }
    this.step('V14 等待回填 ' + (n + 1));
    try {
      file.readText({
        uri: 'internal://app/nx_tr_input.txt', length: 512,
        success: function (res) {
          var t = trimStr((res && typeof res.text === 'string') ? res.text : '');
          if (t) { that.clearTrFile(); that.translate(t); return; }
          try { setTimeout(function () { that.readTrFile(n + 1); }, 300); } catch (e) { }
        },
        fail: function () { try { setTimeout(function () { that.readTrFile(n + 1); }, 300); } catch (e) { } }
      });
    } catch (e) { }
  },

  clearTrFile: function () {
    var wipe = function () {
      try {
        file.writeText({ uri: 'internal://app/nx_tr_input.txt', text: '', success: function () { }, fail: function () { } });
      } catch (e) { }
    };
    wipe();
    try { setTimeout(wipe, 600); } catch (e) { }
  },

  /* ── 翻译主流程 ── */
  translate: function (text) {
    var q = trimStr(text);
    if (!q) { this.back(); return; }
    this.step('V14 查词典');
    /* ⚠️⚠️ 绝不能用正则字面量！JerryScript 的 snapshot 生成器不支持
     *   （会报 `Failed to convert ... to a snapshot`，该页在真机上没有 .bc）*/
    var hasCjk = hasChinese(q);
    /* 先查本地词典（两种模式都先查词典，查不到再走网络 —— 词条更准、离线可用） */
    var dir = hasCjk ? CN_DIR : DICT_DIR;
    var that = this;
    this.dictLookup(dir, q.toLowerCase(), function (val) {
      if (val) {
        that.finish(q, val, hasCjk ? '中文 → English' : 'English → 中文', hasCjk);
        return;
      }
      if (MODE === 'local') {
        that.fail('未收录该词条');
        return;
      }
      that.netTranslate(q, hasCjk);
    });
  },

  /* ★ 查词典 = 直接调上游那份实现（它内部按需读区间，不预加载） */
  dictLookup: function (dir, word, cb) {
    if (!word) { cb(null); return; }
    try {
      lookupDict.lookupDict(dir, word, function (k, v) {
        cb(v ? String(v) : null);
      });
    } catch (e) { cb(null); }
  },

  /* ── 联网兜底 ── */
  netTranslate: function (q, hasCjk) {
    var that = this;
    this.step('V14 联网中');
    var url = YD + encodeURIComponent(q) + (hasCjk ? YD_CE : YD_EC);
    this.fetchText(url, function (txt) {
      var val = '';
      if (txt) {
        try {
          var j = JSON.parse(txt);
          if (hasCjk) {
            if (j && j.ce && j.ce.dict && j.ce.dict[0] && j.ce.dict[0].tran && j.ce.dict[0].tran[0]) { val = j.ce.dict[0].tran[0].tran; }
          } else {
            if (j && j.ec && j.ec.dict && j.ec.dict[0] && j.ec.dict[0].tran && j.ec.dict[0].tran[0]) { val = j.ec.dict[0].tran[0].tran; }
          }
        } catch (e) { val = ''; }
      }
      if (!val) { that.fail('未找到相关词条'); return; }
      that.finish(q, val, hasCjk ? '中文 → English' : 'English → 中文', true);
    });
  },

  fetchText: function (url, cb) {
    var that = this;
    var done = false;
    var fin = function (t) { if (!done) { done = true; cb(t || ''); } };
    try { setTimeout(function () { fin(''); }, 6000); } catch (e) { }
    try {
      if (!fetchSys || !fetchSys.fetch) { fin(''); return; }
      fetchSys.fetch({
        url: url,
        success: function (res) {
          var t = '';
          try {
            if (res && typeof res.text === 'string') { t = res.text; }
            else if (res && typeof res.data === 'string') { t = res.data; }
          } catch (e) { }
          fin(t);
        },
        fail: function () { fin(''); }
      });
    } catch (e) { fin(''); }
  },

  /* ── 出结果：写盘 → 跳详情页 ── */
  finish: function (q, val, dirLabel, fromNet) {
    var that = this;
    var t0 = nowMs();
    var rec = q + '|' + val + '|' + ' ' + '|' + dirLabel + '|' + (t0 - (this._t0 || t0)) + '|' + ' ' + '|' + ' ';
    this.loading = false;
    try {
      file.writeText({
        uri: FILE_LAST, text: rec,
        success: function () {
          that.addHistory(q, val);
          that.goDetail();
        },
        fail: function () { that.goDetail(); }
      });
    } catch (e) { this.goDetail(); }
  },

  goDetail: function () {
    try { router.replace({ uri: 'pages/detail/detail' }); } catch (e) { this.back(); }
  },

  back: function () {
    try { router.replace({ uri: 'pages/index/index' }); } catch (e) { }
  },

  fail: function (msg) {
    var that = this;
    this.loadingText = String(msg || '未找到相关词条').substring(0, 16);
    try { setTimeout(function () { that.back(); }, 1200); } catch (e) { this.back(); }
  },

  /* ── 搜索历史：读-改-写；**读失败绝不写回**（否则会把已有历史清掉）── */
  addHistory: function (src, dst) {
    var that = this;
    var s = oneLine(src, 40), d = oneLine(dst, 60);
    if (!s || !d) { return; }
    try {
      readTextAll(file, FILE_HISTORY, function (txt, ok) {
        if (!ok && !txt) { return; }               /* 读不到 → 宁可不记，也不清空 */
        var lines = txt ? txt.split('\n') : [];
        var kept = [];
        var dup = false;
        for (var i = 0; i < lines.length; i++) {
          var ln = trimStr(lines[i]);
          if (!ln) { continue; }
          if (ln === s + '|' + d) { dup = true; continue; }   /* 去重：移到最前 */
          kept.push(ln);
        }
        kept.unshift(s + '|' + d);
        if (kept.length > HISTORY_MAX) { kept.length = HISTORY_MAX; }
        try {
          file.writeText({ uri: FILE_HISTORY, text: kept.join('\n'), success: function () { }, fail: function () { } });
        } catch (e) { }
      });
    } catch (e) { }
  },

  toast: function (m) {
    var that = this;
    this.toastText = String(m || '').substring(0, 24);
    this.toastShow = true;
    try { setTimeout(function () { that.toastShow = false; }, 1500); } catch (e) { }
  }
};

/* ── 工具 ── */
function nowMs() { return (new Date()).getTime(); }

function trimStr(s) {
  var t = String(s || ''), a = 0, b = t.length;
  while (a < b) { var c = t.charCodeAt(a); if (c === 32 || c === 9 || c === 10 || c === 13) { a++; } else { break; } }
  while (b > a) { var c2 = t.charCodeAt(b - 1); if (c2 === 32 || c2 === 9 || c2 === 10 || c2 === 13) { b--; } else { break; } }
  return t.substring(a, b);
}

function oneLine(s, n) {
  var t = trimStr(s);
  return t.substring(0, n || 40);
}

function isMode(m) { return (m === 'net' || m === 'local'); }

/* 应用级全局模式（跨页可靠，不依赖文件） */
var APP_MODE = '';
function appModeGet() { try { return appSys.global && appSys.global.mode ? String(appSys.global.mode) : APP_MODE; } catch (e) { return APP_MODE; } }

/* 分块读全（lite 单次 readText 至多 4KB）；第二个参数 ok=false 表示「没读到」 */
function readTextAll(api, uri, cb) {
  var CHUNK = 4096, MAXB = 24576, MAXN = 6;
  var acc = '', pos = 0, chunks = 0, prev = '', finished = false;
  function finish(ok) { if (finished) { return; } finished = true; cb(acc, !!ok); }
  function pick(res) {
    if (!res) { return ''; }
    if (typeof res.text === 'string') { return res.text; }
    if (typeof res === 'string') { return res; }
    return '';
  }
  function step() {
    if (finished) { return; }
    if (chunks >= MAXN || acc.length >= MAXB) { finish(true); return; }
    chunks++;
    var settled = false;
    try { setTimeout(function () { if (!settled) { settled = true; finish(false); } }, 1500); } catch (e) { }
    try {
      api.readText({
        uri: uri, position: pos, length: CHUNK,
        success: function (res) {
          if (settled || finished) { return; }
          var t = pick(res);
          if (!t || t === prev) { settled = true; finish(true); return; }
          prev = t; acc += t; pos += CHUNK; settled = true;
          if (t.length < CHUNK) { finish(true); return; }
          try { setTimeout(step, 60); } catch (e) { finish(true); }
        },
        fail: function () { if (!settled) { settled = true; finish(false); } }
      });
    } catch (e) { if (!settled) { settled = true; finish(false); } }
  }
  step();
}

/* 是否含中文（不用正则：JerryScript snapshot 不支持正则字面量） */
function hasChinese(s) {
  var t = String(s || '');
  for (var i = 0; i < t.length; i++) {
    var c = t.charCodeAt(i);
    if (c >= 0x4e00 && c <= 0x9fff) { return true; }
  }
  return false;
}
