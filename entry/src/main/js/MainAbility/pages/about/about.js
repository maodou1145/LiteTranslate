/*
 * 关于词典页：显示名称与**真实**词库规模。
 * 规模不写死 —— 从两个索引的头行（"总字节数|总行数|采样点数"）里读「总行数」，
 * 这样词库重新生成后数字自动跟着变。
 */
import device from '@system.device';
import file from '@system.file';
import router from '@system.router';

/* ★ 内嵌兜底值 —— 由 tools/reverse/merge_weardict.py 在生成词库后**自动改写**这两行。
 * 用途：**预览器不支持 `@system.file` 读 rawfile**（真机可以），
 *       读不到索引时用它们兜底，保证数字照样显示、不至于是一排「—」。*/
var FALLBACK_DICT_ROWS = '11335';
var FALLBACK_CN_ROWS = '9799';

/* ★ 幂等标志：onShow 与 onInit **都会**调 applyMetrics/loadSizes
 *   （onInit 在 lite 上不可靠，必须由 onShow 兜底），靠这两个标志避免重复读文件。
 *   ⚠️ 模块级变量会跨页面实例残留 —— 但本页的加载是「一次性、结果恒定」的
 *   （词库规模与屏幕尺寸不会变），残留 true 反而省一次读，是安全的。*/
var SIZE_LOADED = false;
var SIZES_LOADED = false;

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

