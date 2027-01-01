/*
 * devui.js —— devdemo 风格页面公共 UI 工具（2026-12-26 抄 hmlitewearable_devdemo 界面）
 *
 * 依据参考工程 entry/src/main/js/default/uiSizes.js：
 *  - compute/attach：按 @system.device getInfo 的 windowWidth/windowHeight 计算
 *    screenWidth/screenHeight/uiWidth/uiHeight/topMargin/topPad/leftMargin，
 *    页面全部用这些显式 px 值内联到 style 上（不再依赖百分比容器）。
 *  - onDestory（页面销毁）必须调用 destroy 清理 _devDead 标记。
 */
import Device from '@system.device';

function getUiSize(w, h) {
    if (w === 280 && h === 456) return [276, 360]; /* WATCH D */
    if (w === 336 && h === 480) return [336, 396]; /* FIT2 */
    if (w === 408 && h === 480) return [336, 396]; /* FIT3 */
    if (w === 390 && h === 390) return [276, 276]; /* GT2-42mm */
    if (w === 454 && h === 454) return [336, 306]; /* GT2-46mm */
    if (w === 466 && h === 466) return [336, 306]; /* GT3 */
    if (w === 466 && h === 480) return [336, 306]; /* 圆屏真机 getInfo 尺寸不可靠时的兜底 */
    if (h > w) return [Math.min(w - 16, 336), Math.min(h - 84, 396)];
    return [336, 306];
}

function compute(w, h) {
    var W = Number(w) || 408;
    var H = Number(h) || 480;
    var s = getUiSize(W, H);
    var uiW = s[0];
    var uiH = s[1];
    var topMargin = Math.round((H - uiH) / 2);
    return {
        screenWidth: W,
        screenHeight: H,
        uiWidth: uiW,
        uiHeight: uiH,
        topMargin: topMargin,
        topPad: topMargin + 24,
        leftMargin: Math.round((W - uiW) / 2)
    };
}

function readNum(v) {
    var n = Number(v);
    return (n && n > 0) ? n : 0;
}

/* 圆屏：getInfo 的 windowWidth/windowHeight 在真机圆屏（466×466）上不可靠，
 * 统一按方形处理：有值用 w×w，无值按 466×466 兜底 */
function pickCircular(w) {
    if (w && w > 0) { return [w, w]; }
    return [466, 466];
}

/* 方屏：仅当 w 在 300~460 且 h>w 时信任上报尺寸，否则按 408×480 兜底 */
function pickRect(w, h) {
    if (w >= 300 && w <= 460 && h > w) { return [w, h]; }
    return [408, 480];
}

var devui = {
    compute: compute,
    /* onInit 调用：先给默认 408x480，再异步用 getInfo 校正；cb 在尺寸确定后回调（可选） */
    attach: function (ctx, cb) {
        if (!ctx) { return; }
        ctx._devDead = false;
        ctx.uiSizes = compute(408, 480);
        if (cb) { try { cb(ctx.uiSizes); } catch (e) {} }
        try {
            Device.getInfo({
                success: function (d) {
                    if (!d || ctx._devDead) { return; }
                    var shape = d.screenShape;
                    var ww = readNum(d.windowWidth);
                    var wh = readNum(d.windowHeight);
                    var sw = readNum(d.screenWidth);
                    var sh = readNum(d.screenHeight);
                    var w = ww || sw;
                    var h = wh || sh;
                    var size;
                    if (shape === 'circle') {
                        size = pickCircular(w);
                        ctx._devShape = 'circle';
                    } else if (shape === 'rect') {
                        size = pickRect(w, h);
                        ctx._devShape = 'rect';
                    } else if (w && h && (w === h || w > h || (w === 466 && h === 480) || (w === 454 && h === 480))) {
                        /* 无 screenShape：w===h / w>h / 圆屏真机 466x480 误报 视为圆屏 */
                        size = pickCircular(w);
                        ctx._devShape = 'circle';
                    } else {
                        size = pickRect(w, h);
                        ctx._devShape = 'rect';
                    }
                    ctx.uiSizes = compute(size[0], size[1]);
                    if (cb) { try { cb(ctx.uiSizes); } catch (e) {} }
                },
                fail: function () {
                    if (!ctx || ctx._devDead) { return; }
                    /* 拿不到 getInfo：方屏按 408×480，其余（含圆屏）按 466×466 兜底 */
                    var fs = ctx._devShape === 'rect' ? [408, 480] : [466, 466];
                    ctx.uiSizes = compute(fs[0], fs[1]);
                    if (cb) { try { cb(ctx.uiSizes); } catch (e) {} }
                }
            });
        } catch (e) {}
    },
    /* onDestroy 调用：标记实例已销毁（异步 getInfo 回调不再写入） */
    destroy: function (ctx) {
        if (!ctx) { return; }
        ctx._devDead = true;
    }
};

export default devui;
