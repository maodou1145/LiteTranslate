/*
 * 主页：**只负责主菜单与跳转**（2026-10-03 拆屏）
 *
 * 【为什么拆】原来主菜单、词典引擎（索引加载/二分检索）、联网翻译、历史、笔记、
 *   设置、诊断全挤在这一页里，产物涨到 98%（黑屏线 55KB），
 *   每加一点东西都要靠删别的东西腾地方。
 *   按技能「瘦身优先级：**拆屏** > 大字符串搬 rawfile > 精简表 > 删死代码」，
 *   把「翻译引擎整条流程」整体搬到 `pages/lookup/lookup`，本页只留菜单与跳转。
 *
 * 【流程】主页 → 键盘输入 → 键盘回填 trInput → 本页 onShow/readTrInput
 *   → **带 trInput 跳 pages/lookup** → 那里查词典/联网 → 出结果后跳详情页。
 */
import file from '@system.file';
import device from '@system.device';
import router from '@system.router';
import vibrator from '@system.vibrator';
import appSys from '@system.app';

/* 键盘回填的兜底文件（params 注入失效时用） */
var TR_INPUT_FILE = 'internal://app/nx_tr_input.txt';
/* ★ 键盘通道标记：只有「刚从键盘返回」时才允许走文件兜底。
 *   lite 上频繁 file I/O 会卡死页面，而「从详情页/历史页返回」参数已够，不必碰文件。*/
var KB_RETURN = false;

