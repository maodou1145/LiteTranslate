/*
 * search_word —— 一体候选搜索页（2026-12-26 参照轻鸿浏览器 search 界面重做）
 *
 * 交互链路（按毛豆确认）：
 *   主页点「英文查词 / 中文反查」 -> router.push 直达本候选页（带 entry:'home'、wantType、openIdx）
 *   -> 本页初始显示空候选框提示，不自动弹键盘；
 *   -> 点上方胶囊搜索框（或空框点搜索钮）-> router.replace 跳螃蟹键盘（不压 pages_array）；
 *   -> 键盘 done 回填 kw + wantType + kwSubmit:'1' -> 本页重建自动查词，
 *      下方候选框直接弹出候选词列表（英文候选/中文反查候选，带释义预览）；
 *   -> 点候选词 -> writeMultiParams(result) + router.push 跳 show_word 详情页，
 *      详情页右滑返回（router.back 弹栈回 search_word）后恢复上次候选列表不重查；
 *   -> 本页左上角返回 / 右滑返回 -> 若栈顶上一页是 home 则 router.back（触发主页缩回动画），否则直接回 home。
 *
 * ⚠️ 全文件禁止正则字面量（jerry-snapshot 不支持 Regexp）
 */
import file from '@system.file';
import storage from '@system.storage';
import Device from '@system.device';
import router from '../../common/router.js';
import common from '../../common/common.js';
import { KeepLight } from '../../common/Light.js';
import dictv5 from '../../common/dictv5.js';
import crown from '../../common/crown.js';
import openanim from '../../common/openanim.js';

var DICT_EN_URI = 'internal://app/rawfile/dictv5/en';
var DICT_EN_B_URI = 'internal://app/rawfile/dictv5/en_b';
var DICT_CN_URI = 'internal://app/rawfile/dictv5/cn';

var useExtDict = true;
storage.get({
    key: 'ExtDict',
    default: '1',
    success: function (data) { useExtDict = (data !== '0'); }
});

var historyCount = 30;
var chineseCount = 12;
var chineseCurrentCount = 0;
var chinesePendingWriteCount = 0;
var chineseWaitingForWrites = false;
var chineseResult = { words: '', preview: '', type: '', data: [] };

storage.get({
    key: 'historyCount',
    default: '30',
    success: function (data) { historyCount = Number(data); }
});
storage.get({
    key: 'chineseCount',
    default: '8',
    success: function (data) {
        chineseCount = Number(data);
        if (!(chineseCount > 0)) { chineseCount = 8; }
        if (chineseCount > 12) { chineseCount = 12; }
    }
});

var cnPreviewCache = {};

/* 跨页面实例缓存：候选页 <-> 键盘 / 详情页往返时保留上次查询与候选结果 */
var LAST_DIR = 'english';
var LAST_QUERY = '';
var LAST_ITEMS = [];
var LAST_STATE = 'idle';
var LAST_FULL_OBJ = null;
var PAGE_GEN = 0;

function trimText(s) {
    var str = String(s || '');
    var a = 0, b = str.length - 1;
    while (a <= b) {
        var c = str.charCodeAt(a);
        if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12288) { a++; } else { break; }
    }
    while (b >= a) {
        var c2 = str.charCodeAt(b);
        if (c2 === 32 || c2 === 9 || c2 === 10 || c2 === 13 || c2 === 12288) { b--; } else { break; }
    }
    return a <= b ? str.substring(a, b + 1) : '';
}

function safeName(s) {
    var src = String(s || '');
    var out = '';
    for (var i = 0; i < src.length; i++) {
        var c = src.charAt(i);
        if (c === '/' || c === '\\' || c === ':' || c === '*' || c === '?' ||
            c === '"' || c === '<' || c === '>' || c === '|') {
            out += '_';
        } else {
            out += c;
        }
    }
    return out;
}

