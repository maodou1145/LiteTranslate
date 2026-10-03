/*
 * 词典设置页：联网 / 本地 二选一
 * 选择写进 internal://app/nx_trmode.txt（与主页共用同一个文件），
 * 返回主页时主页 onShow 会重新读它并同步。
 * ⚠️ 写文件**失败时静默**，不弹提示（仿真器写不进 internal://app，弹提示会误导）。
 */
import device from '@system.device';
import file from '@system.file';
import router from '@system.router';

var FILE_TRMODE = 'internal://app/nx_trmode.txt';

/* ★ 翻译模式的应用级读写（跨页共享，不依赖文件 I/O）。
 *   为什么：lite 上文件持久化不可靠（真机也会写失败）——
 *   只靠文件存模式会导致「设置页选了本地、回主页仍是联网」。
 *   app.js 的导出对象上挂了 trMode 字段，getApp() 即可拿到。*/
/* ★ 模式值白名单：只有 'local' / 'net' 才算「已设置」
 *   （app.js 的 trMode 初始为空串 = 未知，会去读文件）*/
function isMode(v) {
  return (v === 'local' || v === 'net');
}

function appModeGet() {
  try {
    var a = getApp();
    if (a && isMode(a.trMode)) { return a.trMode; }
  } catch (e) {}
  try {
    var b = $app;
    if (b && isMode(b.trMode)) { return b.trMode; }
  } catch (e) {}
  return '';
}

function appModeSet(m) {
  if (!isMode(m)) { return; }
  try { var a = getApp(); if (a) { a.trMode = m; } } catch (e) {}
  try { if ($app) { $app.trMode = m; } } catch (e) {}
}


export default {
  data: {
    screenW: '466px',
    screenH: '466px',
    isNet: true,
    isLocal: false,
  },

  /* ★ 进入页面：表冠焦点 + **数据加载兜底**。
   *   ⚠️ lite 的 onInit **不可靠**（部分环境根本不触发）→ 必须由 onShow 兜底，
   *      否则「联网/本地」的选中态永远停在初值。loadMode 每次都重读是对的
   *      （用户可能刚从主页切过模式）。*/
  onShow: function () {
    this.crown(true);
    this.applyMetrics();
    this.loadMode();
  },

  /* 离开页面：释放表冠焦点 */
  onHide: function () {
    this.crown(false);
  },

  onInit: function () {
    this.applyMetrics();
    this.loadMode();
  },

  /* ── 屏幕尺寸 ──
   * ⚠️ 写 data（screenW/H）会让 `<list>` 重渲染、丢掉表冠焦点，而 getInfo 是异步的。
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
          if (that.screenW !== sw) { that.screenW = sw; }
          if (that.screenH !== sh) { that.screenH = sh; }
          that.crown(true);          /* ★ 数据落地后重新补焦 */
        },
        fail: function () { that.crown(true); }
      });
    } catch (e) {}
  },

  /* 当前项前面加 ● */
  mark: function (m) {
    var net = (m !== 'local');
    this.isNet = net;
    this.isLocal = !net;
    /* ★★ 本页**唯一**的 data 写入点 ⇒ 写完必须补一次表冠焦点（2026-10-03）：
     *   技能 §4.5c5/§4.5c8：任何 data 写入都会让 `<list>` 重渲染并丢掉 `rotation` 焦点。
     *   数据是异步加载的（onShow → loadMode → 文件/全局 → mark），
     *   落地时机晚于 crown 的前几次补焦 ⇒ 表冠滑不动。
     *   把补焦收敛在这里，任何调用 mark() 的路径都自动覆盖。*/
    this.crown(true);
  },

  loadMode: function () {
    var that = this;
    /* ★ 优先读应用级全局（可靠）*/
    var g = appModeGet();
    if (g) { this.mark(g); return; }
    /* 降级：读文件 */
    try {
      file.readText({
        uri: FILE_TRMODE,
        length: 32,
        success: function (res) {
          var t = '';
          if (res) {
            if (typeof res.text === 'string') { t = res.text; }
            else if (typeof res === 'string') { t = res; }
          }
          t = String(t || '');
          that.mark(t.indexOf('local') === 0 ? 'local' : 'net');
        },
        fail: function () { that.mark('net'); }
      });
    } catch (e) { this.mark('net'); }
  },

  save: function (m) {
    this.mark(m);                  /* 界面立刻切换 */
    /* ★ 主通道：应用级全局状态（跨页可靠，不走文件）*/
    appModeSet(m);
    /* 辅助通道：文件（供重启后恢复；写失败也不影响本次使用）*/
    try {
      file.writeText({ uri: FILE_TRMODE, text: m, success: function () {}, fail: function () {} });
    } catch (e) {}
    /* ⚠️ 不弹任何提示 */
  },

  pickNet: function () { this.save('net'); },
  pickLocal: function () { this.save('local'); },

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
