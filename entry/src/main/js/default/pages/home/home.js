import app from '@system.app';
import Device from '@system.device';
import router from '../../common/router.js';
import crown from '../../common/crown.js';
import openanim from '../../common/openanim.js';

/*
 * 主页（2026-12-25）：复刻腕连工具箱 NexusBox 主页与过渡动画
 *  - 不用官方 <list>：菜单组 div 整体按 offsetY 平移，1:1 跟手滑动 + 松手惯性滚动；
 *    （2026-12-26）手势引擎搬运自 NexusBox：touchStart/Move/End 记最后 3 段位移 +
 *    4 个时间戳求速度，松手 inertia() 每 33ms 按 0.85 衰减，越界 100px 橡皮筋阻尼，
 *    到顶/底或速度 <0.3 停止后 tween 200ms 回弹归位；
 *  - 图标极简自绘：纯色圆角色块 + 单字符（无 PNG 图标），灰色卡片紧凑排列；
 *  - 去程：openAni 0->1（400ms），彩色图标块从原位放大滑向屏幕中心、黑底淡入铺满 -> 跳目标页；
 *  - 回程：子页返回重建主页时读取模块级 RETURN_OPEN_IDX/RETURN_OFFSET_Y，
 *          openAni 1->0（400ms）缩回原卡片图标位置；
 *  - 冷启动：startAni 1->0（600ms）菜单组上移淡入。
 */

var STEP = 82;          /* 卡片 74 + 间距 8 */
var MENU_BASE_TOP = 52; /* 菜单组静止时 top：标题 44px -> 第一张卡片 top=96 */
var ICON_TOP0 = 111;    /* 第一张图标 44x44 的静止屏幕 top（96 + (74-44)/2 = 111） */
var ICON_SIZE = 44;

/* 手势引擎参数（搬运自 NexusBox pages/index/index.js） */
var OVERSHOOT = 100;      /* 越界橡皮筋最大拖出距离 px */
var OVERSHOOT_DAMP = 105; /* 阻尼分母：1 - gap/105（gap 到 100 时余 0.047） */
var INERTIA_FRAME = 33;   /* 惯性帧间隔 ms（≈30fps） */
var INERTIA_DECAY = 0.85; /* 每帧速度衰减 */
var MAX_SPEED = 10;       /* 松手速度上限 px/ms（nexusBox 同款） */
var MIN_VEL = 0.3;        /* 每帧位移低于此值停止惯性 */

/* 模块级变量在页面重建后仍存活（同 keyboard.js 的 LAST_CFG 机制），用于跨实例传递回程动画参数 */
var RETURN_OPEN_IDX = -1;
var RETURN_OFFSET_Y = 0;

var PAGE_GEN = 0;

