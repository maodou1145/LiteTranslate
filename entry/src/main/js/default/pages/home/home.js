import app from '@system.app';
import Device from '@system.device';
import router from '../../common/router.js';
import crown from '../../common/crown.js';
import openanim from '../../common/openanim.js';

/*
 * 主页（2026-12-25）：复刻腕连工具箱 NexusBox 主页与过渡动画
 *  - 不用官方 <list>：菜单组 div 整体按 offsetY 平移，1:1 跟手滑动（无惯性）+ 表冠 slider 驱动；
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

/* 模块级变量在页面重建后仍存活（同 keyboard.js 的 LAST_CFG 机制），用于跨实例传递回程动画参数 */
var RETURN_OPEN_IDX = -1;
var RETURN_OFFSET_Y = 0;

var PAGE_GEN = 0;

export default {
    data: {
        width: 408,
        height: 480,
        barW: 336,
        labelW: 240,
        menuLeft: 36,
        iconLeft: 52,

        offsetY: 0,
        focusValue: 50,
        menuTop: MENU_BASE_TOP,
        listOpacity: 0,

        openAni: 0,
        openIdx: -1,
        startAni: 1,

        openBoxStyle: '',
        openIconBoxStyle: '',
        openIconTextStyle: '',
        openIconCh: ''
    },

    onInit() {
        PAGE_GEN++;
        this._gen = PAGE_GEN;
        this._isRect = true;
        this._minOffset = -140;
        this._booted = false;
        this._moveDir = 0;
        this._moved = false;

        /* 回程动画只认本模块 openItem 主动写入的 RETURN_OPEN_IDX（消费一次即清），
         * 绝不从 $app 全局参数猜 openIdx —— 全局参数里可能残留上次跳转值导致假回程。*/
        var idx = RETURN_OPEN_IDX;
        RETURN_OPEN_IDX = -1;
        if (idx >= 0 && idx < 6) {
            this.offsetY = RETURN_OFFSET_Y;
        }

        if (idx >= 0 && idx < 6) {
            this.openIdx = idx;
            this.openAni = 1;
            this.startAni = 0;
            this.openIconCh = openanim.getInfo(idx).ch;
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
        this.barW = rect ? (w - 72) : (w - 84);
        this.menuLeft = Math.floor((w - this.barW) / 2);
        this.labelW = this.barW - 96;
        this.iconLeft = this.menuLeft + 16;
        this._minOffset = Math.min(0, h - 620);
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
        var keys = ['_tw_openAni', '_tw_offsetY', '_tw_startAni', '_crownBackTimer', '_movedTimer', '_bootTimer'];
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

        if (this.openIdx >= 0 && this.openIdx < 6) {
            var t = this.openAni;
            var bw = Math.round(ICON_SIZE + (this.width - ICON_SIZE) * t);
            var bh = Math.round(ICON_SIZE + (this.height - ICON_SIZE) * t);
            var bl = Math.round(this.iconLeft * (1 - t));
            var bt = Math.round((ICON_TOP0 + STEP * this.openIdx + this.offsetY) * (1 - t));
            var br = Math.round(12 * (1 - t));
            this.openBoxStyle = 'width:' + bw + 'px;height:' + bh + 'px;left:' + bl + 'px;top:' + bt +
                'px;border-radius:' + br + 'px;background-color:rgba(0,0,0,' + Math.round(t * 100) / 100 + ');';

            var isz = Math.round(44 + 76 * t);
            var ibr = Math.round(12 + 20 * t);
            var ifs = Math.round(24 + 36 * t);
            var ibg = openanim.getInfo(this.openIdx).bg;
            this.openIconBoxStyle = 'width:' + isz + 'px;height:' + isz + 'px;border-radius:' + ibr + 'px;background-color:' + ibg + ';';
            this.openIconTextStyle = 'width:' + isz + 'px;height:' + isz + 'px;line-height:' + isz +
                'px;font-size:' + ifs + 'px;color:#FFFFFF;text-align:center;';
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
            this.offsetY = Math.min(60, this.offsetY + d * (1 - this.offsetY / 80));
        } else if (this.offsetY <= minY && d < 0) {
            this.offsetY = Math.max(minY - 60, this.offsetY + d * (1 - (minY - this.offsetY) / 80));
        } else {
            this.offsetY = this.offsetY + d;
            if (this.offsetY > 60) { this.offsetY = 60; }
            if (this.offsetY < minY - 60) { this.offsetY = minY - 60; }
        }
    },

    touchStart(e) {
        if (this.openAni > 0) { return; }
        if (this._tw_offsetY) { clearInterval(this._tw_offsetY); this._tw_offsetY = null; }
        this._moveDir = 0;
        this._moved = false;
        this._downX = e.globalX;
        this._downY = e.globalY;
        this._lastY = e.globalY;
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
            var stepY = e.globalY - this._lastY;
            this.applyScrollDelta(stepY);
            this.updateUI();
        }
        this._lastY = e.globalY;
    },

    /* 无惯性：松手即停，只有越界时回弹归位 */
    touchEnd() {
        var minY = this._minOffset;
        if (this._moveDir === 1) {
            if (this.offsetY > 0) {
                this.tween('offsetY', 0, 200, null);
            } else if (this.offsetY < minY) {
                this.tween('offsetY', minY, 200, null);
            }
        }
        this._moveDir = 0;
        var that = this;
        if (this._movedTimer) { clearTimeout(this._movedTimer); }
        this._movedTimer = setTimeout(function () { that._moved = false; }, 90);
    },

    listenCrown(e) {
        if (this.openAni > 0 || !this._booted) { return; }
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
        this.openIconCh = openanim.getInfo(idx).ch;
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
            var cfg = {
                targetPage: '/pages/search_word/search_word',
                backPage: '/pages/home/home',
                targetKey: 'kw',
                prompt: isEn ? '输入英文单词' : '输入中文或拼音',
                maxLen: isEn ? 40 : 30,
                forbidden: '',
                allowNewline: false,
                keyType: isEn ? 1 : 0,
                allowTypes: isEn ? '1,3' : '0,3',
                wantType: isEn ? 'english' : 'chinese',
                from: isEn ? 'en' : 'cn',
                openIdx: idx
            };
            router.push({
                uri: this._kbUri(),
                params: cfg
            });
            return;
        }
        var uris = ['', '', 'pages/wordbook/wordbook', 'pages/history/history', 'pages/settings/settings', 'pages/about/about'];
        if (idx < 2 || idx > 5) { return; }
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
    noop() {},

    onswipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            app.terminate();
        }
    }
}
