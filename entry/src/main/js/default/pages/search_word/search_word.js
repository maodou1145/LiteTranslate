/*
 * search_word —— 一体候选搜索页（2026-12-26 参照轻鸿浏览器 search 界面重做）
 *
 * 交互链路（按毛豆确认）：
 *   主页点「英文查词 / 中文反查」 -> router.push 直达本候选页（带 entry:'home'、wantType、openIdx）
 *   -> 本页初始显示空候选框提示，不自动弹键盘；
 *   -> 点上方胶囊搜索框（或空框点搜索钮）-> router.replace 跳螃蟹键盘（不压 pages_array）；
 *   -> 键盘 done 回填 kw + wantType -> 本页重建只把内容填进输入框，**不自动查词**，
 *      等用户点右侧搜索钮（sw-search-btn）才执行 runSearch；
 *      下方候选框弹出候选词列表（英文候选/中文反查候选，带释义预览）；
 *   -> 点候选词 -> writeMultiParams(result) + router.push 跳 show_word 详情页，
 *      详情页右滑返回（router.back 弹栈回 search_word）后恢复上次候选列表不重查；
 *   -> 本页左上角返回 / 右滑返回 -> 若栈顶上一页是 home 则 router.back（触发主页缩回动画），否则直接回 home。
 *
 * ⚠️ 全文件禁止正则字面量（jerry-snapshot 不支持 Regexp）
 */
import file from '@system.file';
import storage from '@system.storage';
import router from '../../common/router.js';
import common from '../../common/common.js';
import { KeepLight } from '../../common/Light.js';
import dictv5 from '../../common/dictv5.js';
import crown from '../../common/crown.js';
import openanim from '../../common/openanim.js';
import devui from '../../common/devui.js';

var DICT_EN_URI = 'internal://app/rawfile/dictv5/en';
var DICT_EN_B_URI = 'internal://app/rawfile/dictv5/en_b';
var DICT_CN_URI = 'internal://app/rawfile/dictv5/cn';
var DICT_LEMMA_URI = 'internal://app/rawfile/lemma';
var DICT_FORMS_URI = 'internal://app/rawfile/word_forms';

var useExtDict = true;
storage.get({
    key: 'ExtDict',
    default: '1',
    success: function (data) { useExtDict = (data !== '0'); }
});

var historyCount = 30;
var chineseCount = 4;
var CN_PAGE_SIZE = 6;
var chineseCurrentCount = 0;
var chinesePendingWriteCount = 0;
var chineseWaitingForWrites = false;
var chineseResult = { words: '', preview: '', type: '', data: [] };

storage.get({
    key: 'historyCount',
    default: '30',
    success: function (data) { historyCount = Number(data); }
});

/* ★ 2026-12-27：settings 改完「中文搜索上限」返回后页面可能复用已加载的 JS 包，
 *   模块级 storage.get 只在首次加载时跑一次 ⇒ 上限一直停在旧值。
 *   每次 onInit 重新读一次存储，确保修改立即生效（范围 2~16，默认 4，与 settings 一致）。*/
function loadChineseCount() {
    storage.get({
        key: 'chineseCount',
        default: '4',
        success: function (data) {
            var v = Number(data);
            if (!(v > 0)) { v = 4; }
            if (v < 2) { v = 2; }
            if (v > 16) { v = 16; }
            chineseCount = v;
        }
    });
}

var cnPreviewCache = {};

/* 跨页面实例缓存：候选页 <-> 键盘 / 详情页往返时保留上次查询与候选结果。
 * ⚠️ lite 每个页面的 common 模块是内联副本，页面销毁重建后模块级变量可能重置，
 *   所以同时用 app.js 的全局内存槽 $app.saveData/getData 存一份 swState。*/
var LAST_DIR = 'english';
var LAST_QUERY = '';
var LAST_ITEMS = [];
var LAST_STATE = 'idle';
var LAST_FULL_OBJ = null;
var PAGE_GEN = 0;
var SAVE_KEY = 'swState';
var LAST_PENDING_KW = '';

function readSavedState() {
    var st = null;
    try {
        $app.getData(function (d) {
            if (d && d[SAVE_KEY] && typeof d[SAVE_KEY] === 'object') { st = d[SAVE_KEY]; }
        });
    } catch (e) {}
    return st;
}

