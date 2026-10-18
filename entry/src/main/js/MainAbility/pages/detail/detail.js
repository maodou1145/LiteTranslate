/*
 * 翻译详情页
 *   数据：主页每次翻译成功写 internal://app/nx_last.txt（原文|译文|音标|来源|耗时ms）
 *   本页读出来用 list-item 展示；「收藏」把这条追加进单词笔记 nx_fav.txt
 * ⚠️ 铁律：零正则 / 回调内用闭包 that / list-item 只放一个子节点
 */
import device from '@system.device';
import file from '@system.file';
import router from '@system.router';

var FILE_LAST = 'internal://app/nx_last.txt';
var FILE_FAV = 'internal://app/nx_fav.txt';
/* 注：nx_fav.txt 的读取已改用 readTextAll() 分块读全（见文件顶部 helper）。
 *   最多 50 条 ≈ 15KB，远超 readText 的 4KB 单次上限 —— 用固定 length 读不全，
 *   而读不全 + 写回 = 后面的条目被覆盖（丢数据）。*/
var FAV_MAX = 20;     /* 笔记上限（用户指定 20 条）*/

function trimStr(s) {
  var t = String(s || '');
  var a = 0;
  var b = t.length;
  while (a < b) {
    var c = t.charCodeAt(a);
    if (c === 32 || c === 9 || c === 10 || c === 13) { a = a + 1; } else { break; }
  }
  while (b > a) {
    var c2 = t.charCodeAt(b - 1);
    if (c2 === 32 || c2 === 9 || c2 === 10 || c2 === 13) { b = b - 1; } else { break; }
  }
  return t.substring(a, b);
}

function oneLine(s, max) {
  var t = String(s || '').split('|').join(' ').split('\n').join(' ').split('\r').join(' ');
  return trimStr(t).substring(0, max);
}

/* ms → 人类可读（<1000 显示毫秒，否则秒） */
function fmtMs(ms) {
  if (!ms || ms < 0) { return '-'; }
  if (ms < 1000) { return ms + ' ms'; }
  return (Math.round(ms / 100) / 10) + ' s';
}

/* ★★ 读全文本文件 —— 数据驱动的**两段式**，专为防止真机死循环。
 *
 * 背景：lite 的 readText 单次至多 4KB；而 nx_fav.txt（笔记，最多 20 条 ≈ 6KB）、
 *       nx_history.txt（历史，最多 10 条 ≈ 3KB）**个别情况下会超 4KB**，
 *       不分块会漏内容（读不全 + 写回 = 后面的条目被覆盖）。
 *
 * ⚠️ 但**绝不能无条件循环读**：真机对「越界 position」的返回不可控
 *    （可能回容错内容，既不空、也不等于上一块），旧实现因此**死循环卡死**。
 *
 * 策略：
 *   ① 先读第一块（length 4096）—— **返回长度 < 4096 就说明读完了，立即收工**，
 *      一个多余的 I/O 都不发（这是绝大多数情况的路径）
 *   ② 只有恰好读满 4096 才进入分块；分块阶段有**三重硬上限**：
 *      累计 24KB / 6 块 / 每块 400ms 超时，任何一个触发就立即结束
 *   ③ 块间隔 60ms 让出 runtime（太小会饿死 UI）
 */
var READ_CHUNK = 4096;
var READ_MAX_BYTES = 24576;   /* 累计硬上限 24KB（预期最大 15KB，留足余量）*/
var READ_MAX_CHUNKS = 6;      /* 块数硬上限 */

