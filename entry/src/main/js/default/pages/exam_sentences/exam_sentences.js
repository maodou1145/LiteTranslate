import router from '../../common/router.js';
import common from '../../common/common.js';
import crown from '../../common/crown.js';
import dictv5 from '../../common/dictv5.js';
import devui from '../../common/devui.js';
import textlayout from '../../common/textlayout.js';

/* 按字号缩放近似字符宽度，计算文本在固定宽度内的行数（不用正则） */
function countRows(str, widthPx, fontPx) {
    var src = String(str || '');
    var scale = fontPx / 30;
    var rows = 1;
    var rowPx = 0;
    for (var i = 0; i < src.length; i++) {
        var code = src.charCodeAt(i);
        if (code === 10 || code === 13) { rows++; rowPx = 0; continue; }
        var px = textlayout.getCharPx(code) * scale;
        if (rowPx + px <= widthPx) {
            rowPx += px;
        } else {
            rowPx = px;
            rows++;
        }
        if (code >= 0xD800 && code <= 0xDBFF) { i++; }
    }
    if (rows < 1) { rows = 1; }
    if (rows > 4) { rows = 4; }
    return rows;
}

var SENT_BASE = 'internal://app/rawfile/exam_sentences/';
var PAGE_SIZE = 20;

var ALLOWED_TAGS = ['zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts', 'toefl', 'gre', 'all'];

/* 跨实例保留上次浏览位置（进单词详情/返回时不重置） */
var LAST_TAG = '';
var LAST_PAGE = 0;
var LAST_ITEMS = [];

var SAVE_KEY = 'examSentState';

function readSaved() {
    var st = null;
    try {
        $app.getData(function (d) {
            if (d && d[SAVE_KEY] && typeof d[SAVE_KEY] === 'object') { st = d[SAVE_KEY]; }
        });
    } catch (e) {}
    return st;
}

function writeSaved(st) {
    try {
        var cur = {};
        $app.getData(function (d) { cur = d || {}; });
        cur[SAVE_KEY] = st;
        $app.saveData(cur);
    } catch (e) {}
}

function tagOk(t) {
    for (var i = 0; i < ALLOWED_TAGS.length; i++) {
        if (ALLOWED_TAGS[i] === t) { return true; }
    }
    return false;
}

function trimStr(s) {
    var str = String(s || '');
    var a = 0, b = str.length - 1;
    while (a <= b && str.charCodeAt(a) <= 32) { a++; }
    while (b >= a && str.charCodeAt(b) <= 32) { b--; }
    return a <= b ? str.substring(a, b + 1) : '';
}

function splitTab(s, n) {
    var parts = [];
    var cur = '';
    var src = String(s || '');
    for (var i = 0; i < src.length; i++) {
        var c = src.charAt(i);
        if (c === '\t') {
            parts.push(cur);
            cur = '';
        } else {
            cur += c;
        }
    }
    parts.push(cur);
    return parts;
}