export default {
  data: {
    menu: [
      { icon: '/common/icons/ico_search.png', name: '开始翻译' },
      { icon: '/common/icons/ico_history.png', name: '搜索历史' },
      { icon: '/common/icons/ico_note.png', name: '单词笔记' },
      { icon: '/common/icons/ico_setting.png', name: '词典设置' },
      { icon: '/common/icons/ico_about.png', name: '关于词典' }
    ],
    /* 键盘页：圆表 keyboard_circle（466）/ 方表 keyboard_rect（408），由 screenShape 决定 */
    screenShape: 'circle',
    kbPage: '/pages/keyboard_circle/keyboard',
    /* 键盘回填字段：crabKeyboard 的 targetKey 必须与此同名 */
    trInput: '',
    screenW: '466px', screenH: '466px',
    /* 加载界面字段仍保留：HML 里有 if="{{!loading}}" 与遮罩节点 */
    loading: false, loadingText: '正在查询…',
    toastText: '', toastShow: false, toastTop: '402px', toastLeft: '83px'
  },

  onInit: function () {
    /* ★ 不再需要 imports 注册了 ✓
     *   各页/模块**直接 `import xxx from '@system.xxx'`** ✓
     *   —— 键盘（lookupDictV5.js）就是这么写的 ✓ 实测可靠 ✓
     *   （先前绕的 requireNative + $app.setImports 一套已废弃 ✗ 反而引入多个 bug ✗）*/
    this.applyMetrics();
  },

  /* 进页：把键盘回填的输入转交给 lookup 页去查 */
  onShow: function () {
    this.crown(true);
    this.readTrInput();
  },

  onHide: function () {
    this.crown(false);
  },

  /* ── 屏幕尺寸（方表 408 / 圆表 466）──
   * ⚠️ 本函数会写 4 个 data（screenW/H/screenShape/kbPage）——**每次 data 写入都会让
   *   `<list>` 重渲染并丢掉表冠焦点**（技能 §4.5c5/§4.5c8），而且 getInfo 是异步的，
   *   它的时机可能**晚于** crown 的最后一次补焦 ⇒ 表冠在主页直接失效。
   *   ⇒ 两手都要：① 只在**真的变了**才写（不写就不重渲染）；
   *              ② 写完后**重新 crown(true)**（技能原话：新节点出现后必须重新补焦）。*/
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
          var isRect = (h > w + 10);
          var sw = w + 'px';
          var sh = h + 'px';
          var shape = isRect ? 'rect' : 'circle';
          var kb = isRect ? '/pages/keyboard_rect/keyboard' : '/pages/keyboard_circle/keyboard';
          /* ① 只在真的变了才写 data（避免无谓重渲染）*/
          if (that.screenW !== sw) { that.screenW = sw; }
          if (that.screenH !== sh) { that.screenH = sh; }
          if (that.screenShape !== shape) { that.screenShape = shape; }
          if (that.kbPage !== kb) { that.kbPage = kb; }
          /* ② 数据落地后重新把表冠焦点交给列表 */
          that.crown(true);
        },
        fail: function () { that.crown(true); }
      });
    } catch (e) {}
  },

  /* ── 键盘回填 → 转交 lookup 页 ── */
  readTrInput: function () {
    var t = '';
    try { t = String(this.trInput || ''); } catch (e) { t = ''; }
    t = trimStr(t);
    /* ⚠️ 只在**非空**时才清字段：原来是每次 onShow 都无条件 `this.trInput = ''`，
     *   那是一次**无谓的 data 写入** → `<list>` 重渲染 → **表冠焦点被冲掉**。*/
    if (this.trInput) { this.trInput = ''; }
    if (t) {
      /* params 通道成功：也要把「待查文件」清掉，否则它会一直留着，
       * 之后任何一次回到主页都会读到它、又触发一次翻译。*/
      this.clearTrInputFile();
      this.gotoLookup(t);
      return;
    }
    /* 兜底通道：params 取不到时读「来源页写下的待查文本」文件。
     * ⚠️ 只有「刚从键盘返回」才走（其它来源参数足够，无条件读会因频繁 I/O 卡死）。*/
    this.readTrInputFile(0);
  },

  /* 打开键盘前补建 shear.json（上游螃蟹键盘要读它）。
   *   ⚠️ 刻意**放在这里**而不是翻译页的启动路径上：
   *   翻译页启动链前绝不能有任何文件 I/O（file.list/writeText 超时返回时仍在飞，
   *   与链并发会把链卡死 —— 实测 B1 + I-1）。
   *   这里离「打开键盘」只隔一次页面切换，且失败也不影响键盘使用。*/
  ensureShear: function () {
    var that = this;
    try {
      file.writeText({ uri: 'internal://app/shear.json', text: '[]',
        success: function () {}, fail: function () {} });
    } catch (e) {}
  },

  /* 打开键盘 */
  openTrInput: function () {
    this.vibrate();
    this.ensureShear();
    var opt = {
      uri: this.kbPage,
      params: {
        targetPage: '/pages/index/index',
        backPage: '/pages/index/index',
        targetKey: 'trInput',
        prompt: '输入要翻译的文字',
        maxLen: 0,
        forbidden: '',
        allowNewline: false,
        keyType: 0
      }
    };
    KB_RETURN = true;               /* 标记：本次是去键盘，回来要走文件兜底 */
    try { router.replace(opt); } catch (e) { this.toast('打开键盘失败'); }
  },

  /* ★★ 把待查文本交给 lookup 页（复用键盘回填的同一套 key：trInput）*/
  gotoLookup: function (text) {
    try {
      router.replace({ uri: 'pages/lookup/lookup', params: { trInput: text } });
    } catch (e) { this.toast('打开失败'); }
  },

  /* 清空「待查文本」文件（防止残留导致后续误触发翻译）。
   * ⚠️ 清两次：来源页是「异步写文件 → 立刻跳转」，第一次清空可能被它的写入盖回去。*/
  clearTrInputFile: function () {
    var wipe = function () {
      try {
        file.writeText({ uri: TR_INPUT_FILE, text: '', success: function () {}, fail: function () {} });
      } catch (e) {}
    };
    wipe();
    try { setTimeout(wipe, 600); } catch (e) {}
  },

  /* 读「待查文本」文件（params 失效时的兜底）。延迟 + 重试：来源页是异步写文件。*/
  readTrInputFile: function (n) {
    var that = this;
    if (!KB_RETURN) { return; }              /* 不是键盘返回 → 不碰文件 */
    if (n > 2) { KB_RETURN = false; return; }
    try {
      file.readText({
        uri: TR_INPUT_FILE,
        length: 512,
        success: function (res) {
          var t = '';
          if (res) {
            if (typeof res.text === 'string') { t = res.text; }
            else if (typeof res === 'string') { t = res; }
          }
          t = trimStr(t);
          if (t) {
            KB_RETURN = false;
            that.clearTrInputFile();
            that.gotoLookup(t);
            return;
          }
          try { setTimeout(function () { that.readTrInputFile(n + 1); }, 300); } catch (e) {}
        },
        fail: function () {
          try { setTimeout(function () { that.readTrInputFile(n + 1); }, 300); } catch (e) {}
        }
      });
    } catch (e) { KB_RETURN = false; }
  },

  /* ── 菜单分发 ── */
  handleMenu: function (idx) {
    this.vibrate();
    var map = ['openTrInput', 'openHistory', 'openFav', 'openSetting', 'openAbout'];
    var fn = this[map[idx]];
    if (fn) { fn.call(this); }
  },

  openHistory: function () {
    this.vibrate();
    try { router.replace({ uri: 'pages/history/history' }); } catch (e) { this.toast('打开失败'); }
  },

  openFav: function () {
    this.vibrate();
    try { router.replace({ uri: 'pages/fav/fav' }); } catch (e) { this.toast('打开失败'); }
  },

  openSetting: function () {
    this.vibrate();
    try { router.replace({ uri: 'pages/setting/setting' }); } catch (e) { this.toast('打开失败'); }
  },

  openAbout: function () {
    this.vibrate();
    try { router.replace({ uri: 'pages/about/about' }); } catch (e) { this.toast('打开失败'); }
  },

  /* ── 公共小工具 ── */
  vibrate: function () {
    try { vibrator.vibrate({ mode: 'short' }); } catch (e) {}
  },

  toast: function (msg) {
    var that = this;
    this.toastText = String(msg || '').substring(0, 24);
    this.toastShow = true;
    try { if (this.toastTimer) { clearTimeout(this.toastTimer); } } catch (e) {}
    this.toastTimer = setTimeout(function () { that.toastShow = false; }, 1500);
  },

  /* ★ 表冠接管：lite 的列表要靠 list.rotation({focus:true}) 才能被表冠滚动。
   *   多段补焦：数据落地会重建 <list>，只 arm 一次会被冲掉。*/
  crown: function (on) {
    var that = this;
    var arm = function () {
      try {
        var el = that.$refs && that.$refs.list;
        if (el && el.rotation) { el.rotation({ focus: !!on }); }
      } catch (e) {}
    };
    try { setTimeout(arm, 50); } catch (e) { arm(); }
    if (on) {
      try { setTimeout(arm, 400); } catch (e) {}
      try { setTimeout(arm, 1100); } catch (e) {}
    }
  },

  /* 右滑退出应用（照 Weardict 原包：direction==='right' && distance>=150 → terminate）
   * ⚠️ 挂在 <list> 上才可靠，div 的 onswipe 真机不触发。*/
  handleSwipe: function (e) {
    if (!e || e.direction !== 'right') { return; }
    if (e.distance !== undefined && e.distance < 150) { return; }
    try {
      if (appSys.default && typeof appSys.default.terminate === 'function') { appSys.default.terminate(); return; }
      if (typeof appSys.terminate === 'function') { appSys.terminate(); return; }
    } catch (err) {}
    this.toast('退出失败');
  }
};

/* 清首尾空白（lite 无 trim 保证，自己手写）*/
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
