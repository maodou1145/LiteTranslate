import router from '../../common/router.js'
import file from '@system.file';
import storage from '@system.storage';
import textlayout from '../../common/textlayout.js';
import common from '../../common/common.js';
import dictv5 from '../../common/dictv5.js';
import Device from '@system.device';
import crown from '../../common/crown.js';
import wbstore from '../../common/wbstore.js';

var DICT_EN_URI = 'internal://app/rawfile/dictv5/en';
var DICT_EN_B_URI = 'internal://app/rawfile/dictv5/en_b';

/* 「重新查询」要回到螃蟹键盘：方屏用 rect，圆屏用 circle（与 home.js 同一套判断）*/
var IS_RECT = false;
Device.getInfo({
    success: function (d) {
        IS_RECT = (d.screenShape === 'rect') || (Number(d.screenHeight) > Number(d.screenWidth));
    },
    fail: function () {}
});
function kbPage() {
    return IS_RECT ? 'pages/keyboard_rect/keyboard' : 'pages/keyboard_circle/keyboard';
}
let wordBookUri = 'internal://app/wordbook'
let WB_FOLDERS = [];
let SAVED_IN = [];
let dictChineseIndex = 0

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

/* 与 search_word.js 里的 safeName 保持一致（写/读中文候选缓存文件用）*/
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

let toastTimeout = null;

