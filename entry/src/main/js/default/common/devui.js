/*
 * devui.js —— devdemo 风格页面公共 UI 工具（2026-12-26 抄 hmlitewearable_devdemo 界面）
 *
 * 依据参考工程 entry/src/main/js/default/uiSizes.js 与 headerTimeBattery.js：
 *  - uiSizes：按 @system.device getInfo 的 windowWidth/windowHeight 计算
 *    screenWidth/screenHeight/uiWidth/uiHeight/topMargin/leftMargin，
 *    页面全部用这些显式 px 值内联到 style 上（不再依赖百分比容器）。
 *  - timeBatteryStr：顶部「HH:MM  电量%」，每秒刷一次，只有文本变化才写 data；
 *    电量每 15 秒查一次 @system.battery.getStatus（失败静默，只显示时间）。
 *  - 定时器挂在页面实例 ctx._devClockTimer 上，onHide/onDestroy 必须调用 hide/destroy 清理。
 */
import Device from '@system.device';
import battery from '@system.battery';

function getUiSize(w, h) {
    if (w === 280 && h === 456) return [276, 360]; /* WATCH D */
    if (w === 336 && h === 480) return [336, 396]; /* FIT2 */
    if (w === 408 && h === 480) return [336, 396]; /* FIT3 */
    if (w === 390 && h === 390) return [276, 276]; /* GT2-42mm */
    if (w === 454 && h === 454) return [336, 306]; /* GT2-46mm */
    if (w === 466 && h === 466) return [336, 306]; /* GT3 */
    if (h > w) return [Math.min(w - 16, 336), Math.min(h - 84, 396)];
    return [336, 306];
}

function compute(w, h) {
    var W = Number(w) || 408;
    var H = Number(h) || 480;
    var s = getUiSize(W, H);
    var uiW = s[0];
    var uiH = s[1];
    return {
        screenWidth: W,
        screenHeight: H,
        uiWidth: uiW,
        uiHeight: uiH,
        topMargin: Math.round((H - uiH) / 2),
        leftMargin: Math.round((W - uiW) / 2)
    };
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function readTime() {
    var d = new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function setClockText(ctx) {
    if (!ctx) { return; }
    var t = readTime();
    var b = ctx._devBatt || '';
    var txt = b ? (t + '  ' + b) : t;
    if (txt !== ctx._devLastText) {
        ctx._devLastText = txt;
        ctx.timeBatteryStr = txt;
    }
}

function pollBattery(ctx) {
    if (!ctx || ctx._devDead) { return; }
    try {
        battery.getStatus({
            success: function (s) {
                if (!ctx || ctx._devDead) { return; }
                var lv = Math.round(((s && typeof s.level === 'number') ? s.level : 0) * 100);
                if (lv < 0) { lv = 0; }
                if (lv > 100) { lv = 100; }
                ctx._devBatt = lv + '%';
                setClockText(ctx);
            },
            fail: function () {}
        });
    } catch (e) {}
}

function stopClock(ctx) {
    if (!ctx) { return; }
    if (ctx._devClockTimer) {
        clearInterval(ctx._devClockTimer);
        ctx._devClockTimer = null;
    }
}

function startClock(ctx) {
    if (!ctx) { return; }
    stopClock(ctx);
    setClockText(ctx);
    pollBattery(ctx);
    ctx._devClockTimer = setInterval(function () {
        if (!ctx || ctx._devDead) { return; }
        setClockText(ctx);
        ctx._devTick = (ctx._devTick || 0) + 1;
        if (ctx._devTick % 15 === 0) { pollBattery(ctx); }
    }, 1000);
}

var devui = {
    compute: compute,
    /* onInit 调用：先给默认 408x480，再异步用 getInfo 校正；cb 在尺寸确定后回调（可选） */
    attach: function (ctx, cb) {
        if (!ctx) { return; }
        ctx._devDead = false;
        ctx._devLastText = '';
        ctx.uiSizes = compute(408, 480);
        if (cb) { try { cb(ctx.uiSizes); } catch (e) {} }
        try {
            Device.getInfo({
                success: function (d) {
                    if (!d || ctx._devDead) { return; }
                    var w = Number(d.windowWidth) || Number(d.screenWidth) || 408;
                    var h = Number(d.windowHeight) || Number(d.screenHeight) || 480;
                    ctx.uiSizes = compute(w, h);
                    if (cb) { try { cb(ctx.uiSizes); } catch (e) {} }
                },
                fail: function () {}
            });
        } catch (e) {}
    },
    /* onShow 调用：启动顶部时间电量刷新 */
    show: function (ctx) {
        if (!ctx) { return; }
        ctx._devDead = false;
        startClock(ctx);
    },
    /* onHide 调用：停表 */
    hide: function (ctx) {
        if (!ctx) { return; }
        stopClock(ctx);
    },
    /* onDestroy 调用：停表并标记实例已销毁 */
    destroy: function (ctx) {
        if (!ctx) { return; }
        ctx._devDead = true;
        stopClock(ctx);
    }
};

export default devui;