function textOf(d) {
    if (d === undefined || d === null) { return ''; }
    if (typeof d === 'string') { return d; }
    if (d.text !== undefined) { return d.text || ''; }
    return '';
}

function cleanPreview(mean, part) {
    var src = String(mean || '');
    var out = '';
    var inBracket = false;
    for (var i = 0; i < src.length; i++) {
        var c = src.charAt(i);
        if (c === '[') { inBracket = true; continue; }
        if (c === ']') { inBracket = false; continue; }
        if (inBracket) { continue; }
        if (c === '\n' || c === '\r') { c = '；'; }
        out += c;
    }
    var compact = '';
    for (var j = 0; j < out.length; j++) {
        var ch = out.charAt(j);
        if (ch === ' ' || ch === '　') {
            if (compact && compact.charAt(compact.length - 1) !== ' ') { compact += ' '; }
        } else {
            compact += ch;
        }
    }
    var junk = ' &；;，,。.';
    var a = 0, b = compact.length - 1;
    while (a <= b && junk.indexOf(compact.charAt(a)) >= 0) { a++; }
    while (b >= a && junk.indexOf(compact.charAt(b)) >= 0) { b--; }
    var res = (a <= b) ? compact.substring(a, b + 1) : '';
    var p = String(part || '');
    if (p) { res = p + (res ? '. ' + res : ''); }
    if (res.length > 80) { res = res.substring(0, 80); }
    return res;
}

function lookupPreview(word, cb) {
    var key = String(word || '');
    if (!key) { cb(''); return; }
    if (Object.prototype.hasOwnProperty.call(cnPreviewCache, key)) {
        cb(cnPreviewCache[key]);
        return;
    }
    var settled = false;
    var finish = function (obj) {
        if (settled) { return; }
        settled = true;
        var pv = obj ? cleanPreview(obj.mean, obj.part) : '';
        if (pv) { cnPreviewCache[key] = pv; }
        cb(pv);
    };
    try {
        dictv5.lookup(DICT_EN_URI, key, function (m, k, v) {
            if (m && v) { finish(dictv5.parseEntry(v)); return; }
            dictv5.lookup(DICT_EN_B_URI, key, function (m2, k2, v2) {
                finish((m2 && v2) ? dictv5.parseEntry(v2) : null);
            });
        });
    } catch (e) { finish(null); }
    setTimeout(function () { finish(null); }, 2500);
}