function readTextAll(api, uri, cb) {
  var acc = '';
  var pos = 0;
  var prev = '';
  var chunks = 0;
  var finished = false;

  function finish(ok) {
    if (finished) { return; }
    finished = true;
    /* ★ 第二个参数 ok = 「这次读真的拿到了内容」——
     *   调用方**必须**据此决定要不要写回：读失败时写回 = 把已有条目全清掉 ✗ */
    cb(acc, !!ok);
  }

  function pickText(res) {
    if (!res) { return ''; }
    if (typeof res.text === 'string') { return res.text; }
    if (typeof res === 'string') { return res; }
    return '';
  }

  function step() {
    if (finished) { return; }
    if (chunks >= READ_MAX_CHUNKS || acc.length >= READ_MAX_BYTES) { finish(); return; }
    chunks = chunks + 1;

    var settled = false;
    /* 超时兜底：本块 400ms 没回应 → 收工（拿已读内容），绝不卡住 */
    try {
      /* ⚠️ 400ms 太紧：紧接在翻译（网络/词典 I/O）之后发起的读经常来不及 →
       *   拿到空串 → 写回时把历史/笔记全覆盖掉（用户实测：只剩 1 条）。放到 1500ms。*/
      setTimeout(function () { if (!settled) { settled = true; finish(false); } }, 1500);
    } catch (e) {}

    try {
      api.readText({
        uri: uri,
        position: pos,
        length: READ_CHUNK,
        success: function (res) {
          if (settled || finished) { return; }
          var t = pickText(res);
          /* 空块 或 与上一块完全相同 → 到文件尾 */
          if (!t || t === prev) { settled = true; finish(true); return; }
          prev = t;
          acc = acc + t;
          pos = pos + READ_CHUNK;
          settled = true;
          /* ★ 关键：这一块没读满 ⇒ 文件读完了，**立即收工**，不再发下一块 */
          if (t.length < READ_CHUNK) { finish(true); return; }
          try { setTimeout(step, 60); } catch (e) { finish(); }
        },
        fail: function () { if (!settled) { settled = true; finish(false); } }
      });
    } catch (e) { if (!settled) { settled = true; finish(false); } }
  }

  step();
}

