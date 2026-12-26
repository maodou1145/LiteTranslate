import router from '../../common/router.js';
import common from '../../common/common.js';
import Device from '@system.device';
import crown from '../../common/crown.js';
import dictv5 from '../../common/dictv5.js';

var SENT_BASE = 'internal://app/rawfile/exam_sentences/';
var PAGE_SIZE = 20;

var ALLOWED_TAGS = ['zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts', 'toefl', 'gre', 'all'];

/* 跨实例保留上次浏览位置（进单词详情/返回时不重置） */
var LAST_TAG = '';
var LAST_PAGE = 0;
var LAST_ITEMS = [];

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

        prevBg: '#181818',
        prevColor: '#666666',
        nextBg: '#262626',
        nextColor: '#ffffff',

        hdrWPct: 86,
        barWPct: 92,
        listWPct: 92,
        listHPct: 62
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

        try {
            Device.getInfo({
                success: function (d) {
                    var shape = d && d.screenShape ? String(d.screenShape) : '';
                    var r = (shape === 'rect');
                    if (!shape) { r = Number(d.screenHeight) > Number(d.screenWidth); }
                    self.applyPctLayout(r);
                },
                fail: function () {}
            });
        } catch (e) {}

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

    applyPctLayout(rect) {
        if (rect) {
            this.hdrWPct = 86;
            this.barWPct = 92;
            this.listWPct = 92;
            this.listHPct = 62;
        } else {
            this.hdrWPct = 62;
            this.barWPct = 86;
            this.listWPct = 80;
            this.listHPct = 55;
        }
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
        this.prevBg = first ? '#181818' : '#262626';
        this.prevColor = first ? '#666666' : '#ffffff';
        this.nextBg = last ? '#181818' : '#262626';
        this.nextColor = last ? '#666666' : '#ffffff';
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
                list.push({
                    kind: kind,
                    kindBg: kind === '真题' ? '#0091ff' : '#3a6a3a',
                    kindColor: '#ffffff',
                    en: trimStr(f[1]),
                    zh: trimStr(f[2]),
                    mark: trimStr(f[3])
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

    prevPage() {
        if (this._pageLoading || this.pageIndex <= 0) { return; }
        this.loadPage(this.pageIndex - 1);
    },

    nextPage() {
        if (this._pageLoading || this.pageIndex >= this.pageCount - 1) { return; }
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