export default {
    data: {
        /* 入参字段（params / $app 兜底） */
        kw: '',
        searchWord: '',
        searchType: 'a',
        wantType: '',
        entry: '',
        kwSubmit: '',
        moveY: -1,

        /* UI 状态 */
        swW: 408,
        swH: 480,
        padX: 16,
        hdrTop: 48,
        hdrTitleW: 256,
        bodyTop: 108,
        bodyH: 372,
        barW: 376,
        inputW: 250,
        inputInnerW: 214,
        areaH: 266,
        innerH: 260,
        shaderBotTop: 212,

        headerTitle: '英文查词',
        placeholder: '输入英文单词',
        idleTitle: '点击上方搜索框输入',
        emptyTitle: '未找到相关词汇',
        query: '',

        showIdle: true,
        showLoading: false,
        showList: false,
        showEmpty: false,
        isLoading: false,
        items: [],
        swayLeft: 10,

        /* 去程过渡遮罩（openanim.js） */
        openIdx: -1,
        openAni: 0,
        openIconSrc: '',
        openIconImgStyle: ''
    },

    onInit() {
        PAGE_GEN++;
        this._gen = PAGE_GEN;
        openanim.attachEnter(this);
        this._isRect = true;

        storage.get({
            key: 'ExtDict',
            default: '1',
            success: function (data) { useExtDict = (data !== '0'); }
        });

        var that = this;
        common.getParams(this, function () {
            var dir = (that.wantType === 'english' || that.wantType === 'chinese') ? that.wantType : LAST_DIR;
            LAST_DIR = dir;
            that.wantType = dir;
            that.searchType = 'a';
            that.headerTitle = (dir === 'chinese') ? '中文反查' : '英文查词';
            that.placeholder = (dir === 'chinese') ? '输入中文或拼音' : '输入英文单词';

            var pEntry = String(that.entry || '');
            var pSubmit = String(that.kwSubmit || '');
            var pKw = String(that.kw || '');
            if (!pKw && that.searchWord) { pKw = String(that.searchWord); }

            if (pEntry === 'home') {
                /* 主页首次进来：干净的空候选框 */
                LAST_QUERY = '';
                LAST_ITEMS = [];
                LAST_STATE = 'idle';
                LAST_FULL_OBJ = null;
                that.query = '';
                that.items = [];
                that.applyUiState('idle');
            } else if (pSubmit === '1' && trimText(pKw).length > 0) {
                /* 键盘输词回填：直接查词并在下方候选框弹出候选 */
                that.query = trimText(pKw);
                that.runSearch();
            } else {
                /* 从键盘取消 / 详情页返回：恢复上次候选，不重新查 */
                that.query = LAST_QUERY;
                that.items = LAST_ITEMS.slice(0);
                if (LAST_STATE === 'results' && that.items.length > 0) {
                    that.applyUiState('results');
                } else if (LAST_STATE === 'empty') {
                    that.applyUiState('empty');
                } else {
                    that.applyUiState('idle');
                }
            }
        });

        var self = this;
        Device.getInfo({
            success: function (d) {
                var rect = (d.screenShape === 'rect') || (Number(d.screenHeight) > Number(d.screenWidth));
                var w = Number(d.screenWidth) || 408;
                if (rect && (w > 450 || w < 360)) { w = 408; }
                var h = Number(d.screenHeight) || (rect ? 480 : 466);
                self._isRect = rect;
                self.applyLayout(w, h, rect);
            },
            fail: function () {}
        });
    },

    applyLayout(w, h, rect) {
        this.swW = w;
        this.swH = h;
        this.barW = rect ? (w - 32) : (w - 84);
        this.padX = Math.floor((w - this.barW) / 2);
        this.hdrTitleW = this.barW - 120;
        this.hdrTop = 48;
        this.bodyTop = 108;
        this.bodyH = h - this.bodyTop;
        this.inputW = this.barW - 124;
        this.inputInnerW = this.inputW - 32;
        this.areaH = Math.max(180, h - this.bodyTop - 60 - 22 - 16);
        this.innerH = this.areaH - 6;
        this.shaderBotTop = this.innerH - 52;
    },

    onShow() {
        openanim.playEnter(this);
        this.armCrown();
    },

    onHide() {
        this.stopSpin();
        crown.off(this, 'candList');
        openanim.stop(this);
    },

    onDestroy() {
        this._destroyed = true;
        this.stopSpin();
        this.clearSearchTimers();
        KeepLight(false);
        crown.off(this, 'candList');
        openanim.stop(this);
    },

    openMaskNoop() {},

    _alive() {
        return !this._destroyed && this._gen === PAGE_GEN;
    },

    clearSearchTimers() {
        if (this._searchTimer) { clearTimeout(this._searchTimer); this._searchTimer = null; }
        if (this._v5Timer) { clearTimeout(this._v5Timer); this._v5Timer = null; }
    },

    armCrown() {
        if (this.showList) { crown.on(this, 'candList'); }
        else { crown.off(this, 'candList'); }
    },

    applyUiState(state) {
        this.showIdle = (state === 'idle');
        this.showLoading = (state === 'loading');
        this.showList = (state === 'results');
        this.showEmpty = (state === 'empty');
        this.isLoading = (state === 'loading');
        LAST_STATE = state;
        var that = this;
        setTimeout(function () {
            if (that._alive()) { that.armCrown(); }
        }, 60);
    },

    /* ---------------- 摇摆加载动画（轻鸿同款正弦摆动） ---------------- */
    startSpin() {
        this.stopSpin();
        var that = this;
        var t0 = Date.now();
        this.swayLeft = 10;
        this._spinTimer = setInterval(function () {
            if (!that._alive() || !that.showLoading) { that.stopSpin(); return; }
            var t = (Date.now() - t0) % 1200;
            var off = -8 * Math.cos(2 * Math.PI * t / 1200);
            that.swayLeft = 10 + Math.round(off);
        }, 40);
    },

    stopSpin() {
        if (this._spinTimer) { clearInterval(this._spinTimer); this._spinTimer = null; }
    },

    /* ---------------- 搜索入口与输入交互 ---------------- */
    openKeyboard() {
        this.stopSpin();
        var isEn = (this.wantType !== 'chinese');
        var cfg = {
            targetPage: '/pages/search_word/search_word',
            backPage: '/pages/search_word/search_word',
            targetKey: 'kw',
            prompt: isEn ? '输入英文单词' : '输入中文或拼音',
            maxLen: isEn ? 40 : 30,
            forbidden: '',
            allowNewline: false,
            keyType: isEn ? 1 : 0,
            allowTypes: isEn ? '1,3' : '0,3',
            wantType: isEn ? 'english' : 'chinese',
            from: isEn ? 'en' : 'cn'
            /* 不传 openIdx：键盘不播主页级过渡遮罩 */
        };
        KeepLight(false);
        /* common/router.replace 不压 pages_array，并同步非空参数到 $app 兜底 */
        router.replace({
            uri: this._isRect ? '/pages/keyboard_rect/keyboard' : '/pages/keyboard_circle/keyboard',
            params: cfg
        });
    },

    onSearchBtn() {
        var q = trimText(this.query || LAST_QUERY);
        if (q) {
            this.query = q;
            this.runSearch();
        } else {
            this.openKeyboard();
        }
    },

    retrySearch() {
        var q = trimText(this.query || LAST_QUERY);
        if (!q) { this.openKeyboard(); return; }
        this.query = q;
        this.runSearch();
    },

    runSearch() {
        var q = trimText(this.query || this.searchWord);
        if (!q) { this.applyUiState('idle'); return; }
        LAST_QUERY = q;
        this.query = q;
        this.searchWord = (this.wantType === 'english') ? q.toLowerCase() : q;
        this.items = [];
        LAST_ITEMS = [];
        this.applyUiState('loading');
        this.startSpin();
        KeepLight(true);

        var that = this;
        this.clearSearchTimers();
        this._searchTimer = setTimeout(function () {
            if (that._alive() && that.showLoading) {
                that.finishResultItems(null);
            }
        }, 13000);

        try {
            setTimeout(function () {
                if (that._alive() && that.showLoading) { that.searchWordProcess(); }
            }, 10);
        } catch (e) {
            this.finishResultItems(null);
        }
    },

    finishResultItems(arr) {
        this.clearSearchTimers();
        this.stopSpin();
        KeepLight(false);
        if (arr && arr.length > 0) {
            this.items = arr;
            LAST_ITEMS = arr.slice(0);
            this.applyUiState('results');
        } else {
            this.items = [];
            LAST_ITEMS = [];
            this.applyUiState('empty');
        }
    },

    searchWordProcess() {
        if (this.wantType === 'chinese') {
            this.resetChineseSearchState();
            chineseResult.words = this.searchWord;
            chineseResult.type = this.searchType;
            var that = this;
            this.prepareChineseResultDir(function () {
                if (that._alive()) { that.searchChineseFromIndex(); }
            });
        } else {
            this.searchEnglishV5();
        }
    },

    /* ---------------- 英 -> 中：V5 索引树 ---------------- */
    searchEnglishV5() {
        var that = this;
        var settled = false;
        var finish = function (value) {
            if (settled) { return; }
            settled = true;
            if (that._v5Timer) { clearTimeout(that._v5Timer); that._v5Timer = null; }
            if (!that._alive()) { return; }
            if (!value) {
                that.searchEnglishResultNullFunc();
                return;
            }
            var obj = dictv5.parseEntry(value);
            if (!obj) { that.searchEnglishResultNullFunc(); return; }
            that.searchEnglishCompleted(obj);
        };
        this._v5Timer = setTimeout(function () { finish(null); }, 12000);
        try {
            var tryExt = function () {
                if (!useExtDict) { finish(null); return; }
                dictv5.lookup(DICT_EN_B_URI, that.searchWord, function (m2, k2, v2) {
                    if (m2 && v2) { finish(v2); } else { finish(null); }
                });
            };
            dictv5.lookup(DICT_EN_URI, this.searchWord, function (matched, key, value) {
                if (matched && value) { finish(value); } else { tryExt(); }
            });
        } catch (e) {
            finish(null);
        }
    },

    searchEnglishCompleted(obj) {
        LAST_FULL_OBJ = obj;
        this.dict = obj;
        var pv = cleanPreview(obj.mean, obj.part || '');
        if (!pv && obj.phonetic) { pv = obj.phonetic; }
        this.finishResultItems([{ words: obj.words, sub: pv }]);
        this.recordIntoHistory(obj, function () {});
    },

    searchEnglishResultNullFunc() {
        this.finishResultItems(null);
    },

    /* ---------------- 中 -> 英：V5 中文反查树 ---------------- */
    prepareChineseResultDir(callback) {
        var analyzeUri = 'internal://app/history/' + this.searchType + '/' + safeName(this.searchWord);
        var done = false;
        var once = function () {
            if (done) { return; }
            done = true;
            callback();
        };
        try {
            file.mkdir({
                uri: analyzeUri, recursive: true,
                success: once, fail: once
            });
        } catch (e) {
            once();
        }
        setTimeout(once, 1200);
    },

    searchChineseFromIndex() {
        var that = this;
        var q = String(this.searchWord || '');
        if (!q) { this.searchChineseResultNullFunc(); return; }
        try {
            dictv5.lookupCn(DICT_CN_URI, q, function (matched, key, value) {
                if (!that._alive()) { return; }
                if (!matched || !value) {
                    that.searchChineseResultNullFunc();
                    return;
                }
                var words = String(value).split('|');
                var seen = {};
                var cands = [];
                for (var i = 0; i < words.length && cands.length < chineseCount; i++) {
                    var w = words[i];
                    if (!w || seen[w]) { continue; }
                    seen[w] = 1;
                    cands.push(w);
                }
                var n = cands.length;
                if (n === 0) { that.searchChineseResultNullFunc(); return; }
                var previews = [];
                var pending = n;
                var doneOnce = false;
                var onPreview = function (idx, pv) {
                    if (doneOnce) { return; }
                    previews[idx] = pv || '';
                    pending--;
                    if (pending === 0) {
                        doneOnce = true;
                        var items = [];
                        for (var k = 0; k < cands.length; k++) {
                            items.push({ words: cands[k], showMean: previews[k] || '' });
                            that.searchChineseAddResult({
                                words: cands[k], part: '', mean: previews[k],
                                ex: '', tran: ''
                            });
                        }
                        chineseResult.items = items;
                        that.searchChineseCompleted();
                    }
                };
                for (var j = 0; j < n; j++) {
                    (function (idx) {
                        lookupPreview(cands[idx], function (pv) { onPreview(idx, pv); });
                    })(j);
                }
                /* 预览总兜底：3.5s 后即便个别预览没回来也先出候选 */
                setTimeout(function () {
                    if (doneOnce || !that._alive()) { return; }
                    doneOnce = true;
                    var items2 = [];
                    for (var k2 = 0; k2 < cands.length; k2++) {
                        items2.push({ words: cands[k2], showMean: previews[k2] || '' });
                    }
                    chineseResult.items = items2;
                    if (chineseResult.data.length === 0) {
                        for (var k3 = 0; k3 < cands.length; k3++) { chineseResult.data.push(cands[k3]); }
                    }
                    that.searchChineseCompleted();
                }, 3500);
            });
        } catch (e) {
            this.searchChineseResultNullFunc();
        }
    },

    searchChineseCompleted() {
        if (this._cnDoneFlag) { return; }
        this._cnDoneFlag = true;
        var arr = [];
        var items = chineseResult.items || [];
        for (var i = 0; i < items.length; i++) {
            arr.push({ words: items[i].words, sub: items[i].showMean || '' });
        }
        if (arr.length === 0) { this.searchChineseResultNullFunc(); return; }
        var preview = arr[0].words;
        for (var j = 1; j < arr.length && j < 6; j++) {
            preview = preview + ', ' + arr[j].words;
        }
        chineseResult.preview = preview;
        this.finishResultItems(arr);
        this.recordIntoChineseHistory(function () {});
    },

    searchChineseAddResult(obj) {
        var that = this;
        var analyzeUri = 'internal://app/history/' + this.searchType + '/' + safeName(this.searchWord);
        chinesePendingWriteCount++;
        var settled = false;
        var onceDone = function () {
            if (settled) { return; }
            settled = true;
            that.finishChineseResultWrite();
        };
        try {
            file.writeText({
                uri: analyzeUri + '/' + safeName(obj.words),
                text: JSON.stringify(obj),
                success: function () { onceDone(); },
                fail: function () { onceDone(); }
            });
        } catch (e) { onceDone(); }
        setTimeout(onceDone, 2000);
        chineseCurrentCount++;
        chineseResult.data.push(obj.words);
    },

    finishChineseResultWrite() {
        chinesePendingWriteCount--;
        if (chinesePendingWriteCount < 0) { chinesePendingWriteCount = 0; }
        if (chineseWaitingForWrites && chinesePendingWriteCount === 0) {
            chineseWaitingForWrites = false;
        }
    },

    searchChineseResultNullFunc() {
        this._cnDoneFlag = true;
        this.finishResultItems(null);
    },

    resetChineseSearchState() {
        chineseCurrentCount = 0;
        chinesePendingWriteCount = 0;
        chineseWaitingForWrites = false;
        chineseResult = { words: '', preview: '', type: '', data: [] };
        this._cnDoneFlag = false;
    },

    /* ---------------- 点击候选词 -> show_word 详情页 ---------------- */
    onPick(idx) {
        if (!this.showList) { return; }
        var now = Date.now();
        if (this._pickLock && now - this._pickLock < 350) { return; }
        this._pickLock = now;
        var item = this.items[idx];
        if (!item || !item.words) { return; }
        var that = this;
        var word = String(item.words);

        if (LAST_FULL_OBJ && LAST_FULL_OBJ.words === word) {
            this.openDetail(LAST_FULL_OBJ);
            return;
        }
        lookupFullEntry(word, function (obj) {
            if (!that._alive()) { return; }
            if (obj) {
                LAST_FULL_OBJ = obj;
                that.openDetail(obj);
            } else {
                /* 词库没查到完整词条时也兜底打开简易词条页，不让用户点了没反应 */
                that.openDetail({
                    words: word, part: '', phonetic: '', frequency: '',
                    mean: item.sub || '', ex: '', tran: '', extra: '', type: 'a', related: []
                });
            }
        });
    },

    openDetail(obj) {
        this.stopSpin();
        crown.off(this, 'candList');
        common.writeMultiParams({
            result: obj,
            searchType: this.searchType || 'a',
            moveY: -1
        }, function () {
            /* router.push 记录当前候选页进栈：详情页右滑 router.back 正好回本候选页 */
            router.push({ uri: 'pages/show_word/show_word' });
        });
    },

    /* ---------------- 返回主页 ---------------- */
    goHome() {
        KeepLight(false);
        this.stopSpin();
        var last = '';
        try { last = router.getLastUri() || ''; } catch (e) {}
        if (last.indexOf('home') !== -1) {
            router.back();
        } else {
            router.replace({ uri: 'pages/home/home' });
        }
    },

    onSwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            this.goHome();
        }
    },

    /* ---------------- 历史记录（保持原有落盘格式不变） ---------------- */
    recordIntoHistory(obj, callback) {
        var history_path = 'internal://app/history';
        var write_uri = history_path + '/' + this.searchType + '/' + obj.words;
        var history = [];
        var write_data = [obj.words, this.searchType];
        var write_history = function () {
            file.writeText({ uri: write_uri, text: JSON.stringify(obj) });
        };
        var write_history_list = function () {
            file.writeText({ uri: history_path + '/list.json', text: JSON.stringify(history) });
        };
        var that = this;
        file.readText({
            uri: history_path + '/list.json',
            success: function (data) {
                try { history = JSON.parse(textOf(data)); } catch (e) { history = []; }
                if (!(history instanceof Array)) { history = []; }
                for (var i = 0; i < history.length; i++) {
                    if (history[i][0] === obj.words && history[i][1] === that.searchType) {
                        history.splice(i, 1);
                        break;
                    }
                }
                history.unshift(write_data);
                if (history.length > historyCount) {
                    var last = history[history.length - 1];
                    var lastPath = history_path + '/' + String(last[1]).charAt(0) + '/' + last[0];
                    if (String(last[1]).length > 1) { that.deleteDir(lastPath); }
                    else { that.deleteFile(lastPath); }
                    history.splice(history.length - 1, 1);
                }
                write_history();
                write_history_list();
            },
            fail: function (_d, code) {
                if (code === 301) {
                    history.unshift(write_data);
                    write_history();
                    write_history_list();
                }
            }
        });
        callback();
    },

    recordIntoChineseHistory(callback) {
        var history_path = 'internal://app/history';
        var write_path = history_path + '/' + this.searchType + '/' + safeName(this.searchWord) + '/list.json';
        var history = [];
        var searchType = this.searchType + 'C';
        var write_data = [chineseResult.words, searchType];
        var write_history = function () {
            file.writeText({ uri: write_path, text: JSON.stringify(chineseResult) });
        };
        var write_history_list = function () {
            file.writeText({ uri: history_path + '/list.json', text: JSON.stringify(history) });
        };
        file.readText({
            uri: history_path + '/list.json',
            success: function (data) {
                try { history = JSON.parse(textOf(data)); } catch (e) { history = []; }
                if (!(history instanceof Array)) { history = []; }
                for (var i = 0; i < history.length; i++) {
                    if (history[i][0] === chineseResult.words && history[i][1] === searchType) {
                        history.splice(i, 1);
                        break;
                    }
                }
                history.unshift(write_data);
                if (history.length > historyCount) {
                    history.splice(history.length - 1, 1);
                }
                write_history();
                write_history_list();
            },
            fail: function (_d, code) {
                if (code === 301) {
                    history.unshift(write_data);
                    write_history();
                    write_history_list();
                }
            }
        });
        callback();
    },

    deleteFile(uri) { file.delete({ uri: uri }); },
    deleteDir(uri) { file.rmdir({ uri: uri, recursive: true }); }
}

/* 按英文词查完整词条：A 库 -> B 库，4s 超时兜底 */
function lookupFullEntry(word, cb) {
    var settled = false;
    var done = function (obj) {
        if (settled) { return; }
        settled = true;
        cb(obj);
    };
    try {
        dictv5.lookup(DICT_EN_URI, word, function (m, k, v) {
            if (m && v) {
                done(dictv5.parseEntry(v));
                return;
            }
            dictv5.lookup(DICT_EN_B_URI, word, function (m2, k2, v2) {
                done((m2 && v2) ? dictv5.parseEntry(v2) : null);
            });
        });
    } catch (e) { done(null); }
    setTimeout(function () { done(null); }, 4000);
}