export default {
    data: {
        width: 408,
        height: 480,
        barW: 408,
        labelW: 312,
        menuLeft: 0,
        iconLeft: 16,

        offsetY: 0,
        focusValue: 50,
        menuTop: MENU_BASE_TOP,
        listOpacity: 0,

        openAni: 0,
        openIdx: -1,
        startAni: 1,

        openBoxStyle: '',
        openIconSrc: '',
        openIconImgStyle: '',
    },

    onInit() {
        PAGE_GEN++;
        this._gen = PAGE_GEN;
        this._isRect = true;
        this._minOffset = -206;
        this._booted = false;
        this._moveDir = 0;
        this._moved = false;

        /* 手势速度采样（nexusBox 同款：最多 3 段位移 + 4 个时间戳，unshift 头插） */
        this._dis = [];
        this._ts = [];
        this._oriY = 0;
        this._inertiaTimer = null;

        /* 回程动画只认本模块 openItem 主动写入的 RETURN_OPEN_IDX（消费一次即清），
         * 绝不从 $app 全局参数猜 openIdx —— 全局参数里可能残留上次跳转值导致假回程。*/
        var idx = RETURN_OPEN_IDX;
        RETURN_OPEN_IDX = -1;
        if (idx >= 0 && idx < 7) {
            this.offsetY = RETURN_OFFSET_Y;
        }

        if (idx >= 0 && idx < 7) {
            this.openIdx = idx;
            this.openAni = 1;
            this.startAni = 0;
        } else {
            this.openIdx = -1;
            this.openAni = 0;
            this.startAni = 1;
            this.offsetY = 0;
        }

        var that = this;
        this.updateUI();
        Device.getInfo({
            success: function (d) {
                var rect = (d.screenShape === 'rect') || (Number(d.screenHeight) > Number(d.screenWidth));
                var w = Number(d.screenWidth) || (rect ? 408 : 466);
                if (rect && (w > 450 || w < 360)) { w = 408; }
                var h = Number(d.screenHeight) || (rect ? 480 : 466);
                that.applySize(w, h, rect);
                that.beginAnim();
            },
            fail: function () {
                that.applySize(that.width, that.height, that.width < that.height);
                that.beginAnim();
            }
        });
        this._bootTimer = setTimeout(function () { that.beginAnim(); }, 250);
    },

    applySize(w, h, rect) {
        this._isRect = !!rect;
        this.width = w;
        this.height = h;
        this.barW = rect ? w : (w - 84); /* 方屏顶满全宽（408->408）；圆屏留边防裁切 */
        this.menuLeft = rect ? 0 : Math.floor((w - this.barW) / 2);
        this.labelW = this.barW - 96;
        this.iconLeft = this.menuLeft + 16;
        /* 7 项菜单：首卡顶 96，第 7 卡底在 offset=0 时为 96+6*82+74=662 */
        this._minOffset = rect ? Math.min(0, h - 686) : Math.min(0, h - 740);
        if (this.offsetY < this._minOffset) { this.offsetY = this._minOffset; }
        if (this.offsetY > 0) { this.offsetY = 0; }
        this.updateUI();
    },

    beginAnim() {
        if (this._booted) { return; }
        this._booted = true;
        if (this._bootTimer) { clearTimeout(this._bootTimer); this._bootTimer = null; }
        var that = this;
        if (this.openIdx >= 0) {
            setTimeout(function () {
                if (!that._alive()) { return; }
                that.tween('openAni', 0, 400, null);
            }, 60);
        } else {
            this.tween('startAni', 0, 600, null);
        }
    },

    onShow() {
        crown.on(this, 'crownSlider');
    },

    onHide() {
        crown.off(this, 'crownSlider');
        this.stopInertia();
    },

    onDestroy() {
        this._destroyed = true;
        this.clearTimers();
        crown.off(this, 'crownSlider');
    },

    _alive() {
        return !this._destroyed && this._gen === PAGE_GEN;
    },

    clearTimers() {
        var keys = ['_tw_openAni', '_tw_offsetY', '_tw_startAni', '_inertiaTimer', '_crownBackTimer', '_movedTimer', '_bootTimer'];
        for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            if (this[k]) { clearInterval(this[k]); clearTimeout(this[k]); this[k] = null; }
        }
    },

    updateUI() {
        var opOpen = 1 - this.openAni * 2;
        if (opOpen < 0) { opOpen = 0; }
        var opStart = 1 - this.startAni * 2;
        if (opStart < 0) { opStart = 0; }
        this.listOpacity = Math.round(opOpen * opStart * 100) / 100;
        this.menuTop = Math.round(MENU_BASE_TOP + this.offsetY + 240 * this.startAni);

        if (this.openIdx >= 0 && this.openIdx < 7) {
            var t = this.openAni;
            var bw = Math.round(ICON_SIZE + (this.width - ICON_SIZE) * t);
            var bh = Math.round(ICON_SIZE + (this.height - ICON_SIZE) * t);
            var bl = Math.round(this.iconLeft * (1 - t));
            var bt = Math.round((ICON_TOP0 + STEP * this.openIdx + this.offsetY) * (1 - t));
            var br = Math.round(12 * (1 - t));
            this.openBoxStyle = 'width:' + bw + 'px;height:' + bh + 'px;left:' + bl + 'px;top:' + bt +
                'px;border-radius:' + br + 'px;background-color:rgba(0,0,0,' + Math.round(t * 100) / 100 + ');';

            var isz = Math.round(44 + 76 * t);
            this.openIconSrc = openanim.getInfo(this.openIdx).src;
            this.openIconImgStyle = 'width:' + isz + 'px;height:' + isz + 'px;';
        }
    },

    tween(prop, target, time, callback) {
        var timerKey = '_tw_' + prop;
        if (this[timerKey]) { clearInterval(this[timerKey]); this[timerKey] = null; }
        var startValue = Number(this[prop]) || 0;
        var delta = target - startValue;
        var that = this;
        if (Math.abs(delta) < 0.001) {
            this[prop] = target;
            this.updateUI();
            if (callback) { callback(); }
            return;
        }
        var duration = time || 200;
        var startTime = Date.now();
        this[timerKey] = setInterval(function () {
            if (!that._alive()) { clearInterval(that[timerKey]); return; }
            var p = Math.min((Date.now() - startTime) / duration, 1);
            var eased = 1 - Math.pow(1 - p, 3);
            that[prop] = (p >= 1) ? target : (startValue + delta * eased);
            that.updateUI();
            if (p >= 1) {
                clearInterval(that[timerKey]);
                that[timerKey] = null;
                if (callback) { callback(); }
            }
        }, 33);
    },

    applyScrollDelta(d) {
        var minY = this._minOffset;
        if (this.offsetY >= 0 && d > 0) {
            /* 顶部橡皮筋：越拉越沉（nexusBox 阻尼：1 - gap/105） */
            var gap = this.offsetY;
            this.offsetY = Math.min(OVERSHOOT, this.offsetY + d * (1 - gap / OVERSHOOT_DAMP));
        } else if (this.offsetY <= minY && d < 0) {
            /* 底部橡皮筋 */
            var gapB = minY - this.offsetY;
            this.offsetY = Math.max(minY - OVERSHOOT, this.offsetY + d * (1 - gapB / OVERSHOOT_DAMP));
        } else {
            this.offsetY = this.offsetY + d;
            if (this.offsetY > OVERSHOOT) { this.offsetY = OVERSHOOT; }
            if (this.offsetY < minY - OVERSHOOT) { this.offsetY = minY - OVERSHOOT; }
        }
    },

    stopInertia() {
        if (this._inertiaTimer) {
            clearInterval(this._inertiaTimer);
            this._inertiaTimer = null;
        }
    },

    /* 滑动/惯性刚结束时防误触：90ms 后才允许点开卡片 */
    markMoved() {
        var that = this;
        if (this._movedTimer) { clearTimeout(this._movedTimer); }
        this._movedTimer = setTimeout(function () { that._moved = false; }, 90);
    },

    touchStart(e) {
        if (this.openAni > 0) { return; }
        this.stopInertia();
        if (this._tw_offsetY) { clearInterval(this._tw_offsetY); this._tw_offsetY = null; }
        this._moveDir = 0;
        this._moved = false;
        this._downX = e.globalX;
        this._downY = e.globalY;
        this._oriY = e.globalY;
        this._dis = [];
        this._ts = [e.timestamp || Date.now()];
    },

    touchMove(e) {
        if (this.openAni > 0) { return; }
        var dx = e.globalX - this._downX;
        var dy = e.globalY - this._downY;
        if (!this._moveDir) {
            if (Math.abs(dy) > 10 || Math.abs(dx) > 10) {
                this._moveDir = (Math.abs(dy) >= Math.abs(dx)) ? 1 : -1;
            }
        }
        if (this._moveDir === 1) {
            this._moved = true;
            var distance = e.globalY - this._oriY;
            /* 速度采样：最多 3 段位移 + 4 个时间戳（unshift 头插，nexusBox 同款） */
            this._ts.unshift(e.timestamp || Date.now());
            this._dis.unshift(distance);
            if (this._ts.length > 4) { this._ts.length = 4; }
            if (this._dis.length > 3) { this._dis.length = 3; }
            this.applyScrollDelta(distance);
            this.updateUI();
            this._oriY = e.globalY;
        }
    },

    /* 松手：越界先回弹；界内则按最后几段采样算速度交给 inertia 减速滑行 */
    touchEnd() {
        if (this.openAni > 0) { return; }
        if (this._moveDir === 1) {
            var minY = this._minOffset;
            if (this.offsetY > 0) {
                this.tween('offsetY', 0, 200, null);
                this.markMoved();
            } else if (this.offsetY < minY) {
                this.tween('offsetY', minY, 200, null);
                this.markMoved();
            } else {
                this.inertia();
            }
        } else {
            this.markMoved();
        }
        this._moveDir = 0;
        this._dis = [];
        this._ts = [];
    },

    /* 惯性滑行（搬运自 NexusBox：速度 px/ms × 30 = 每帧位移，0.85/帧衰减，
       越界时按 gap/105 二次阻尼；到顶/底或 |vel|<0.3 后 200ms 回弹归位） */
    inertia() {
        this.stopInertia();
        var minY = this._minOffset;
        var totalDist = 0;
        var totalShift = 0;
        var n = Math.min(this._dis.length, this._ts.length - 1);
        if (n <= 0) { this.markMoved(); return; }
        for (var i = 0; i < n; i++) {
            totalDist += Math.abs(this._dis[i]);
            totalShift += this._dis[i];
        }
        var totalTime = this._ts[0] - this._ts[n];
        if (totalTime <= 0 || totalDist === 0) { this.markMoved(); return; }
        var v = Math.sign(totalShift) * Math.min(totalDist / totalTime, MAX_SPEED);
        var vel = v * 30;   /* px/ms -> px/帧（33ms ≈ 30fps） */
        var that = this;
        var oneFrame = function () {
            if (!that._alive()) { that.stopInertia(); return; }
            if (that.offsetY >= 0) {
                var gap = Math.min(OVERSHOOT, that.offsetY);
                vel *= INERTIA_DECAY - INERTIA_DECAY * (gap / OVERSHOOT_DAMP);
                that.offsetY += vel;
                if (that.offsetY >= OVERSHOOT) {
                    that.offsetY = OVERSHOOT;
                    that.stopInertia();
                    that.tween('offsetY', 0, 200, null);
                    that.markMoved();
                    return;
                }
            } else if (that.offsetY <= minY) {
                var gapB = Math.min(OVERSHOOT, minY - that.offsetY);
                vel *= INERTIA_DECAY - INERTIA_DECAY * (gapB / OVERSHOOT_DAMP);
                that.offsetY += vel;
                if (that.offsetY <= minY - OVERSHOOT) {
                    that.offsetY = minY - OVERSHOOT;
                    that.stopInertia();
                    that.tween('offsetY', minY, 200, null);
                    that.markMoved();
                    return;
                }
            } else {
                that.offsetY += vel;
                vel *= INERTIA_DECAY;
            }
            that.updateUI();
            if (Math.abs(vel) < MIN_VEL) {
                that.stopInertia();
                if (that.offsetY >= 0) { that.tween('offsetY', 0, 200, null); }
                else if (that.offsetY <= minY) { that.tween('offsetY', minY, 200, null); }
                that.markMoved();
            }
        };
        this._inertiaTimer = setInterval(oneFrame, INERTIA_FRAME);
        oneFrame();
    },

    listenCrown(e) {
        if (this.openAni > 0 || !this._booted) { return; }
        this.stopInertia();
        if (this._tw_offsetY) { clearInterval(this._tw_offsetY); this._tw_offsetY = null; }
        var value = Number(e.value);
        this.applyScrollDelta((this.focusValue - value) * 22);
        this.focusValue = value;
        if (this.focusValue === 0 || this.focusValue === 100) { this.focusValue = 50; }
        this.updateUI();
        var that = this;
        if (this._crownBackTimer) { clearTimeout(this._crownBackTimer); }
        this._crownBackTimer = setTimeout(function () {
            if (!that._alive()) { return; }
            if (that.offsetY > 0) { that.tween('offsetY', 0, 200, null); }
            else if (that.offsetY < that._minOffset) { that.tween('offsetY', that._minOffset, 200, null); }
        }, 90);
    },

    openItem(idx) {
        if (this._moved || this.openAni > 0) { return; }
        if (this._tw_offsetY) { clearInterval(this._tw_offsetY); this._tw_offsetY = null; }
        this.openIdx = idx;
        this.updateUI();

        var that = this;
        this.tween('openAni', 1, 400, function () {
            if (!that._alive()) { return; }
            RETURN_OPEN_IDX = idx;
            RETURN_OFFSET_Y = Math.round(that.offsetY);
            that.navigate(idx);
        });
    },

    navigate(idx) {
        if (idx === 0 || idx === 1) {
            var isEn = (idx === 0);
            router.push({
                uri: 'pages/search_word/search_word',
                params: {
                    entry: 'home',
                    wantType: isEn ? 'english' : 'chinese',
                    openIdx: idx
                }
            });
            return;
        }
        if (idx === 2) {
            router.push({
                uri: 'pages/exam_home/exam_home',
                params: { openIdx: 2 }
            });
            return;
        }
        var uris = ['', '', '', 'pages/wordbook/wordbook', 'pages/history/history', 'pages/settings/settings', 'pages/about/about'];
        if (idx < 3 || idx > 6) { return; }
        router.push({
            uri: uris[idx],
            params: { openIdx: idx }
        });
    },

    _kbUri() {
        return this._isRect ? 'pages/keyboard_rect/keyboard' : 'pages/keyboard_circle/keyboard';
    },

    tap0() { this.openItem(0); },
    tap1() { this.openItem(1); },
    tap2() { this.openItem(2); },
    tap3() { this.openItem(3); },
    tap4() { this.openItem(4); },
    tap5() { this.openItem(5); },
    tap6() { this.openItem(6); },
    noop() {},

    onswipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            app.terminate();
        }
    }
}