export default {
    data: {
        isShow: {
            Loading: true,
            Main: false,
            Empty: false,
            Multi: false
        },
        dict: {
            words: "加载中...",
            part: "",
            phonetic: "",
            frequency: "",
            mean: "加载中...",
            ex: "加载中...",
            tran: "加载中...",
            extra: ""
        },
        inner: {
            longTextHeight: 400,
            overFlowHeight: 200,
            chineseCount: 4,
            chineseTotalCount: 0,
            isMulti: false,
            isSaved: false,
            multiContent: [],
            multiAll: [],
            multiPage: 0,
            multiPageSize: 6,
            multiTotalPages: 1,
            multiPageText: '1/1',
            multiShowPager: false,
            multiHasPrev: false,
            multiHasNext: false,
            sections: [],
            index: 0,
            isLoading: false
        },
        toast: {
            show: false,
            width: 0,
            left: 0,
            text: ""
        },
        result: null,
        searchType: "",
        wantType: "",
        chineseWord: "",
        moveY: -1,
        folderName: '',

        /* 收藏夹选择弹窗（NexusBox alert 风格） */
        folderChoices: [],
        folderPopIf: false,
        folderPopShow: false,
        folderPopH: 300,
        folderPopListH: 176,
        folderPopLeft: 14,
        folderPopTop: 90,

        /* NexusBox 确定框 */
        confirmIf: false,
        confirmShow: false,
        confirmMsg: '',
        confirmOkLabel: '确定',
        confirmCancelLabel: '取消',
        confirmLeft: 34,
        confirmTop: 160,
        RounderBackground: true,
        RounderBackgroundValue: {
            background: "transparent",
            radius: 0
        },
        colorList: [{name:"纸色",value:"#ffe2cbad",checked:true,textColor:"#000000"},{name:"黑色",value:"#000000",checked:false,textColor:"#F1F3F5"},{name:"白色",value:"#F1F3F5",checked:false,textColor:"#000000"}],
        themeIndex: 0,
        width: 408,
        height: 480
    },
    onInit() {
        console.log('[LT] 结果页:初始化');
        var that = this;
        Device.getInfo({
            success: function (d) {
                var rect = (d.screenShape === 'rect') || (Number(d.screenHeight) > Number(d.screenWidth));
                var w = Number(d.windowWidth) || Number(d.screenWidth) || (rect ? 408 : 466);
                var h = Number(d.windowHeight) || Number(d.screenHeight) || (rect ? 480 : 466);
                if (rect && (w > 450 || w < 360)) { w = 408; }
                that.width = w;
                that.height = h;
                that.confirmLeft = Math.round((w - 340) / 2);
                that.confirmTop = Math.round((h - 150) / 2) - 10;
                that.folderPopLeft = Math.round((w - 380) / 2);
            },
            fail: function () {}
        });
        this.getBackgroundSettings();
        this.getThemeType();
        common.getParams(this, () => {
            /* 键盘「新建收藏夹命名」返回时 params 会被整体替换：靠 $app 全局槽 wbWordPending
             * 兜底还原词条，并在名称非空时把该词加入新建的收藏夹 */
            var savedData = {};
            try { $app.getData(function (d) { savedData = d || {}; }); } catch (e) {}
            var pend = savedData.wbWordPending || null;
            if (this.result == null && pend && pend.result) {
                this.result = pend.result;
                if (!this.searchType) { this.searchType = pend.type || 'a'; }
                if (!this.wantType) { this.wantType = pend.wantType || ''; }
                if (!this.chineseWord) { this.chineseWord = pend.chineseWord || ''; }
                if (this.moveY === -1 && pend.moveY !== undefined) { this.moveY = pend.moveY; }
            }
            var newName = trimText(this.folderName || '');
            this.folderName = '';
            if (pend) {
                try {
                    delete savedData.wbWordPending;
                    $app.saveData(savedData);
                } catch (e) {}
                if (newName && pend.result) {
                    this.createFolderForPendingWord(newName, pend);
                }
            }
            console.log('[LT] 结果页:参数 结果=' + (this.result ? (this.result.preview != undefined ? ('候选 数量=' + (this.result.data ? this.result.data.length : 0)) : ('词=' + this.result.words)) : 'null') +
                ' searchType=' + this.searchType + ' chineseWord=' + this.chineseWord);
            if (this.result == null) { console.log('[LT] 结果页:结果为空'); return; }
            if (this.result.preview != undefined) {
                this.getMultiData();
                this.getWordBookData(false);
                this.inner.isMulti = true;
                this.cleanKeyboard();
            } else if (this.result.preview == undefined) {
                this.cleanKeyboard();
            }
        });
    },
    onShow() {
        console.log('[LT] 结果页:显示');
        if (this.result == null) {
            this.showEmptyUI();
        } else if (this.result.preview != undefined) {
            console.log('[LT] 结果页:显示候选列表');
            this.showMultiUI();
        } else if (this.result.preview == undefined) {
            console.log('[LT] 结果页:取词典数据 词=' + this.result.words);
            this.getDictData();
            this.getWordBookData();
            this.showMainUI();
        }
    },
    getThemeType() {
        storage.get({
            key: "themeIndex",
            default: "0",
            success: (data) => {
                this.themeIndex = Number(data);
            }
        });
    },
    cleanKeyboard() {
        storage.get({
            key: "CleanKeyboardAfterSearch",
            default: '0',
            success: (data) => {
                if (data == "1") storage.delete({
                    key: this.inner.isMulti ? 'chinese' : 'english',
                    value: ""
                });
            }
        });
    },
    getBackgroundSettings() {
        storage.get({
            key: 'RounderBackground',
            default: '0',
            success: (data) => {
                if (data == '1') {
                    this.RounderBackgroundValue.background = "rgb(36,36,36)";
                    this.RounderBackgroundValue.radius = 75;
                }
            }
        });
    },
    onHide() {
        this.rotation("main", false, false);
        this.rotation("multi", false, false);
    },
    onDestroy() {
        clearTimeout(toastTimeout);
        this.toast.show = false;
        wordBook = null;
    },
    getDictData() {
        if (this.searchType == "a") {
            this.dict.words = this.result.words
            this.dict.part = this.result.part
            this.dict.phonetic = this.result.phonetic || ""
            this.dict.frequency = this.result.frequency || ""
            this.dict.mean = this.result.mean
            this.dict.ex = this.result.ex
            this.dict.tran = this.result.tran
            this.dict.extra = this.result.extra || ""
            this.inner.sections = this.buildDictASections();
            this.inner.longTextHeight = 0;
        } else if (this.searchType == "b") {
            this.dict.words = this.result.words
            this.dict.mean = this.result.mean
            // 追加该词关联的短语（如 due → due to 由于；因为）
            if (this.result.related && this.result.related.length > 0) {
                var relText = "";
                for (var i = 0; i < this.result.related.length; i++) {
                    relText += "\n" + this.result.related[i].words + "  " + this.result.related[i].mean;
                }
                this.dict.mean = this.dict.mean + "\n\n—— 相关短语 ——" + relText;
            }
            this.inner.sections = [];
            setTimeout(() => {
                this.inner.longTextHeight = this.getTextHeight(this.dict.mean, 350, "topBox", "bottomBox");
            }, 50)
        }
        this.inner.overFlowHeight = this.searchType === "b" ? 200 : 220
    },
    getMultiData() {
        this.inner.chineseTotalCount = this.result.data.length;
        storage.get({
            key: 'chineseCount',
            default: '4',
            success: (data) => {
                var v = Number(data);
                if (!(v > 0)) { v = 4; }
                if (v < 2) { v = 2; }
                if (v > 10) { v = 10; }
                this.inner.chineseCount = v;
            }
        });
        this.inner.multiContent = [];
        this.inner.multiAll = [];
        this.inner.multiPage = 0;
        this.inner.multiShowPager = false;
        this.inner.index = 0;
        /* ★ 2026-12-20：优先用 result.items（候选 + 中文释义预览随参数带过来），
         *   不再依赖 history 候选 stub 文件是否写成功（真机中文子目录 mkdir/写文件可能失败）。
         *   老数据路径（history 点进来的候选）没有 items 再走 loadMultiBatch 读文件。*/
        var preset = this.result && this.result.items;
        if (preset && preset.length) {
            var arr = [];
            for (var i = 0; i < preset.length; i++) {
                var sm = preset[i].showMean || '';
                if (sm.length > 36) { sm = sm.substring(0, 36) + '...'; }
                arr.push({ words: preset[i].words, showMean: sm });
            }
            this.inner.multiAll = arr;
            this.inner.chineseTotalCount = arr.length;
            this.inner.index = arr.length;
            this.applyMultiPage();
            return;
        }
        this.loadMultiBatch(0);
    },
    /* 中文多词结果分页：每页最多 6 条，超过一页才显示上下页（列表底部） */
    applyMultiPage() {
        var all = this.inner.multiAll || [];
        var total = Math.ceil(all.length / this.inner.multiPageSize);
        if (total < 1) { total = 1; }
        this.inner.multiTotalPages = total;
        if (this.inner.multiPage < 0) { this.inner.multiPage = 0; }
        if (this.inner.multiPage >= total) { this.inner.multiPage = total - 1; }
        var start = this.inner.multiPage * this.inner.multiPageSize;
        var page = [];
        for (var i = start; i < all.length && page.length < this.inner.multiPageSize; i++) {
            page.push(all[i]);
        }
        this.inner.multiContent = page;
        this.inner.multiShowPager = total > 1;
        this.inner.multiHasPrev = this.inner.multiPage > 0;
        this.inner.multiHasNext = this.inner.multiPage < total - 1;
        this.inner.multiPageText = (this.inner.multiPage + 1) + '/' + total;
    },
    multiPrevPage() {
        if (!this.inner.multiHasPrev) { return; }
        this.inner.multiPage--;
        this.applyMultiPage();
        this.scrollMultiTop();
    },
    multiNextPage() {
        if (!this.inner.multiHasNext) { return; }
        this.inner.multiPage++;
        this.applyMultiPage();
        this.scrollMultiTop();
    },
    scrollMultiTop() {
        try {
            if (this.$refs && this.$refs.multi && this.$refs.multi.scrollTo) {
                this.$refs.multi.scrollTo({ index: 0 });
            }
        } catch (e) {}
    },
    finishMultiLoad() {
        this.inner.chineseTotalCount = this.inner.multiAll.length;
        this.applyMultiPage();
    },
    loadMultiBatch(startIndex) {
        let maxCount = this.inner.chineseCount;
        let allWords = this.result.data;
        let totalLen = allWords.length;
        if (startIndex >= totalLen || startIndex >= maxCount) {
            this.finishMultiLoad();
            return;
        }
        let batchEnd = startIndex + 5;
        if (batchEnd > totalLen) batchEnd = totalLen;
        if (batchEnd > maxCount) batchEnd = maxCount;
        let batchCount = batchEnd - startIndex;
        let loaded = 0;
        let batchItems = [];
        let processItem = () => {
            if (loaded >= batchCount) return;
            let i = startIndex + loaded;
            let wordKey = allWords[i];
            file.readText({
                uri: 'internal://app/history/' + this.searchType + '/' + safeName(this.chineseWord) + '/' + safeName(wordKey),
                success: (fileData) => {
                    let obj = null;
                    try {
                        obj = JSON.parse(fileData.text);
                    } catch (e) {
                        obj = null;
                    }
                    fileData.text = null;
                    if (obj) {
                        let showMean = obj.mean || "";
                        if (showMean.length > 36) {
                            showMean = showMean.substring(0, 36) + "...";
                        }
                        batchItems.push({ words: obj.words, showMean: showMean });
                    }
                    obj = null;
                    loaded++;
                    processItem();
                },
                fail: () => {
                    loaded++;
                    processItem();
                }
            });
        };
        let checkDone = () => {
            if (loaded >= batchCount) {
                this.inner.multiAll.push.apply(this.inner.multiAll, batchItems);
                batchItems = null;
                let nextStart = startIndex + batchCount;
                if (nextStart < totalLen && nextStart < maxCount) {
                    setTimeout(() => {
                        this.loadMultiBatch(nextStart);
                    }, 10);
                } else {
                    this.finishMultiLoad();
                }
            } else {
                setTimeout(checkDone, 30);
            }
        };
        processItem();
        checkDone();
    },
    /* ★ 2026-11-14：点中文候选词时**直接用 V5 查完整词条**（音标/例句/翻译齐全），
     *   不再只显示反查桶里的释义摘要。查不到再退回历史文件里那份摘要。*/
    loadFullWordData(word, callback) {
        var that = this;
        var settled = false;
        var done = function (obj) {
            if (settled) { return; }
            settled = true;
            callback(obj);
        };
        var fallback = function () {
            file.readText({
                uri: 'internal://app/history/' + that.searchType + '/' + safeName(that.chineseWord) + '/' + safeName(word),
                success: function (data) {
                    var obj = null;
                    try { obj = JSON.parse(data.text); } catch (e) { obj = null; }
                    data.text = null;
                    done(obj);
                },
                fail: function () { done(null); }
            });
        };
        try {
            dictv5.lookup(DICT_EN_URI, word, function (matched, key, value) {
                /* 只认精确命中（否则 "apple tree" 会回退成 "apple"）*/
                var obj = (matched && value) ? dictv5.parseEntry(value) : null;
                if (obj) { done(obj); return; }
                /* A 库没有 ⇒ 查扩展库 B（5 万常用词）*/
                dictv5.lookup(DICT_EN_B_URI, word, function (m2, k2, v2) {
                    var obj2 = (m2 && v2) ? dictv5.parseEntry(v2) : null;
                    if (obj2) { done(obj2); } else { fallback(); }
                });
            });
        } catch (e) {
            fallback();
        }
    },
    getWordBookData(isCheck = true) {
        var that = this;
        wbstore.readFolders(function (list) {
            WB_FOLDERS = list || [];
            if (isCheck) { that.checkWordBook(); }
        });
    },
    checkWordBook() {
        SAVED_IN = [];
        var word = this.dict && this.dict.words;
        var type = this.searchType || 'a';
        if (!word) { this.inner.isSaved = false; return; }
        for (var i = 0; i < WB_FOLDERS.length; i++) {
            var ws = WB_FOLDERS[i].words || [];
            for (var j = 0; j < ws.length; j++) {
                if (ws[j][0] === word && ws[j][1] === type) {
                    SAVED_IN.push(WB_FOLDERS[i].name);
                    break;
                }
            }
        }
        this.inner.isSaved = SAVED_IN.length > 0;
    },
    currentNoteObj() {
        if (!this.inner.isMulti) { return this.result; }
        let result = {
            words: this.dict.words,
            part: this.dict.part,
            mean: this.dict.mean,
            type: this.searchType
        };
        if (this.searchType === "a") {
            result.phonetic = this.dict.phonetic || "";
            result.frequency = this.dict.frequency || "";
            result.ex = this.dict.ex || "";
            result.tran = this.dict.tran || "";
            result.extra = this.dict.extra || "";
        }
        return result;
    },
    /* 点「添加到单词笔记」：未收藏 → 弹 NexusBox 风格收藏夹选择弹窗；已收藏 → 确定框确认移除 */
    saveToWordBook() {
        if (this.inner.isSaved) {
            this.showConfirm('从单词笔记移除该单词？', '确定', '取消', () => {
                this.doRemoveWordAll();
            });
            return;
        }
        var that = this;
        wbstore.readFolders(function (list) {
            WB_FOLDERS = list || [];
            var items = [];
            for (var i = 0; i < WB_FOLDERS.length; i++) {
                var cnt = (WB_FOLDERS[i].words || []).length;
                items.push({
                    label: WB_FOLDERS[i].name + '  ·  ' + cnt + ' 词',
                    color: '#d9d9d9', action: 'folder', name: WB_FOLDERS[i].name
                });
            }
            items.push({ label: '＋ 新建收藏夹', color: '#3895FF', action: 'new', name: '' });
            that.openFolderPopup(items);
        });
    },
    onFolderPick(idx) {
        var it = this.folderChoices[idx];
        if (!it) { return; }
        this.closeFolderPopup();
        if (it.action === 'new') {
            this.newFolderForWord();
        } else if (it.action === 'folder') {
            this.addWordToFolder(it.name);
        }
    },
    addWordToFolder(name) {
        var that = this;
        var note = this.currentNoteObj();
        var type = this.searchType || 'a';
        if (!note || !note.words) { return; }
        wbstore.readFolders(function (list) {
            WB_FOLDERS = list || [];
            var idx = wbstore.findFolderIndex(WB_FOLDERS, name);
            if (idx === -1) {
                WB_FOLDERS.push({ name: name, words: [] });
                idx = WB_FOLDERS.length - 1;
            }
            var ws = WB_FOLDERS[idx].words || [];
            var exists = false;
            for (var j = 0; j < ws.length; j++) {
                if (ws[j][0] === note.words && ws[j][1] === type) { exists = true; break; }
            }
            if (!exists) { ws.push([note.words, type]); }
            WB_FOLDERS[idx].words = ws;
            wbstore.writeWordNote(note, type);
            wbstore.writeFolders(WB_FOLDERS, function () {
                that.inner.isSaved = true;
                that.showToast('已添加到「' + name + '」', 'auto', 1500);
            });
        });
    },
    newFolderForWord() {
        var note = this.currentNoteObj();
        if (!note || !note.words) { return; }
        var type = this.searchType || 'a';
        var d = {};
        try { $app.getData(function (x) { d = x || {}; }); } catch (e) {}
        d.wbWordPending = {
            word: note.words, type: type, result: note,
            wantType: this.wantType || '', chineseWord: this.chineseWord || '', moveY: this.moveY
        };
        try { $app.saveData(d); } catch (e) {}
        this.rotation('main', false);
        router.replace({
            uri: kbPage(),
            params: {
                targetPage: '/pages/show_word/show_word',
                backPage: '/pages/show_word/show_word',
                targetKey: 'folderName',
                prompt: '收藏夹名称',
                maxLen: 16,
                forbidden: '"*+,:;<=>?[]\\/|',
                allowNewline: false,
                keyType: 0,
                allowTypes: '0,1,2,3',
                wantType: '',
                from: 'wb'
            }
        });
    },
    /* 键盘命名回填后：新建收藏夹并把待收藏单词放进去 */
    createFolderForPendingWord(name, pend) {
        var that = this;
        var type = pend.type || 'a';
        wbstore.readFolders(function (list) {
            WB_FOLDERS = list || [];
            var idx = wbstore.findFolderIndex(WB_FOLDERS, name);
            if (idx === -1) {
                WB_FOLDERS.push({ name: name, words: [] });
                idx = WB_FOLDERS.length - 1;
            }
            var ws = WB_FOLDERS[idx].words || [];
            var exists = false;
            for (var j = 0; j < ws.length; j++) {
                if (ws[j][0] === pend.word && ws[j][1] === type) { exists = true; break; }
            }
            if (!exists) { ws.push([pend.word, type]); }
            WB_FOLDERS[idx].words = ws;
            wbstore.writeWordNote(pend.result, type);
            wbstore.writeFolders(WB_FOLDERS, function () {
                that.inner.isSaved = true;
                that.showToast('已添加到「' + name + '」', 'auto', 1500);
            });
        });
    },
    doRemoveWordAll() {
        var that = this;
        var word = this.dict && this.dict.words;
        var type = this.searchType || 'a';
        if (!word) { return; }
        wbstore.readFolders(function (list) {
            WB_FOLDERS = list || [];
            for (var i = 0; i < WB_FOLDERS.length; i++) {
                var ws = WB_FOLDERS[i].words || [];
                for (var j = ws.length - 1; j >= 0; j--) {
                    if (ws[j][0] === word && ws[j][1] === type) { ws.splice(j, 1); }
                }
            }
            if (!wbstore.hasWord(WB_FOLDERS, word, type)) {
                wbstore.deleteWordNote(word, type);
            }
            wbstore.writeFolders(WB_FOLDERS, function () {
                that.inner.isSaved = false;
                SAVED_IN = [];
                that.showToast('已从单词笔记移除', 'auto', 1500);
            });
        });
    },

    /* ---------------- NexusBox 弹窗（收藏夹选择） ---------------- */
    openFolderPopup(items) {
        this.folderChoices = items || [];
        var listH = this.folderChoices.length * 74;
        this.folderPopListH = listH;
        this.folderPopH = 112 + listH;
        this.folderPopTop = Math.max(16, Math.round((this.height - this.folderPopH) / 2));
        this.folderPopIf = true;
        this.folderPopShow = true;
        this.rotation('main', false);
    },
    closeFolderPopup() {
        this.folderPopShow = false;
        var that = this;
        setTimeout(function () {
            if (!that.folderPopShow) { that.folderPopIf = false; }
        }, 300);
        if (!this.confirmShow) { this.rotation('main', true); }
    },
    onFolderPopMask() {
        this.closeFolderPopup();
    },
    onFolderPopClose() {
        this.closeFolderPopup();
    },

    /* ---------------- NexusBox 确定框 ---------------- */
    showConfirm(msg, okLabel, cancelLabel, cb) {
        this.confirmMsg = msg;
        this.confirmOkLabel = okLabel || '确定';
        this.confirmCancelLabel = (cancelLabel === undefined) ? '取消' : cancelLabel;
        this._confirmCb = cb || null;
        this.confirmIf = true;
        this.confirmShow = true;
        this.rotation('main', false);
    },
    hideConfirm() {
        this.confirmShow = false;
        var that = this;
        setTimeout(function () {
            if (!that.confirmShow) { that.confirmIf = false; }
        }, 300);
        if (!this.folderPopShow) { this.rotation('main', true); }
    },
    confirmOk() {
        var cb = this._confirmCb;
        this._confirmCb = null;
        this.hideConfirm();
        if (cb) { cb(); }
    },
    confirmCancel() {
        this._confirmCb = null;
        this.hideConfirm();
    },
    multiReplace(index) {
        dictChineseIndex = index
        this.rotation("main", false);
        let word = this.inner.multiContent[index].words;
        this.loadFullWordData(word, (obj) => {
            if (obj) {
                this.writeMultiDataFromObj(obj);
                obj = null;
            }
            this.showMainUI();
            this.checkWordBook();
        });
    },
    writeMultiDataFromObj(obj) {
        /* 按词条自身类型渲染（中文候选里可能混着 B 库短语）*/
        var st = obj.type || this.searchType;
        if (st == "a") {
            this.dict.words = obj.words
            this.dict.part = obj.part
            this.dict.phonetic = obj.phonetic || ""
            this.dict.frequency = obj.frequency || ""
            this.dict.mean = obj.mean
            this.dict.ex = obj.ex
            this.dict.tran = obj.tran
            this.dict.extra = obj.extra || ""
            this.inner.sections = this.buildDictASections();
            this.inner.longTextHeight = 0;
        } else if (st == "b") {
            this.dict.words = obj.words
            this.dict.mean = obj.mean
            this.inner.sections = [];
            setTimeout(() => {
                this.inner.longTextHeight = this.getTextHeight(this.dict.mean, 350, "topBox", "bottomBox");
            }, 50)
        }
        this.inner.overFlowHeight = st === "b" ? 200 : 330
    },
    /* ★ 2026-11-14：A/B 两库生成时已合并，"切词库再搜"没有意义。
     *   改成真正的「重新查询」= 回到螃蟹键盘重新输入。
     *   ⚠️ 必须把 allowNewline:false 和 from 一起带上，否则键盘重建后搜索键会变换行键。*/
    /* 本地查词结果页：回到键盘继续查下一个词（按来源方向：中文反查→中文键盘，英文查词→英文键盘）*/
    /* 单词详情页「联想」：跳独立列表页，一次列出全部词形，不翻页 */
    openForms() {
        var word = String(this.dict && this.dict.words || '');
        if (!word) { return; }
        this.rotation("main", false, false);
        try {
            $app.getData(function (d) { d = d || {}; d.formsWord = word; $app.saveData(d); });
        } catch (e) {}
        /* ★ 不传 params：common/router.push 的 addAllParams 会整体替换 $app 全局参数，
         *   一旦传 {word} 就会把 show_word 依赖的 result 冲掉，返回时显示「搜索无结果」。
         *   单词只存 $app.formsWord，由 forms 页读取；返回时 replaceParams 仍是原 result。*/
        router.push({ uri: 'pages/forms/forms' });
    },
    searchAgain() {
        this.rotation("main", false, false);
        var kt = (this.wantType === 'chinese' || this.searchType === 'b' || this.chineseWord) ? 0 : 1;
        this.gotoKeyboard(kt);
    },

    /* 回到键盘继续输入：keyType 0=中文 1=英文小写 */
    gotoKeyboard(keyType) {
        router.push({
            uri: kbPage(),
            params: {
                targetPage: '/pages/search_word/search_word',
                backPage: '/pages/show_word/show_word',
                targetKey: 'kw',
                prompt: keyType === 0 ? '输入中文或拼音' : '输入单词',
                maxLen: 30,
                forbidden: '',
                allowNewline: false,
                from: 'search',
                keyType: keyType,
                allowTypes: keyType === 0 ? '0,3' : '1,3',
                wantType: keyType === 0 ? 'chinese' : 'english'
            }
        });
    },
    chineseSearchAgain() {
        this.rotation("multi", false, false);
        this.gotoKeyboard(0);
    },
    showMainUI() {
        this.isShow.Multi = false;
        this.isShow.Main = true;
        this.isShow.Loading = false;
        this.rotation("main", true);
    },
    showEmptyUI() {
        this.isShow.Loading = false
        this.isShow.Empty = true
    },
    showMultiUI() {
        this.rotation("main", false);
        this.isShow.Main = false;
        this.isShow.Multi = true;
        this.rotation("multi", true);
    },
    replaceMulti() {
        this.inner.isSaved = false;
        this.$refs.main.scrollTo({
            index: 0
        });
        this.showMultiUI();
    },
    mainSwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            if (this.inner.isMulti) {
                this.replaceMulti();
            } else {
                this.rotation("main", false, false);
                common.clean();
                router.back({
                    params: {
                        moveY: this.moveY,
                        wantType: this.wantType || ''
                    }
                });
            }
        }
    },
    emptySwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            common.clean();
            router.back({
                params: {
                    moveY: this.moveY,
                    wantType: this.wantType || ''
                }
            });
        }
    },
    multiSwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            this.rotation("multi", false, false);
            common.clean();
            router.back({
                params: {
                    moveY: this.moveY,
                    wantType: this.wantType || ''
                }
            });
        }
    },
    getTextHeight(text, width, topRef, bottomRef) {
        if (!this.$refs[topRef].getPosition) {
            return textlayout.getTextHeight(text, width);
        }
        let topPosition = this.$refs[topRef].getPosition();
        let bottomPosition = this.$refs[bottomRef].getPosition();
        let textHeight = bottomPosition.y - topPosition.y;
        return textHeight;
    },
    buildDictASections() {
        let sections = [];
        this.addDictSection(sections, "音标", this.dict.phonetic);
        /* ★ 词性（2026-10-18 补）：数据一直在 dict.part 里（5 字段 = 词|词性|释义|…，
         *   V2 9 字段 = 词|标记|词性|…），但之前这里漏加 ⇒ 英汉结果页看不到词性。
         *   放在音标后面、释义前面，符合词典习惯。*/
        this.addDictSection(sections, "词性", this.dict.part);
        this.addDictSection(sections, "词频", this.dict.frequency);
        this.addDictSection(sections, "释义", this.dict.mean);
        this.addDictSection(sections, "例句", this.buildExampleText(this.dict.ex, this.dict.tran));
        this.addDictSection(sections, "补充", this.dict.extra);
        return sections;
    },
    buildExampleText(ex, tran) {
        let exList = this.getNonEmptyLines(ex);
        let tranList = this.getNonEmptyLines(tran);
        let maxLen = exList.length > tranList.length ? exList.length : tranList.length;
        let result = [];
        for (let i = 0; i < maxLen; i++) {
            if (exList[i] != undefined) result.push(exList[i]);
            if (tranList[i] != undefined) result.push(tranList[i]);
        }
        return result.join("\n");
    },
    getNonEmptyLines(text) {
        let lines = String(text || "").split("\n");
        let result = [];
        for (let i = 0, len = lines.length; i < len; i++) {
            let line = lines[i].trim();
            if (line !== "") result.push(line);
        }
        return result;
    },
    addDictSection(sections, title, text) {
        if (text == undefined || text === "") return;
        let chunks = this.splitText(text, 280);
        for (let i = 0, len = chunks.length; i < len; i++) {
            let hasTitle = i === 0;
            sections.push({
                title: hasTitle ? title : "",
                text: chunks[i],
                height: this.getSectionHeight(chunks[i], hasTitle)
            });
        }
    },
    splitText(text, maxLength) {
        let chunks = [];
        let buffer = "";
        let lines = String(text).split("\n");
        for (let i = 0, len = lines.length; i < len; i++) {
            let line = lines[i];
            if (line.length > maxLength) {
                if (buffer !== "") {
                    chunks.push(buffer);
                    buffer = "";
                }
                for (let start = 0; start < line.length; start += maxLength) {
                    chunks.push(line.substring(start, start + maxLength));
                }
                continue;
            }
            let next = buffer === "" ? line : buffer + "\n" + line;
            if (next.length > maxLength) {
                chunks.push(buffer);
                buffer = line;
            } else {
                buffer = next;
            }
        }
        if (buffer !== "") chunks.push(buffer);
        return chunks;
    },
    getSectionHeight(text, hasTitle=true) {
        let rowCount = this.getTextRows(text, 350);
        return (hasTitle ? 34 : 4) + rowCount * 30;
    },
    getTextRows(text, width) {
        let str = String(text);
        let rowCount = 1;
        let rowPx = 0;
        for (let i = 0, len = str.length; i < len;) {
            let charCode = str.charCodeAt(i);
            if (charCode == 10 || charCode == 13) {
                rowPx = 0;
                rowCount++;
                i++;
                continue;
            }
            let charPx = textlayout.getCharPx(charCode);
            if (rowPx + charPx <= width) {
                rowPx += charPx;
            } else {
                rowPx = charPx;
                rowCount++;
            }
            if (charCode >= 0xD800 && charCode <= 0xDBFF) {
                i += 2;
            } else {
                i++;
            }
        }
        return rowCount;
    },
    rotation(ref, bol_type=true, isTimer=true) {
        if (bol_type) { crown.on(this, ref); }
        else { crown.off(this, ref); }
    },
    showToast(text, width, time) {
        clearTimeout(toastTimeout);
        this.toast.text = text;
        this.toast.width = width === "auto" ? this.getTextWidth(text) + 70 : width;
        this.toast.left = (466 - this.toast.width) / 2;
        this.toast.show = true;
        toastTimeout = setTimeout(() => {
            this.toast.show = false;
            clearTimeout(toastTimeout);
        }, time);
    },
    getTextWidth(str) {
        let strWidth = 0
        for (let i = 0, len = str.length;i < len; i++) {
            strWidth += textlayout.getCharPx(str.charCodeAt(i));
        }
        return strWidth;
    }
}