export default {
  data: {
    screenW: '466px',
    screenH: '466px',
    /* ⚠️⚠️ 初值**绝不能用 `'—'`（em dash U+2014）**！
     *   lite 字体未必有这个字形 → 渲染成**空白** → 看起来就是「这行小字没显示」。
     *   2026-10-02 踩过：三行带 {{}} 绑定的小字全空白，根因就是这个。
     *   ⇒ 初值直接给**有字形的兜底文本**：数字用内嵌常量，屏幕用默认圆表文案。
     *     这样即使 JS 一行都没跑（onInit 不触发的环境），界面也是可读的。*/
    dictRows: FALLBACK_DICT_ROWS,
    cnRows: FALLBACK_CN_ROWS,
    screenInfo: '圆表 466 × 466 · 自适应',
  },

  /* ★ 进入页面：表冠焦点 + **数据加载兜底**。
   *   ⚠️ 为什么必须在 onShow 也调一次（不只是 onInit）：
   *     lite 的 onInit **不可靠** —— DevEco 预览器等环境根本不触发，
   *     那样 applyMetrics/loadSizes 就永远不跑，界面停在 data 初值。
   *     （本项目跨工程踩过多次：「lite 页面生命周期 onInit 不可靠，加载入口用 onShow 兜底」。）
   *   两个方法都做了幂等保护，重复调用不会重复读文件。*/
  onShow: function () {
    this.crown(true);
    this.applyMetrics();
    this.loadSizes();
  },

  /* 离开页面：释放表冠焦点 */
  onHide: function () {
    this.crown(false);
  },

  onInit: function () {
    this.applyMetrics();
    this.loadSizes();
  },

  applyMetrics: function () {
    var that = this;
    if (SIZE_LOADED) { return; }        /* ★ 幂等：onShow/onInit 都会调，只跑一次 */
    try {
      device.getInfo({
        success: function (d) {
          SIZE_LOADED = true;           /* ⚠️ 只在**成功**时锁定：失败要允许重试 */
          var w = 466;
          var h = 466;
          if (d) {
            if (d.windowWidth) { w = d.windowWidth; }
            if (d.windowHeight) { h = d.windowHeight; }
          }
          that.screenW = w + 'px';
          that.screenH = h + 'px';
          /* 形态诊断（判据与主页一致：纯宽高比）。
           * ⚠️ 文案必须短 —— 这行在 70% 宽的文本框里（约 293px @26px 字号），
           *    超过约 11 个汉字/22 个西文字符就会被裁。
           *    正常显示「圆表 454×454」；设备报错时补「 已修正」而不是贴原始值。*/
          var devShape = (d && d.screenShape) ? String(d.screenShape) : '';
          var isRect = (h > w + 10);
          var conflict = !!devShape && ((devShape === 'rect') !== isRect);
          /* ★ 主标题已改为「屏幕适配」，这里的小字**不再带「屏幕」前缀**（否则重复）。
           *   整行仍只用一个 text 渲染 —— 拆成两个 text 时值那个会不显示（踩过）。*/
          that.screenInfo = (isRect ? '方表 ' : '圆表 ') + w + ' × ' + h
                          + (conflict ? ' · 已自动修正' : ' · 自适应');
          that.crown(true);        /* ★ 数据落地后重新补焦 */
        },
        fail: function () { that.crown(true); }
      });
    } catch (e) {}
  },

  /* 读某个索引的第一行头「总字节数|总行数|采样点数」→ 回调总行数。
   * ⚠️ 绝不能说"索引很小所以不用传 length"：dict.idx 已 13799 B > 默认上限 4096，
   *    不传 length 会直接 fail(302)。显式 length: 256 取头行。*/
  /* 读索引头行取「总行数」。**两个 URI 前缀都试**（各固件/预览器支持的前缀不同），
   * 都失败则回落到内嵌常量 —— 保证任何环境下都有数字，不会是一排「—」。*/
loadSizes: function () {
    var that = this;
    if (SIZES_LOADED) { return; }       /* ★ 幂等：避免 onShow/onInit 重复读文件 */
    SIZES_LOADED = true;
    /* ⚠️ 词库已移到子目录 ltdict/ 且改扩展名为 .dat（照键盘的布局）——
     *   根目录下的 dict.idx/dict_cn.idx 已不存在，必须读新路径。*/
    /* ★ 数据落地会重渲染 <list> → 丢掉表冠焦点 ⇒ 写完补回来（技能 §4.5c5/§4.5c8）*/
    /* ★ 词数直接读生成器写的统计清单 `ltdict/STAT.txt`（内容形如 `en=6647`）。
     *   词典本体已改成上游那种 key/value 两层 trie（rawfile/enst、rawfile/cnst），
     *   启动期**数不出来**（旧做法读 eni.dat 行数已失效）。
     *   ⚠️ 读失败时保持 FALLBACK_* 初值，并把值写回（免得小字一直空白）。*/
    try {
      file.readText({
        uri: 'internal://app/rawfile/ltdict/STAT.txt',
        length: 128,
        success: function (res) {
          var t = (res && typeof res.text === 'string') ? res.text : '';
          /* ⚠️⚠️ 绝不能用正则字面量！**JerryScript 的 snapshot 生成器
           *   不支持它**，会报 `Failed to convert the about.js file to a snapshot`
           *   —— 构建仍算成功，但那页在真机上没有 .bc、根本跑不起来。
           *   ⇒ 一律用 indexOf + parseInt 手写解析。*/
          that.dictRows = pickNum(t, 'en=', FALLBACK_DICT_ROWS);
          that.cnRows = pickNum(t, 'cn=', FALLBACK_CN_ROWS);
          that.crown(true);          /* 数据落地 → 补表冠焦点 */
        },
        fail: function () {
          that.dictRows = FALLBACK_DICT_ROWS;
          that.cnRows = FALLBACK_CN_ROWS;
          that.crown(true);
        }
      });
    } catch (e) { }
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

/* 从 `key=123` 文本里取数值（不用正则：JerryScript snapshot 不支持正则字面量） */
function pickNum(t, key, fallback) {
  var at = String(t || '').indexOf(key);
  if (at < 0) { return fallback; }
  var i = at + key.length;
  var buf = '';
  while (i < t.length) {
    var c = t.charAt(i);
    if (c >= '0' && c <= '9') { buf += c; i++; } else { break; }
  }
  return buf ? buf : fallback;
}
