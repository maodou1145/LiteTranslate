/*
 * 选字页 · 独立页（**兼「局域网取件」页**）
 *
 * 两个用途，靠「明确的模式标记」区分（2026-09-30 重构）：
 *   ① 选字：键盘页「更多字」→ 写 nx_pickmode.txt='pick' + nx_pick.txt（候选）→ 本页
 *   ② 取件：首页「局域网绑定」/ 键盘页地址模式确认 → 写 nx_pickmode.txt='fetch' → 本页
 *
 * ⚠️ 重构原因（真机反馈）：旧版靠 nx_code.txt（取件码）有没有内容来分流，
 *    用户在「改地址」填完 IP 回来后该文件是空的 → 被误判成选字模式 → 弹出选字列表，
 *    表现就是「填完地址点确认没连接，反而进了选字界面」。
 *    取件码那条链路（BOX_API 云端信箱）本来就是空的死路，已整体删除，只留局域网直连。
 *
 * 模式来源优先级：路由 params（同步可靠）> nx_pickmode.txt > 默认 'pick'
 *   铁律：零正则 / 裸名 onclick / 回调内用闭包 that（不能用 this）
 */
var FILE_PICK = 'internal://app/nx_pick.txt';
var FILE_PICKRES = 'internal://app/nx_pickres.txt';

/* 局域网取件：手机/电脑上跑发送端服务，手表访问它的 8123 端口。
 * 地址不写死——用户在手表上点「改地址」输入手机 IP，存到 nx_host.txt */

/* 取件失败时的人话提示（把技术错误码翻译成用户能自己排查的三步） */

/* 优先尝试 127.0.0.1：手表上的 127.0.0.1 指手表自己，
 * 在「端口转发 / 本机代理」场景下它才是通的（比填 IP 更方便，所以放第一位）；
 * 不通再试用户填的手机 IP，都不通就引导用户手动填 IP。 */

export default {
  data: {
    title: '选字',
    hint: '点一个字上屏',
    list: [],
    backLabel: '返回键盘',
    isPick: true,
    screenW: '466px',
    screenH: '466px'
  },

  onInit: function () {
    this.applyMetrics();
    var f = null;
    try { f = require('@system.file'); } catch (e) { f = null; }
    this.fileApi = f;
    this.tries = 0;
    if (!f) { this.setList([]); return; }
    this.readPick();
  },

  /* 没有 params 时，读 nx_pickmode.txt 决定模式；读不到/读到空 → 选字（键盘页是主用途）。
   * ⚠️ 写文件是异步的，刚跳过来可能还没落盘 → 读空时重试；
   *    次数给足（8 次 × 200ms ≈ 1.6s），否则落盘慢时会兜底成选字模式，
   *    表现就是老 bug 重演（填完地址却进了选字界面）。*/


  readTextValue: function (res) {
    if (!res) { return ''; }
    if (typeof res.text === 'string') { return res.text; }
    if (typeof res === 'string') { return res; }
    return '';
  },

  /* 本工程只用于选字：直接读候选 */
  enterMode: function () {
    this.isPick = true;
    this.hint = '点一个字上屏';
    this.readPick();
  },

  trimAll: function (s) {
    var t = String(s || '');
    var a = 0;
    var b = t.length;
    while (a < b) { var c = t.charCodeAt(a); if (c === 32 || c === 10 || c === 13 || c === 9) { a = a + 1; } else { break; } }
    while (b > a) { var c2 = t.charCodeAt(b - 1); if (c2 === 32 || c2 === 10 || c2 === 13 || c2 === 9) { b = b - 1; } else { break; } }
    return t.substring(a, b);
  },

  /* 局域网取件：候选地址排成队列依次试
   * 顺序 = 127.0.0.1（优先，端口转发场景）→ 用户填的手机 IP（兜底）*/


  /* 试下一个候选地址；全试完都不通 → 汇总失败（列出试过哪些，便于对照）*/


  /* 读用户填的手机 IP（nx_host.txt）*/


  /* 去键盘页填手机 IP（写模式 'ip'，键盘页只收数字和点号）*/


  /* 把 fetch 的失败码翻译成人话（码只放末尾，先让用户看到能做的事）*/


  /* hasMore = 后面还有候选地址（连不上就继续试下一个）*/




  /* 失败后原地重试（用当前已填的地址）*/


  /* 读候选文件：kb 页是「写完就跳」，写又是异步的 → 读空就重试几次 */
  readPick: function () {
    var that = this;
    this.tries = (this.tries || 0) + 1;
    try {
      this.fileApi.readText({
        uri: FILE_PICK,
        success: function (res) {
          var t = that.readTextValue(res);
          if (!t && that.tries < 8) {
            try { setTimeout(function () { that.readPick(); }, 250); } catch (e) { that.setList([]); }
            return;
          }
          that.setList(t ? t.split('\n') : []);
        },
        fail: function () {
          if (that.tries < 8) {
            try { setTimeout(function () { that.readPick(); }, 250); } catch (e) { that.setList([]); }
            return;
          }
          that.setList([]);
        }
      });
    } catch (e) { this.setList([]); }
  },

  setList: function (arr) {
    var items = [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i]) { items.push({ t: arr[i], id: i }); }
    }
    this.list = items;
    this.title = '选字 · 共 ' + items.length + ' 个';
    this.hint = items.length ? '点一个字上屏' : '没有候选字，点下面返回';
  },

  applyMetrics: function () {
    var that = this;
    var dev = null;
    try { dev = require('@system.device'); } catch (e) { dev = null; }
    if (!dev || !dev.getInfo) { return; }
    try {
      dev.getInfo({
        success: function (d) {
          var w = (d && d.windowWidth) ? d.windowWidth : 466;
          var h = (d && d.windowHeight) ? d.windowHeight : 466;
          that.screenW = w + 'px';
          that.screenH = h + 'px';
        },
        fail: function () {}
      });
    } catch (e) {}
  },

  /* 点某项 → 写选择 → 回键盘页
   * HML 里用 onclick="pick($item.t)" 直接把文本传进来（list-item 的事件里没有 index） */
  pick: function (arg) {
    var ch = '';
    if (typeof arg === 'string') { ch = arg; }
    else if (arg && typeof arg.index === 'number' && this.list[arg.index]) { ch = this.list[arg.index].t; }
    if (!ch) { return; }
    try {
      if (this.fileApi) {
        /* 回键盘页前把模式标记写成选字，避免残留 'fetch' 让下次误入取件 */
        this.fileApi.writeText({ uri: FILE_PICKMODE, text: 'pick', success: function () {}, fail: function () {} });
        this.fileApi.writeText({
          uri: FILE_PICKRES,
          text: ch,
          success: function () {},
          fail: function () {}
        });
      }
    } catch (err) {}
    /* 等结果文件落盘再回（异步写） */
    var that = this;
    try {
      setTimeout(function () { that.back(); }, 250);
    } catch (e) {
      this.back();
    }
  },

  back: function () {
    var r = null;
    try { r = require('@system.router'); } catch (e) { r = null; }
    if (!r) { return; }
    try { if (typeof r.replace === 'function') { r.replace({ uri: 'pages/kb/index' }); return; } } catch (e) {}
    try { if (typeof r.replaceUrl === 'function') { r.replaceUrl({ uri: 'pages/kb/index' }); } } catch (e) {}
  }
};
