import router from '../../common/router.js';
import Device from '@system.device';
import common from '../../common/common.js';
import crown from '../../common/crown.js';
import dictv5 from '../../common/dictv5.js';
import storage from '@system.storage';

var LIST_BASE = 'internal://app/rawfile/exam_lists/';
var DICT_EN_URI = 'internal://app/rawfile/dictv5/en';
var DICT_EN_B_URI = 'internal://app/rawfile/dictv5/en_b';
var DICT_LEMMA_URI = 'internal://app/rawfile/lemma';
var PAGE_SIZE = 30;

var ALLOWED_TAGS = ['zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts', 'toefl', 'gre'];

/* 跨实例保留上次浏览位置（点进详情再返回时不重置回第 1 页） */
var LAST_TAG = '';
var LAST_PAGE = 0;
var LAST_WORDS = [];
var LAST_PARAM_TAG = '';
var LAST_PARAM_TITLE = '';
var LAST_PARAM_TOTAL = 0;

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

export default {
    data: {
        tag: '',
        title: '考纲词表',
        total: 0,

        pageIndex: 0,
        pageNum: 1,
        pageCount: 1,
        words: [],
        subText: '正在加载词表…',
        picking: false,

        prevBg: '#181818',
        prevColor: '#666666',
        nextBg: '#262626',
        nextColor: '#ffffff',

        hdrWPct: 86,
        barWPct: 92,
        listWPct: 92,
        listHPct: 64
    },

    onInit() {
        var self = this;
        this._destroyed = false;
        this._idxLines = null;
        this._pageLoading = false;
        this._useExt = true;
        this._timerList = [];

        try {
            storage.get({
                key: 'ExtDict',
                default: '1',
                success: function (d) { self._useExt = (d !== '0'); }
            });
        } catch (e) {}

        try {
            common.getParams(this, function () {});
        } catch (e) {}
        this.tag = String(this.tag || '');
        this.title = String(this.title || '考纲词表');
        this.total = Number(this.total) || 0;
        /* 从详情页返回时 $app 参数已被 writeMultiParams 换成 {result,...}（不含 tag）：
         * 此时用模块级缓存恢复本词表的 tag/title/total。*/
        if (!tagOk(this.tag) && tagOk(LAST_PARAM_TAG)) {
            this.tag = LAST_PARAM_TAG;
            this.title = LAST_PARAM_TITLE || this.title;
            this.total = LAST_PARAM_TOTAL || this.total;
        }
        if (tagOk(this.tag)) {
            LAST_PARAM_TAG = this.tag;
            LAST_PARAM_TITLE = this.title;
            LAST_PARAM_TOTAL = this.total;
        }

        var rect = true;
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

        if (!tagOk(this.tag)) {
            this.subText = '词表参数缺失，请返回重选';
            return;
        }

        var self2 = this;
        this._loadIndex(function (ok) {
            if (self2._destroyed) { return; }
            if (!ok) {
                self2.subText = '词表索引读取失败，请返回重试';
                return;
            }
            if (LAST_TAG === self2.tag && LAST_WORDS.length > 0) {
                /* 从详情页返回：恢复上次浏览页（不重新拉单词） */
                var pg = LAST_PAGE;
                if (pg < 0) { pg = 0; }
                if (pg >= self2.pageCount) { pg = self2.pageCount - 1; }
                self2.pageIndex = pg;
                self2.pageNum = pg + 1;
                self2.words = LAST_WORDS.slice(0);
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
        crown.off(this, 'wordList');
    },

    onDestroy() {
        this._destroyed = true;
        this.clearTimers();
        crown.off(this, 'wordList');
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
        var self = this;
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
            this.listHPct = 63;
        } else {
            this.hdrWPct = 62;
            this.barWPct = 86;
            this.listWPct = 80;
            this.listHPct = 56;
        }
    },

    armCrownLater(ms) {
        var self = this;
        if (this._crownTimer) { clearTimeout(this._crownTimer); }
        this._crownTimer = setTimeout(function () {
            if (!self._destroyed) { crown.on(self, 'wordList'); }
        }, ms || 60);
    },

    refreshSubText(overrideText) {
        if (overrideText) {
            this.subText = overrideText;
        } else {
            this.subText = '共 ' + this.total + ' 词 · 第 ' + this.pageNum + ' / ' + this.pageCount + ' 页';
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
        var uri = LIST_BASE + this.tag + '.idx';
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
            var items = [];
            var baseNo = idx * PAGE_SIZE;
            for (var i = 0; i < lines.length; i++) {
                var w = trimStr(lines[i]);
                if (w) { items.push({ no: baseNo + items.length + 1, w: w }); }
            }
            if (!items.length) {
                self.refreshSubText('本页读取失败 · 请再点一次翻页');
                return;
            }
            self.pageIndex = idx;
            self.pageNum = idx + 1;
            self.words = items;
            LAST_TAG = self.tag;
            LAST_PAGE = idx;
            LAST_WORDS = items.slice(0);
            self.refreshSubText('');
            self.refreshNavColors();
            self.armCrownLater(80);
        };

        dictv5.readFileSlice(LIST_BASE + this.tag + '.txt', start, len, function (txt) {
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

    onPickWord(idx) {
        var item = this.words[idx];
        if (!item || this.picking || this._pageLoading) { return; }
        this.picking = true;
        this.refreshSubText('正在查询 ' + item.w + ' …');
        var self = this;
        var settled = false;
        var finish = function (obj) {
            if (settled) { return; }
            settled = true;
            if (self._destroyed) { return; }
            self.picking = false;
            if (!obj) {
                self.refreshSubText('未加载到词条，请稍后再点一次');
                self.later(function () { self.refreshSubText(''); }, 1800);
                return;
            }
            self.refreshSubText('');
            common.writeMultiParams({
                result: obj,
                searchType: 'a',
                moveY: -1
            }, function () {
                if (self._destroyed) { return; }
                crown.off(self, 'wordList');
                router.push({ uri: 'pages/show_word/show_word' });
            });
        };
        try {
            dictv5.lookupEnObj(DICT_EN_URI, DICT_EN_B_URI, DICT_LEMMA_URI, item.w, this._useExt, function (obj) {
                finish(obj);
            });
        } catch (e) {
            finish(null);
        }
        this.later(function () { finish(null); }, 9000);
    },

    goBack() {
        crown.off(this, 'wordList');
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