export default {
  data: {
    screenW: '466px',
    screenH: '466px',
    src: '-',
    dst: '-',
    phone: '-',
    from: '-',
    cost: '-',
    ex: '',
    tr: '',
    sections: [],
    favLabel: '收藏',      /* 已收藏时变「已收藏」（点一下可取消）*/
    toastText: '',
    toastShow: false,
    toastTop: '402px',
    toastLeft: '83px'
  },

  /* 进入页面：把表冠焦点交给列表（否则表冠滚不动）*/
  /* ★ 进入页面：表冠焦点 + **数据加载兜底**。
   *   ⚠️ lite 的 onInit **不可靠**（部分环境根本不触发）→ 必须由 onShow 兜底，
   *      否则界面停在 data 初值 '-'（本来用 em dash `—`，但 lite 字体未必有该字形
   *      → 渲染成空白 → 看起来就是「这行没显示」。**一律改用 ASCII 连字符**）。
   *   ⚠️ loadLast 每次都重读是**对的**：从主页翻译完跳进来，nx_last.txt 刚写新内容，
   *      重读才能拿到最新结果。不加幂等锁。*/
  onShow: function () {
    this.crown(true);
    this.applyMetrics();
    this.loadLast();
  },

  /* 离开页面：释放表冠焦点 */
  onHide: function () {
    this.crown(false);
  },

  onInit: function () {
    this.toastTimer = null;
    this.applyMetrics();
    this.loadLast();
  },

  /* ── 屏幕尺寸 ──
   * ⚠️ 这里会写 4 个 data（screenW/H/toastLeft/toastTop）——
   *    **每次 data 写入都会让 `<list>` 重渲染并丢掉表冠焦点**，
   *    而 device.getInfo 是异步的（返回时机可能晚于 crown 的最后一次补焦）。
   *    ⇒ ① 只在真的变了才写；② 写完后重新补焦。*/
  applyMetrics: function () {
    var that = this;
    try {
      device.getInfo({
        success: function (d) {
          var w = 466;
          var h = 466;
          if (d) {
            if (d.windowWidth) { w = d.windowWidth; }
            if (d.windowHeight) { h = d.windowHeight; }
          }
          var sw = w + 'px';
          var sh = h + 'px';
          var tl = Math.floor((w - 300) / 2) + 'px';
          var tt = (h - 64) + 'px';
          if (that.screenW !== sw) { that.screenW = sw; }
          if (that.screenH !== sh) { that.screenH = sh; }
          if (that.toastLeft !== tl) { that.toastLeft = tl; }
          if (that.toastTop !== tt) { that.toastTop = tt; }
          that.crown(true);          /* ★ 数据落地后重新补焦 */
        },
        fail: function () { that.crown(true); }
      });
    } catch (e) {}
  },

  toast: function (msg) {
    var that = this;
    this.toastText = String(msg || '').substring(0, 24);
    this.toastShow = true;
    try { if (this.toastTimer) { clearTimeout(this.toastTimer); } } catch (e) {}
    try { this.toastTimer = setTimeout(function () { that.toastShow = false; }, 2000); } catch (e) {}
  },

  /* 读「最近一次结果」：原文|译文|音标|来源|耗时ms */
  loadLast: function () {
    var that = this;
    try {
      file.readText({
        uri: FILE_LAST,
        success: function (res) {
          var txt = '';
          if (res) {
            if (typeof res.text === 'string') { txt = res.text; }
            else if (typeof res === 'string') { txt = res; }
          }
          txt = trimStr(txt);
          if (!txt) { return; }
          var p = txt.split('|');
          if (p.length < 5) { return; }
          that.src = p[0] || '-';
          that.dst = p[1] || '-';
          that.phone = p[2] || '-';
          that.from = p[3] || '-';
          that.cost = fmtMs(trimStr(p[4]) - 0);
          /* 例句（本地词库的高考数据才有；联网模式为空 → 不生成段落）*/
          that.ex = p[5] || '';
          that.tr = p[6] || '';
          that.buildSections();
          /* ★★★ 数据落地后必须**重新把表冠焦点交给列表**（2026-10-03）！
           *   技能 §4.5c5/§4.5c8：**任何 data 写入都会让 `<list>` 重渲染、
           *   并丢掉 `rotation` 焦点**。上面一口气写了 8 个字段（src/dst/phone/
           *   from/cost/ex/tr + sections）—— 一次重渲染就把 onShow 里补的焦点冲没了，
           *   而这次读是**异步**的（返回时机晚于 crown 的前几次补焦）。
           *   ⇒ 实测症状：详情页表冠完全滑不动。*/
          that.crown(true);
          that.loadFavState();     /* 查这条在不在笔记里 → 决定「收藏 / 已收藏」*/
          /* ★ 收藏状态落地是**再写一次 data**（favLabel）→ 又冲一次焦点 ⇒ 再补一次 */
          try { setTimeout(function () { that.crown(true); }, 700); } catch (e) {}
        },
        fail: function () { that.crown(true); }
      });
    } catch (e) {}
  },

  /* 收藏到单词笔记：读出来 → 去重 → 插到最前 → 写回（文件 ≤50 条，一次读写够）*/
  /* 读笔记文件，判断当前词条是否已收藏 → 文案「收藏 / 已收藏」*/
  loadFavState: function () {
    var that = this;
    var head = oneLine(this.src, 40) + '|' + oneLine(this.dst, 60);
    try {
      /* ★ 分块读全：nx_fav.txt 最多 50 条 ≈ 15KB > 4KB 单次上限 */
      readTextAll(file, FILE_FAV, function (txt) {
          that.favLabel = (txt.indexOf(head) >= 0) ? '已收藏' : '收藏';
      });
    } catch (e) {}
  },

  /* 收藏 / 取消收藏（切换）*/
  fav: function () {
    this.vibrate();
    var that = this;
    if (!this.src || this.src === '-') { this.toast('没有可收藏的内容'); return; }
    var head = oneLine(this.src, 40) + '|' + oneLine(this.dst, 60);
    /* ★ 先探测笔记文件是否存在 ✓（全新安装时不存在 ✓）
     *   不存在 ⇒ _favFileMissing=true ⇒ 读失败分支会**直接写入** ✓
     *   （否则第一次收藏永远失败 ✗ 用户实测 ✓）*/
    that._favFileMissing = false;
    try {
      file.get({
        uri: FILE_FAV,
        success: function () { that._favFileMissing = false; },
        fail: function () { that._favFileMissing = true; }
      });
    } catch (e) {}

    var apply = function (lines) {
      var kept = [];
      var found = false;
      for (var i = 0; i < lines.length; i++) {
        var ln = trimStr(lines[i]);
        if (!ln) { continue; }
        if (ln === head) { found = true; continue; }   /* 命中 → 剔除（= 取消收藏）*/
        kept.push(ln);
      }
      if (!found) { kept.unshift(head); }              /* 没命中 → 加入 */
      if (kept.length > FAV_MAX) { kept.length = FAV_MAX; }
      that.favLabel = found ? '收藏' : '已收藏';
      try {
        file.writeText({
          uri: FILE_FAV,
          text: kept.join('\n'),
          success: function () { that.toast(found ? '已取消收藏' : '已收藏到笔记'); },
          fail: function () { that.toast('操作失败'); }
        });
      } catch (e) { that.toast('操作失败'); }
    };

    try {
      /* ★ 分块读全 —— 这是「丢数据」风险最高的一处：
       *   读不全 + 立刻写回 = 后面所有条目被覆盖掉。
       *   （nx_fav.txt 最多 50 条 ≈ 15KB，单次 readText 只到 4KB）*/
      readTextAll(file, FILE_FAV, function (txt, ok) {
        /* ★ 区分两种「读失败」✓：
         *   ① 文件**不存在**（全新安装 ✓ file.get fail ✓）⇒ 视为空列表 ⇒ **直接写入** ✓
         *      （否则第一次收藏永远失败 ✗ —— 用户实测 ✓）
         *   ② 文件存在但**读超时**（真机 I/O 慢 ✓）⇒ **绝不写回** ✓
         *      （写回 = 把已有笔记清成这一条 ✓ 那是数据丢失 ✗）*/
        if (!ok && !txt) {
          if (that._favFileMissing) { apply([]); return; }
          that.toast('读取笔记失败，请重试'); return;
        }
        apply(txt ? txt.split('\n') : []);
      });
    } catch (e) { apply([]); }
  },

  /* 轻震动反馈（按钮点击）*/
  vibrate: function () {
    try {
      var v = require('@system.vibrator');
      if (v && v.vibrate) { v.vibrate(); }
    } catch (e) {}
  },

  /* 组装段落数组（照原包 show_word 的 sections 机制：{title, text, height}）*/
  buildSections: function () {
    var secs = [];
    var add = function (t, v, h) {
      if (v && v !== '-') { secs.push({ title: t, text: v, height: h }); }
    };
    add('释义', this.dst, 170);
    add('例句', this.ex, 150);
    add('例句翻译', this.tr, 130);
    add('音标', this.phone, 80);
    add('来源', this.from, 80);
    add('查询耗时', this.cost, 80);
    this.sections = secs;
  },

  /* 右滑返回上一页（照 Weardict 原包：direction==='right' && distance>=150）*/
  handleSwipe: function (e) {
    if (e && e.direction === 'right' && (e.distance === undefined || e.distance >= 150)) {
      this.goBack();
    }
  },

  /* ★ 表冠接管：lite 的列表要靠 `list.rotation({focus:true})` 才能被表冠滚动
   *   （照 Weardict 原包：onShow 里开、onHide 里关；ref 指向 <list>）*/
  crown: function (on) {
    var that = this;
    var arm = function () {
      try {
        var el = that.$refs && that.$refs.list;
        if (el && el.rotation) { el.rotation({ focus: !!on }); }
      } catch (e) {}
    };
    try { setTimeout(arm, 50); } catch (e) { arm(); }
    /* ★★ 只 arm 一次不够（2026-10-03 修复「表冠滑不动」）：
     *   本页数据加载是**异步**的（onShow 里发起），数据落地必然让 <list> 重渲染，
     *   而重渲染会**丢掉 rotation 焦点** —— 50ms 那次刚设上就被冲掉。
     *   多补两次把焦点抢回来（rotation 幂等，重复设无害）。*/
    if (on) {
      try { setTimeout(arm, 400); } catch (e) {}
      try { setTimeout(arm, 1100); } catch (e) {}
    }
  },

  goBack: function () {
    this.vibrate();
    try { router.replace({ uri: 'pages/index/index' }); } catch (e) {}
  }
};