function writeSavedState(st) {
    try {
        var cur = {};
        $app.getData(function (d) { cur = d || {}; });
        cur[SAVE_KEY] = st;
        $app.saveData(cur);
    } catch (e) {}
}

function saveSearchState(ctx) {
    if (!ctx) { return; }
    var items = [];
    var src = ctx.items || [];
    for (var i = 0; i < src.length; i++) {
        items.push({ words: src[i].words, sub: src[i].sub });
    }
    var cnAll = [];
    var allSrc = ctx.cnAllItems || [];
    for (var j = 0; j < allSrc.length; j++) {
        cnAll.push({ words: allSrc[j].words, sub: allSrc[j].sub });
    }
    writeSavedState({
        dir: LAST_DIR,
        query: String(ctx.query || ''),
        items: items,
        cnAll: cnAll,
        cnPage: Number(ctx.cnPage) || 0,
        state: LAST_STATE,
        full: LAST_FULL_OBJ || null
    });
}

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
        moveY: -1,

        /* devdemo 风格界面参数（devui.attach 写入） */
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 },
        inputW: 232,
        stateH: 200,
        cardW: 392,
        listH: 317,
        topGapPct: 8,
        hdrWPct: 84,
        barWPct: 86,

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

        /* 中文候选分页：每页最多 6 条，上限控制总条数（2~16） */
        cnAllItems: [],
        cnPage: 0,
        cnPageSize: 6,
        cnTotalPages: 1,
        cnPageText: '1/1',
        cnShowPager: false,
        cnHasPrev: false,
        cnHasNext: false,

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
        loadChineseCount();
        this._isRect = true;

        storage.get({
            key: 'ExtDict',
            default: '1',
            success: function (data) { useExtDict = (data !== '0'); }
        });

        var that = this;
        var saved = readSavedState();
        common.getParams(this, function () {
            var pEntry = String(that.entry || '');
            var pKw = trimText(String(that.kw || ''));
            if (!pKw && that.searchWord) { pKw = trimText(String(that.searchWord)); }
            /* params 丢注入兜底：键盘 done() 把回填文本写进 swState.pendingKw。
             * 这里**无论参数是否注入都先消费掉**，否则详情页返回会被误判成键盘回填、候选被清空。*/
            var pendingKw = (saved && saved.pendingKw) ? trimText(String(saved.pendingKw)) : '';
            if (pendingKw) {
                saved.pendingKw = '';
                writeSavedState(saved);
            }
            if (!pKw && pEntry !== 'home' && pendingKw) { pKw = pendingKw; }

            var wt = String(that.wantType || '');
            if (wt !== 'english' && wt !== 'chinese') {
                if (saved && (saved.dir === 'english' || saved.dir === 'chinese')) { wt = saved.dir; }
                else {
                    /* 再兜底：键盘上次配置的方向（页面重建时模块级 LAST_DIR 可能复位为 english） */
                    var kdir = '';
                    try {
                        $app.getData(function (d) {
                            if (d && d.kbCfg && (d.kbCfg.wantType === 'chinese' || d.kbCfg.wantType === 'english')) { kdir = d.kbCfg.wantType; }
                        });
                    } catch (e) {}
                    wt = (kdir === 'chinese' || kdir === 'english') ? kdir : LAST_DIR;
                }
            }
            LAST_DIR = wt;
            that.wantType = wt;
            that.searchType = 'a';
            that.headerTitle = (wt === 'chinese') ? '中文反查' : '英文查词';
            that.placeholder = (wt === 'chinese') ? '输入中文或拼音' : '输入英文单词';

            if (pEntry === 'home') {
                /* 主页首次进来：干净的空候选框 */
                LAST_QUERY = '';
                LAST_ITEMS = [];
                LAST_STATE = 'idle';
                LAST_FULL_OBJ = null;
                that.query = '';
                that.searchWord = '';
                that.items = [];
                that.applyUiState('idle');
            } else if (pKw) {
                /* 键盘输词回填：只填进输入框，不自动查词，等用户点搜索钮 */
                LAST_QUERY = pKw;
                LAST_ITEMS = [];
                LAST_STATE = 'idle';
                LAST_FULL_OBJ = null;
                that.query = pKw;
                that.searchWord = pKw;
                that.items = [];
                that.applyUiState('idle');
            } else {
                /* 从键盘取消 / 详情页返回：恢复上次输入与候选，不重新查 */
                var rq = '';
                var rit = [];
                var rall = [];
                var rpage = 0;
                var rst = 'idle';
                var rfull = null;
                if (saved) {
                    rq = String(saved.query || '');
                    rst = String(saved.state || 'idle');
                    if (saved.items && saved.items.length) { rit = saved.items.slice(0); }
                    if (saved.cnAll && saved.cnAll.length) { rall = saved.cnAll.slice(0); }
                    rpage = Number(saved.cnPage) || 0;
                    rfull = saved.full || null;
                } else {
                    rq = LAST_QUERY;
                    rit = LAST_ITEMS.slice(0);
                    rst = LAST_STATE;
                    rfull = LAST_FULL_OBJ;
                }
                LAST_QUERY = rq;
                LAST_ITEMS = rit;
                LAST_FULL_OBJ = rfull;
                that.query = rq;
                that.searchWord = rq;
                that.items = rit;
                that.cnAllItems = rall;
                that.cnPage = rpage;
                if (rst === 'results' && rit.length > 0) {
                    if (rall.length > 0) { that.applyChinesePage(); }
                    else { that.applyUiState('results'); }
                } else if (rst === 'empty' && rq) {
                    that.applyUiState('empty');
                } else {
                    that.applyUiState('idle');
                }
            }
        });

        var self = this;
        /* 背景图与列表高度都用 uiSizes 显式 px（devui 已按 screenShape 修正圆屏 466x466）；
         * 列表宽度保持 100%，高度按「屏高 - 顶部各段」自适应，方屏约 317 / 圆屏约 272，不裁底 */
        devui.attach(this, function (sz) {
            var rect = (self._devShape !== 'circle');
            self._isRect = rect;
            self.topGapPct = rect ? 8 : 15;
            self.hdrWPct = rect ? 84 : 66;
            self.barWPct = rect ? 86 : 80;
            self.cardW = rect ? 408 : 392;
            self.inputW = rect ? 232 : 254;
            var H = Number(sz.screenHeight) || (rect ? 480 : 466);
            var top = H * (self.topGapPct + 1.5 + 2) / 100 + 52 + 56;
            self.listH = Math.max(180, Math.round(H - top));
        });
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
        devui.destroy(this);
    },

    openMaskNoop() {},

    _alive() {
        return !this._destroyed && this._gen === PAGE_GEN;
    },

    clearSearchTimers() {
        if (this._searchTimer) { clearTimeout(this._searchTimer); this._searchTimer = null; }
        if (this._v5Timer) { clearTimeout(this._v5Timer); this._v5Timer = null; }
        if (this._formsTimer) { clearTimeout(this._formsTimer); this._formsTimer = null; }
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
        saveSearchState(this);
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
        /* 同步方向到全局槽（kbCfg + swState.dir）：键盘页重建 / 详情页返回时方向不丢 */
        try {
            var st = {};
            $app.getData(function (d) { st = d || {}; });
            st.kbCfg = cfg;
            var cur = (st.swState && typeof st.swState === 'object') ? st.swState : {};
            cur.dir = cfg.wantType;
            cur.query = String(this.query || '');
            cur.items = cur.items || [];
            cur.state = cur.state || 'idle';
            st.swState = cur;
            $app.saveData(st);
        } catch (e) {}
        /* common/router.replace 不压 pages_array，并同步非空参数到 $app 兜底 */
        router.replace({
            uri: this._isRect ? '/pages/keyboard_rect/keyboard' : '/pages/keyboard_circle/keyboard',
            params: cfg
        });
    },

    onSearchBtn() {
        var q = trimText(this.query);
        if (q) {
            this.query = q;
            this.runSearch();
        } else {
            this.openKeyboard();
        }
    },

    retrySearch() {
        var q = trimText(this.query);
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
        LAST_FULL_OBJ = null;
        this.cnAllItems = [];
        this.cnPage = 0;
        this.cnShowPager = false;
        this.cnTotalPages = 1;
        this.cnPageText = '1/1';
        this.cnHasPrev = false;
        this.cnHasNext = false;
        /* 新搜索作废旧搜索的词形联想回调（见 searchEnglishCompleted 的 gen 守卫） */
        this._formsGen = (this._formsGen || 0) + 1;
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

    /* 中文候选分页：每页最多 6 条，超过上限才出「上一页 / 下一页」（划到列表底可见） */
    applyChinesePage() {
        var all = this.cnAllItems || [];
        var total = Math.ceil(all.length / CN_PAGE_SIZE);
        if (total < 1) { total = 1; }
        this.cnTotalPages = total;
        if (this.cnPage < 0) { this.cnPage = 0; }
        if (this.cnPage >= total) { this.cnPage = total - 1; }
        var start = this.cnPage * CN_PAGE_SIZE;
        var page = [];
        for (var i = start; i < all.length && page.length < CN_PAGE_SIZE; i++) {
            page.push(all[i]);
        }
        this.cnShowPager = total > 1;
        this.cnHasPrev = this.cnPage > 0;
        this.cnHasNext = this.cnPage < total - 1;
        this.cnPageText = (this.cnPage + 1) + '/' + total;
        this.finishResultItems(page);
    },
    cnPrevPage() {
        if (!this.cnHasPrev) { return; }
        this.cnPage--;
        this.applyChinesePage();
        this.scrollCandTop();
    },
    cnNextPage() {
        if (!this.cnHasNext) { return; }
        this.cnPage++;
        this.applyChinesePage();
        this.scrollCandTop();
    },
    scrollCandTop() {
        try {
            if (this.$refs && this.$refs.candList && this.$refs.candList.scrollTo) {
                this.$refs.candList.scrollTo({ index: 0 });
            }
        } catch (e) {}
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
            /* en 精确 -> en_b 精确(开关允许时) -> lemma 变形还原到原形再查完整词条 */
            dictv5.lookupEnRaw(DICT_EN_URI, DICT_EN_B_URI, DICT_LEMMA_URI,
                this.searchWord, useExtDict, function (val) {
                    finish(val || null);
                });
        } catch (e) {
            finish(null);
        }
    },

    searchEnglishCompleted(obj) {
        LAST_FULL_OBJ = obj;
        this.dict = obj;
        writeSavedState({
            dir: LAST_DIR, query: String(this.query || ''),
            items: [], state: 'results', full: obj
        });
        var pv = cleanPreview(obj.mean, obj.part || '');
        if (!pv && obj.phonetic) { pv = obj.phonetic; }
        var baseItem = { words: obj.words, sub: pv };
        /* 先出原词，别让 loading 干等联想桶 */
        this.finishResultItems([baseItem]);
        this.recordIntoHistory(obj, function () {});

        /* 联想：词形变化（复数/三单/过去式/过去分词/现在分词/比较级/最高级）
         * 1.5s 超时兜底；超时/失败/空数组时只保留原词这一项，用 settled 保证只完成一次。
         * gen：每次 runSearch 自增，旧搜索迟到的联想回调直接丢弃，不覆盖新结果、
         *      也不误清新搜索的兜底定时器 */
        var that = this;
        var gen = this._formsGen || 0;
        var settled = false;
        var done = function (forms) {
            if (settled) { return; }
            settled = true;
            if (that._formsGen !== gen) { return; }
            if (that._formsTimer) { clearTimeout(that._formsTimer); that._formsTimer = null; }
            if (!that._alive()) { return; }
            var arr = [baseItem];
            if (forms && forms.length > 0) {
                for (var i = 0; i < forms.length && arr.length < 9; i++) {
                    var f = forms[i];
                    if (!f || !f.w) { continue; }
                    arr.push({ words: f.w, sub: f.label || '' });
                }
            }
            that.finishResultItems(arr);
        };
        this._formsTimer = setTimeout(function () { done(null); }, 1500);
        try {
            dictv5.lookupForms(DICT_FORMS_URI, obj.words, function (forms) {
                done(forms || []);
            });
        } catch (e) {
            done(null);
        }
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
        this.cnAllItems = arr.slice(0);
        this.cnPage = 0;
        this.applyChinesePage();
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
        saveSearchState(this);
        common.writeMultiParams({
            result: obj,
            searchType: this.searchType || 'a',
            wantType: this.wantType || 'english',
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

/* 按英文词查完整词条：A 库 -> B 库 -> lemma 变形还原，6s 超时兜底 */
function lookupFullEntry(word, cb) {
    var settled = false;
    var done = function (obj) {
        if (settled) { return; }
        settled = true;
        cb(obj);
    };
    try {
        dictv5.lookupEnObj(DICT_EN_URI, DICT_EN_B_URI, DICT_LEMMA_URI, word, useExtDict, function (obj) {
            done(obj || null);
        });
    } catch (e) { done(null); }
    setTimeout(function () { done(null); }, 6000);
}
