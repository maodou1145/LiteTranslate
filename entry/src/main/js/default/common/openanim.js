/*
 * openanim.js —— NexusBox 风格「伪共享元素」页面过渡动画模块
 *
 * 与主页 home.js 配套：
 *  1. 去程（主页 -> 一级目标页）：
 *     主页先跑 openAni 0->1（彩色圆角色块从卡片图标原位放大滑向屏幕正中，黑底淡入铺满），
 *     动画完成后 router.push 带 openIdx 跳目标页；目标页本模块把 openAni 0->1（300ms），
 *     同色图标从 120px 放大到 240px 并连同黑底遮罩一起淡出，露出真实页面。
 *  2. 回程（一级目标页 -> 主页）：
 *     主页靠模块级标记恢复 openIdx 和 offsetY，让 openAni 1->0（400ms），
 *     全屏黑块缩回卡片图标原位，菜单同时淡入。
 *
 * 注意：lite common 模块按页面内联，定时器一律挂在页面实例 ctx._oaTimer 上，随实例销毁清理。
 */

var ICONS = [
    { bg: '#3B82F6', ch: 'A' },   /* 0 英文查词 */
    { bg: '#F59E0B', ch: '中' },  /* 1 中文反查 */
    { bg: '#10B981', ch: '词' },  /* 2 单词笔记 */
    { bg: '#8B5CF6', ch: '史' },  /* 3 搜索历史 */
    { bg: '#06B6D4', ch: '设' },  /* 4 词典设置 */
    { bg: '#64748B', ch: 'i' }    /* 5 关于词典 */
];

function getInfo(idx) {
    var i = Number(idx);
    if (!(i >= 0 && i < ICONS.length)) { i = 0; }
    return ICONS[i];
}

function buildStyles(idx, t) {
    var inf = getInfo(idx);
    var s = Math.round(120 + 120 * t);      /* 120 -> 240 */
    var r = Math.round(28 + 40 * t);        /* 28 -> 68 */
    var fs = Math.round(60 + 50 * t);       /* 60 -> 110 */
    return {
        iconStyle: 'width:' + s + 'px;height:' + s + 'px;border-radius:' + r + 'px;background-color:' + inf.bg + ';',
        textStyle: 'font-size:' + fs + 'px;width:' + s + 'px;line-height:' + s + 'px;color:#FFFFFF;text-align:center;',
        ch: inf.ch
    };
}

/* 在目标页 onInit 中调用：必须在任何 common.clean() 之前调用！ */
function attachEnter(ctx) {
    var idx = Number(ctx.openIdx);
    if (!(idx >= 0 && idx < ICONS.length)) {
        idx = -1;
        try {
            $app.getAllParams(function (p) {
                if (p && p.openIdx !== undefined && p.openIdx !== '') {
                    var v = Number(p.openIdx);
                    if (v >= 0 && v < ICONS.length) { idx = v; }
                }
            });
        } catch (e) {}
    }
    if (idx >= 0 && idx < ICONS.length) {
        ctx.openIdx = idx;
        ctx.openAni = 0;
        var st = buildStyles(idx, 0);
        ctx.openIconCh = st.ch;
        ctx.openIconStyle = st.iconStyle;
        ctx.openTextStyle = st.textStyle;
        return true;
    }
    ctx.openIdx = -1;
    ctx.openAni = 1;
    return false;
}

/* 在目标页 onShow 中调用 */
function playEnter(ctx) {
    if (!ctx || ctx.openIdx < 0 || ctx.openIdx >= ICONS.length) { return; }
    if (ctx._oaPlayed) { return; }
    ctx._oaPlayed = true;
    clearTimers(ctx);
    var st0 = buildStyles(ctx.openIdx, ctx.openAni || 0);
    ctx.openIconStyle = st0.iconStyle;
    ctx.openTextStyle = st0.textStyle;
    ctx._oaDelayTimer = setTimeout(function () {
        ctx._oaDelayTimer = null;
        var startTime = Date.now();
        var duration = 300;
        ctx._oaTimer = setInterval(function () {
            var p = Math.min((Date.now() - startTime) / duration, 1);
            var eased = 1 - Math.pow(1 - p, 3);
            ctx.openAni = p >= 1 ? 1 : eased;
            var st = buildStyles(ctx.openIdx, eased);
            ctx.openIconStyle = st.iconStyle;
            ctx.openTextStyle = st.textStyle;
            if (p >= 1) { clearTimers(ctx); }
        }, 33);
    }, 150);
}

function clearTimers(ctx) {
    if (ctx._oaDelayTimer) { clearTimeout(ctx._oaDelayTimer); ctx._oaDelayTimer = null; }
    if (ctx._oaTimer) { clearInterval(ctx._oaTimer); ctx._oaTimer = null; }
}

function stop(ctx) {
    if (!ctx) { return; }
    clearTimers(ctx);
    if (ctx.openIdx >= 0) { ctx.openAni = 1; }
}

export default {
    ICONS: ICONS,
    getInfo: getInfo,
    buildStyles: buildStyles,
    attachEnter: attachEnter,
    playEnter: playEnter,
    stop: stop
};
