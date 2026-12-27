/*
 * openanim.js —— NexusBox 风格「伪共享元素」页面过渡动画模块
 *
 * 与主页 home.js 配套：
 *  1. 去程（主页 -> 一级目标页）：
 *     主页先跑 openAni 0->1（透明底图标从卡片原位放大滑向屏幕正中，黑底淡入铺满），
 *     动画完成后 router.push 带 openIdx 跳目标页；目标页本模块把 openAni 0->1（300ms），
 *     同一图标从 120px 放大到 240px 并连同黑底遮罩一起淡出，露出真实页面。
 *  2. 回程（一级目标页 -> 主页）：
 *     主页靠模块级标记恢复 openIdx 和 offsetY，让 openAni 1->0（400ms），
 *     全屏黑块缩回卡片图标原位，菜单同时淡入。
 *
 * 注意：lite common 模块按页面内联，定时器一律挂在页面实例 ctx._oaTimer 上，随实例销毁清理。
 */

var ICONS = [
    { src: '/common/menu/search.png' },    /* 0 英文查词 */
    { src: '/common/menu/search.png' },    /* 1 中文反查 */
    { src: '/common/menu/exam.png' },      /* 2 考纲词库 */
    { src: '/common/menu/wordbook.png' },  /* 3 单词笔记 */
    { src: '/common/menu/history.png' },   /* 4 搜索历史 */
    { src: '/common/menu/settings.png' },  /* 5 词典设置 */
    { src: '/common/menu/about.png' }      /* 6 关于词典 */
];

function getInfo(idx) {
    var i = Number(idx);
    if (!(i >= 0 && i < ICONS.length)) { i = 0; }
    return ICONS[i];
}

function buildStyles(idx, t) {
    var inf = getInfo(idx);
    var s = Math.round(120 + 120 * t);      /* 120 -> 240 */
    return {
        src: inf.src,
        imgStyle: 'width:' + s + 'px;height:' + s + 'px;'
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
        ctx.openIconSrc = st.src;
        ctx.openIconImgStyle = st.imgStyle;
        return true;
    }
    ctx.openIdx = -1;
    ctx.openAni = 1;
    return false;
}

/* 在目标页 onShow 中调用 */
function playEnter(ctx) {
    if (!ctx || ctx.openIdx < 0 || ctx.openIdx >= ICONS.length) { return; }
    /* 照 NexusBox：openAni 必须最终到 1（遮罩 opacity = 1-openAni 淡出）。
     * 若上次被 onHide/stop 打断停在中间，onShow 补播到 1，避免停在黑屏。*/
    if (ctx._oaPlayed) {
        if (ctx.openAni < 1) {
            ctx._oaPlayed = false;
        } else {
            return;
        }
    }
    ctx._oaPlayed = true;
    clearTimers(ctx);
    var st0 = buildStyles(ctx.openIdx, ctx.openAni || 0);
    ctx.openIconSrc = st0.src;
    ctx.openIconImgStyle = st0.imgStyle;
    var fromVal = Number(ctx.openAni) || 0;
    ctx._oaDelayTimer = setTimeout(function () {
        ctx._oaDelayTimer = null;
        var startTime = Date.now();
        var duration = 300;
        ctx._oaTimer = setInterval(function () {
            var p = Math.min((Date.now() - startTime) / duration, 1);
            var eased = 1 - Math.pow(1 - p, 3);
            var val = fromVal + (1 - fromVal) * eased;
            ctx.openAni = p >= 1 ? 1 : val;
            var st = buildStyles(ctx.openIdx, ctx.openAni);
            ctx.openIconSrc = st.src;
            ctx.openIconImgStyle = st.imgStyle;
            if (p >= 1) {
                ctx.openAni = 1;
                clearTimers(ctx);
            }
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
