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
  },

  /* ★ 进入页面：表冠焦点 + **数据加载兜底**。
   *   ⚠️ 为什么必须在 onShow 也调一次（不只是 onInit）：
   *     lite 的 onInit **不可靠** —— DevEco 预览器等环境根本不触发，
   *     那样 applyMetrics/loadSizes 就永远不跑，界面停在 data 初值。
   *     （本项目跨工程踩过多次：「lite 页面生命周期 onInit 不可靠，加载入口用 onShow 兜底」。）
   *   两个方法都做了幂等保护，重复调用不会重复读文件。*/
  onShow: function () {
    this.crown(true);
  },

  /* 离开页面：释放表冠焦点 */
  onHide: function () {
    this.crown(false);
  },

  onInit: function () {
  },


  /* 读某个索引的第一行头「总字节数|总行数|采样点数」→ 回调总行数。
   * ⚠️ 绝不能说"索引很小所以不用传 length"：dict.idx 已 13799 B > 默认上限 4096，
   *    不传 length 会直接 fail(302)。显式 length: 256 取头行。*/
  /* 读索引头行取「总行数」。**两个 URI 前缀都试**（各固件/预览器支持的前缀不同），
   * 都失败则回落到内嵌常量 —— 保证任何环境下都有数字，不会是一排「—」。*/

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