export default {
    data: {
        tag: 'all',
        title: '常考例文',
        total: 0,

        pageIndex: 0,
        pageNum: 1,
        pageCount: 1,
        items: [],
        subText: '正在加载常考例文…',

        prevBg: '#11ffffff',
        prevColor: '#66ffffff',
        nextBg: '#22ffffff',
        nextColor: '#ffffff',

        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 },
    },

    onInit() {
        var self = this;
        this._destroyed = false;
        this._idxLines = null;
        this._pageLoading = false;
        this._timerList = [];

        try {
            common.getParams(this, function () {});
        } catch (e) {}
        this.tag = String(this.tag || 'all');
        this.title = String(this.title || '常考例文');
        this.total = Number(this.total) || 0;
        var saved = readSaved();
        if (!tagOk(this.tag)) {
            if (saved && tagOk(saved.tag)) {
                this.tag = saved.tag;
                this.title = saved.title || this.title;
                this.total = Number(saved.total) || this.total;
            } else { this.tag = 'all'; }
        }
        writeSaved({ tag: this.tag, title: this.title, total: this.total });

        devui.attach(this);

        if (!tagOk(this.tag)) { this.tag = 'all'; }

        var self2 = this;
        this._loadIndex(function (ok) {
            if (self2._destroyed) { return; }
            if (!ok) {
                self2.subText = '常考例文索引读取失败，请返回重试';
                return;
            }
            if (LAST_TAG === self2.tag && LAST_ITEMS.length > 0) {
                var pg = LAST_PAGE;
                if (pg < 0) { pg = 0; }
                if (pg >= self2.pageCount) { pg = self2.pageCount - 1; }
                self2.pageIndex = pg;
                self2.pageNum = pg + 1;
                self2.items = LAST_ITEMS.slice(0);
                self2.refreshSubText('');
                self2.refreshNavColors();
                self2.armCrownLater(60);
            } else {
                self2.loadPage(0);
            }
        });
    },

    onShow() {
        this.armCrownLater(100);
    },

    onHide() {
        crown.off(this, 'sentList');
    },

    onDestroy() {
        this._destroyed = true;
        this.clearTimers();
        crown.off(this, 'sentList');
        devui.destroy(this);
    },

    clearTimers() {
        var list = this._timerList || [];
        for (var i = 0; i < list.length; i++) {
            clearTimeout(list[i]);
            clearInterval(list[i]);
        }
        this._timerList = [];
        if (this._crownTimer) { clearTimeout(this._crownTimer); this._crownTimer = null; }
    },

    later(fn, ms) {
        var t = setTimeout(function () { fn(); }, ms);
        if (!this._timerList) { this._timerList = []; }
        this._timerList.push(t);
        return t;
    },

    armCrownLater(ms) {
        var self = this;
        if (this._crownTimer) { clearTimeout(this._crownTimer); }
        this._crownTimer = setTimeout(function () {
            if (!self._destroyed) { crown.on(self, 'sentList'); }
        }, ms || 60);
    },

    refreshSubText(overrideText) {
        if (overrideText) {
            this.subText = overrideText;
        } else {
            this.subText = '共 ' + this.total + ' 条 · 第 ' + this.pageNum + ' / ' + this.pageCount + ' 页';
        }
    },

    refreshNavColors() {
        var first = this.pageIndex <= 0;
        var last = this.pageIndex >= this.pageCount - 1;
        this.prevBg = first ? '#11ffffff' : '#22ffffff';
        this.prevColor = first ? '#66ffffff' : '#ffffff';
        this.nextBg = last ? '#11ffffff' : '#22ffffff';
        this.nextColor = last ? '#66ffffff' : '#ffffff';
    },

    _loadIndex(cb) {
        var self = this;
        var uri = SENT_BASE + this.tag + '.idx';
        dictv5.readWholeText(uri, function (txt) {
            if (self._destroyed) { return; }
            var raw = String(txt || '');
            var parts = raw.split('\n');
            var lines = [];
            for (var i = 0; i < parts.length; i++) {
                var t = trimStr(parts[i]);
                if (t) { lines.push(t); }
            }
            if (!lines.length) { cb(false); return; }
            self._idxLines = lines;
            self.pageCount = lines.length;
            if (!self.total) { self.total = (lines.length - 1) * PAGE_SIZE; }
            cb(true);
        });
    },

    loadPage(pageIdx) {
        if (!this._idxLines || !this._idxLines.length || this._pageLoading) { return; }
        var totalPages = this._idxLines.length;
        var idx = Number(pageIdx) || 0;
        if (idx < 0) { idx = 0; }
        if (idx >= totalPages) { idx = totalPages - 1; }

        var parts = String(this._idxLines[idx]).split(',');
        if (parts.length < 2) {
            this.subText = '分页索引异常，请返回重试';
            return;
        }
        var start = parseInt(parts[0], 10);
        var len = parseInt(parts[1], 10);
        if (!(start >= 0) || !(len > 0) || len > 4096) {
            this.subText = '分页区间异常，请返回重试';
            return;
        }

        this._pageLoading = true;
        this.refreshSubText('正在加载第 ' + (idx + 1) + ' 页…');
        var self = this;
        var settled = false;
        var done = function (txt) {
            if (settled) { return; }
            settled = true;
            if (self._destroyed) { return; }
            self._pageLoading = false;
            var lines = String(txt || '').split('\n');
            var list = [];
            for (var i = 0; i < lines.length; i++) {
                var line = trimStr(lines[i]);
                if (!line) { continue; }
                var f = splitTab(line);
                if (f.length < 4) { continue; }
                var kind = trimStr(f[0]);
                var enText = trimStr(f[1]);
                var zhText = trimStr(f[2]);
                var enRows = countRows(enText, 312, 22);
                var zhRows = countRows(zhText, 312, 20);
                var enH = enRows * 28;
                var zhH = zhRows * 26;
                list.push({
                    kind: kind,
                    kindBg: kind === '真题' ? '#0091ff' : '#3a6a3a',
                    kindColor: '#ffffff',
                    en: enText,
                    zh: zhText,
                    mark: trimStr(f[3]),
                    enH: enH,
                    zhH: zhH,
                    cardH: 48 + enH + zhH
                });
            }
            if (!list.length) {
                self.refreshSubText('本页读取失败 · 请再点一次翻页');
                return;
            }
            self.pageIndex = idx;
            self.pageNum = idx + 1;
            self.items = list;
            LAST_TAG = self.tag;
            LAST_PAGE = idx;
            LAST_ITEMS = list.slice(0);
            self.refreshSubText('');
            self.refreshNavColors();
            self.armCrownLater(80);
        };

        dictv5.readFileSlice(SENT_BASE + this.tag + '.txt', start, len, function (txt) {
            done(txt);
        });
        this.later(function () { done(''); }, 4500);
    },

    scrollTop() {
        try {
            if (this.$refs.sentList && this.$refs.sentList.scrollTo) {
                this.$refs.sentList.scrollTo({ index: 0 });
            }
        } catch (e) {}
    },

    prevPage() {
        if (this._pageLoading || this.pageIndex <= 0) { return; }
        this.scrollTop();
        this.loadPage(this.pageIndex - 1);
    },

    nextPage() {
        if (this._pageLoading || this.pageIndex >= this.pageCount - 1) { return; }
        this.scrollTop();
        this.loadPage(this.pageIndex + 1);
    },

    goBack() {
        crown.off(this, 'sentList');
        var last = '';
        try { last = router.getLastUri() || ''; } catch (e) {}
        if (last && last.indexOf('exam_home') !== -1) {
            router.back();
        } else {
            router.replace({ uri: 'pages/exam_home/exam_home' });
        }
    },

    onSwipe(e) {
        if (e && e.direction === 'right' && e.distance >= 150) {
            this.goBack();
        }
    }
};
