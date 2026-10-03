/*
 * 翻译历史 · 列表页
 *   数据：主页每次翻译成功写 internal://app/nx_history.txt（一行「原文|译文」，最新在前）
 *   本页读出来渲染；点一条 → replace 回主页并带 trInput → 主页 onShow 自动重译
 * ⚠️ 铁律：零正则 / 回调内用闭包 that / list-item 只放一个子节点
 *   for + on:click="$idx" 的写法与螃蟹键盘候选词一致（上游真机验证过）
 */
import device from '@system.device';
import file from '@system.file';
import router from '@system.router';

var FILE_HISTORY = 'internal://app/nx_history.txt';
var MAX_SHOW = 10;   /* 搜索历史上限（用户指定 10 条）*/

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
    rows: [],
    count: 0,
    empty: true
  },

  /* ★ 进入页面：表冠焦点 + **数据加载兜底**。
   *   ⚠️ lite 的 onInit **不可靠**（部分环境根本不触发）→ 只挂 onInit 会
   *      界面停在 data 初值。必须由 onShow 兜底（两个方法都做了幂等保护）。*/
  onShow: function () {
    this.crown(true);
    this.applyMetrics();
    this.loadRows();
  },

  /* 离开页面：释放表冠焦点 */
  onHide: function () {
    this.crown(false);
  },

  onInit: function () {
    this.applyMetrics();
    this.loadRows();
  },

  /* 方屏 408 / 圆屏 466 自适应（与主页同款）*/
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
          that.screenW = w + 'px';
          that.screenH = h + 'px';
        },
        fail: function () {}
      });
    } catch (e) {}
  },

  /* 历史文件 ≤2KB，一次 readText 就读完（4KB 上限内），无需分块 */
  /* ⚠️ 必须分块读全：nx_history.txt 最多 20 条 ≈ 6KB > 4KB，
   *   只读一块会漏掉后面的条目，一写就把它们覆盖掉（丢数据）。*/
  loadRows: function () {
    var that = this;
    /* ★★ 并发守卫（2026-10-03 修复「单词笔记页打开卡死」）：
     *   onInit 与 onShow **都会**调本方法（onInit 在 lite 上不可靠，必须 onShow 兜底），
     *   于是两条 readTextAll 并发抢同一个文件的 file I/O ——
     *   Lite 上并发读会互相干扰甚至吊死 → 打开页面即卡死。
     *   守卫保证同一时刻只有一条读链在飞。
     *   ⚠️ 守卫挂在**实例**上而非模块级：新实例天然干净，不像模块级标志那样残留。*/
    if (this._ld) { return; }
    this._ld = true;
    var arr = [];
    var ok = function (rows) {
      that._ld = false;
      that.rows = rows;
      that.count = rows.length;
      that.empty = rows.length === 0;
      that.crown(true);          /* ★ 数据落地会重渲染 <list> → 补回表冠焦点 */
    };
    try {
      readTextAll(file, FILE_HISTORY, function (txt) {
          if (txt) {
            var lines = txt.split('\n');
            for (var i = 0; i < lines.length && arr.length < MAX_SHOW; i++) {
              var ln = trimStr(lines[i]);
              if (!ln) { continue; }
              var p = ln.indexOf('|');
              if (p <= 0) { continue; }
              arr.push({ s: ln.substring(0, p), d: ln.substring(p + 1) });
            }
          }
          ok(arr);
      });
    } catch (e) { ok([]); }
  },

  /* 点一条 → 带回主页（走 targetKey = trInput 的同一套回填，onShow 自动重译）*/
  pick: function (idx) {
    var it = this.rows[idx];
    if (!it) { return; }
    /* ★ 只走 params 通道，**不写文件**。
     * 原因：lite 上频繁/并发 file I/O 会让页面卡死（本项目反复踩过）。
     *   历史页与主页同进程，params 是可靠的；文件兜底是给**键盘页**用的
     *   （键盘场景下 params 有失效风险），历史页不需要，写文件纯属有害。*/
    try { router.replace({ uri: 'pages/index/index', params: { trInput: it.s } }); } catch (e) {}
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
    try { router.replace({ uri: 'pages/index/index' }); } catch (e) {}
  }
};
