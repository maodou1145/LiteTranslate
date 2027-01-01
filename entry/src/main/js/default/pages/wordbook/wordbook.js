/*
 * wordbook.js —— 单词笔记（自定义收藏夹）
 *
 * 一级：收藏夹列表（可新建 / 长按重命名或删除）
 * 二级：收藏夹内单词列表（长按移除单词；点按进入词条详情）
 * 命名输入复用螃蟹键盘（targetPage=wordbook, targetKey=folderName），
 * 确认框 / 弹窗采用 NexusBox 的 confirm / alert 视觉与动效。
 */
import router from '../../common/router.js';
import fs from '../../common/fs.js';
import common from '../../common/common.js';
import crown from '../../common/crown.js';
import devui from '../../common/devui.js';
import Device from '@system.device';
import wbstore from '../../common/wbstore.js';

let working_uri = "internal://app/wordbook";
let WB_FOLDERS = [];       // [{name, words:[[word,type],...]}]
let CUR_IDX = -1;          // 当前进入的收藏夹下标
let LOAD_GEN = 0;          // 进入收藏夹的加载令牌（防止旧回调覆盖）
let PAGE_DEAD = false;

function textOf(d) {
    if (d === undefined || d === null) { return ''; }
    if (typeof d === 'string') { return d; }
    if (d.text !== undefined) { return d.text || ''; }
    return '';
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

export default {
    data: {
        showWord: false,          // false=收藏夹列表，true=收藏夹内单词列表
        folderItems: [],          // [{name, count}]
        folderCount: 0,
        wordItems: [],            // [{words, showMean, type, ...}]
        wordCount: 0,
        currentFolder: '',
        folderName: '',           // 键盘回填字段（targetKey=folderName）

        /* NexusBox 确定框 */
        confirmIf: false,
        confirmShow: false,
        confirmMsg: '',
        confirmOkLabel: '确定',
        confirmCancelLabel: '取消',
        confirmLeft: 34,
        confirmTop: 160,

        /* NexusBox 弹窗（动作 / 选择列表） */
        popIf: false,
        popShow: false,
        popTitle: '',
        popItems: [],
        popH: 300,
        popListH: 200,
        popLeft: 14,
        popTop: 90,

        moveY: -1,
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 }
    },

    onInit() {
        PAGE_DEAD = false;
        var that = this;
        devui.attach(this, function (sz) {
            that.confirmLeft = Math.round((sz.screenWidth - 340) / 2);
            that.confirmTop = Math.round((sz.screenHeight - 150) / 2) - 10;
            that.popLeft = Math.round((sz.screenWidth - 400) / 2);
        });
        this._isRect = true;
        try {
            Device.getInfo({
                success: function (d) {
                    var r = (d && d.screenShape === 'rect') || (Number(d && d.screenHeight) > Number(d && d.screenWidth));
                    that._isRect = (r !== false);
                },
                fail: function () {}
            });
        } catch (e) {}

        /* 取出键盘命名回来的 pending（新建 / 重命名）与 params 回填的名称 */
        var saved = {};
        try { $app.getData(function (d) { saved = d || {}; }); } catch (e) {}
        var pend = saved.wbPending || null;
        if (pend) {
            try {
                delete saved.wbPending;
                $app.saveData(saved);
            } catch (e) {}
        }
        common.getParams(this, function () {
            var name = trimText(that.folderName || '');
            that.folderName = '';
            that.loadFolders(function () {
                if (!pend) { return; }
                if (name && pend.action === 'create') {
                    that.doCreateFolder(name);
                } else if (name && pend.action === 'rename') {
                    that.doRenameFolder(pend.idx, name);
                }
            });
        });
    },

    onShow() {
        this.rotation(this.listRef(), true);
        if (this.showWord && this.moveY !== -1) {
            try {
                if (this.$refs.listWord && this.$refs.listWord.scrollBy) {
                    this.$refs.listWord.scrollBy({ distance: -this.moveY });
                }
            } catch (e) {}
        }
    },
    onHide() {
        this.rotation(this.listRef(), false);
    },
    onDestroy() {
        PAGE_DEAD = true;
        LOAD_GEN++;
        devui.destroy(this);
    },

    listRef() {
        return this.showWord ? 'listWord' : 'listPos';
    },
    rotation(ref, value) {
        if (value) { crown.on(this, ref); }
        else { crown.off(this, ref); }
    },

    /* ---------------- 收藏夹数据 ---------------- */
    loadFolders(cb) {
        var that = this;
        wbstore.readFolders(function (list) {
            if (PAGE_DEAD) { return; }
            WB_FOLDERS = list || [];
            that.refreshFolders();
            if (cb) { cb(); }
        });
    },
    refreshFolders() {
        var items = [];
        for (var i = 0; i < WB_FOLDERS.length; i++) {
            items.push({ name: WB_FOLDERS[i].name, count: (WB_FOLDERS[i].words || []).length });
        }
        this.folderItems = items;
        this.folderCount = items.length;
    },
    persistFolders() {
        wbstore.writeFolders(WB_FOLDERS);
    },

    /* ---------------- 命名输入（复用螃蟹键盘） ---------------- */
    openInput(action, idx) {
        var d = {};
        try { $app.getData(function (x) { d = x || {}; }); } catch (e) {}
        d.wbPending = { action: action, idx: idx };
        try { $app.saveData(d); } catch (e) {}
        this.rotation(this.listRef(), false);
        router.replace({
            uri: this._isRect ? '/pages/keyboard_rect/keyboard' : '/pages/keyboard_circle/keyboard',
            params: {
                targetPage: '/pages/wordbook/wordbook',
                backPage: '/pages/wordbook/wordbook',
                targetKey: 'folderName',
                prompt: action === 'rename' ? '新的收藏夹名称' : '收藏夹名称',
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
    onNewFolder() {
        if (this.showWord) { return; }
        this.openInput('create', -1);
    },

    /* ---------------- 收藏夹增删改 ---------------- */
    doCreateFolder(name) {
        name = trimText(name);
        if (!name) { return; }
        if (wbstore.findFolderIndex(WB_FOLDERS, name) !== -1) {
            this.showMessage('已存在同名收藏夹');
            return;
        }
        WB_FOLDERS.push({ name: name, words: [] });
        this.persistFolders();
        this.refreshFolders();
    },
    doRenameFolder(idx, name) {
        name = trimText(name);
        if (!name) { return; }
        if (!(idx >= 0) || idx >= WB_FOLDERS.length) { return; }
        var dup = wbstore.findFolderIndex(WB_FOLDERS, name);
        if (dup !== -1 && dup !== idx) {
            this.showMessage('已存在同名收藏夹');
            return;
        }
        WB_FOLDERS[idx].name = name;
        this.persistFolders();
        this.refreshFolders();
        if (this.showWord && idx === CUR_IDX) { this.currentFolder = name; }
    },
    handleLongPressFolder(idx) {
        var f = WB_FOLDERS[idx];
        if (!f) { return; }
        this.openPopup(f.name, [
            { label: '重命名', color: '#d9d9d9', action: 'rename', idx: idx },
            { label: '删除收藏夹', color: '#e84026', action: 'delete', idx: idx },
            { label: '取消', color: '#808080', action: 'cancel', idx: idx }
        ]);
    },
    confirmDeleteFolder(idx) {
        var f = WB_FOLDERS[idx];
        if (!f) { return; }
        var that = this;
        this.showConfirm('删除收藏夹「' + f.name + '」？', '确定', '取消', function () {
            that.doDeleteFolder(idx);
        });
    },
    doDeleteFolder(idx) {
        if (!(idx >= 0) || idx >= WB_FOLDERS.length) { return; }
        var removed = WB_FOLDERS[idx].words || [];
        WB_FOLDERS.splice(idx, 1);
        for (var i = 0; i < removed.length; i++) {
            if (!wbstore.hasWord(WB_FOLDERS, removed[i][0], removed[i][1])) {
                wbstore.deleteWordNote(removed[i][0], removed[i][1]);
            }
        }
        this.persistFolders();
        this.refreshFolders();
        if (this.showWord && CUR_IDX >= WB_FOLDERS.length) {
            this.showWord = false;
            CUR_IDX = -1;
        }
    },

    /* ---------------- 进入收藏夹（二级） ---------------- */
    enterFolder(idx) {
        var f = WB_FOLDERS[idx];
        if (!f) { return; }
        CUR_IDX = idx;
        this.showWord = true;
        this.currentFolder = f.name;
        this.wordItems = [];
        this.wordCount = 0;
        this.rotation('listPos', false);
        this.rotation('listWord', true);
        this.loadFolderWords(idx);
    },
    backToPos() {
        LOAD_GEN++;
        CUR_IDX = -1;
        this.showWord = false;
        this.moveY = -1;
        this.wordItems = [];
        this.wordCount = 0;
        this.rotation('listWord', false);
        this.rotation('listPos', true);
    },
    loadFolderWords(idx) {
        var that = this;
        var gen = ++LOAD_GEN;
        var f = WB_FOLDERS[idx];
        if (!f) { return; }
        var pairs = (f.words || []).slice(0);
        var n = pairs.length;
        if (n === 0) {
            this.wordItems = [];
            this.wordCount = 0;
            return;
        }
        var slots = [];
        var pending = n;
        var settled = false;
        var finish = function () {
            if (settled) { return; }
            settled = true;
            if (PAGE_DEAD || gen !== LOAD_GEN) { return; }
            var arr = [];
            for (var k = 0; k < slots.length; k++) {
                if (slots[k]) { arr.push(slots[k]); }
            }
            that.wordItems = arr;
            that.wordCount = arr.length;
        };
        var oneDone = function (i, pair, obj) {
            if (obj) {
                var note = obj;
                note.showMean = (note.part || '') + (note.mean || '');
                note.type = pair[1];
                slots[i] = note;
            }
            pending--;
            if (pending <= 0) { finish(); }
        };
        for (var i = 0; i < n; i++) {
            (function (pos, pair) {
                try {
                    fs.rawApi.readText({
                        uri: working_uri + '/' + pair[1] + '/' + pair[0],
                        success: function (data) {
                            var obj = null;
                            try { obj = JSON.parse(textOf(data)); } catch (e) { obj = null; }
                            oneDone(pos, pair, obj);
                        },
                        fail: function () { oneDone(pos, pair, null); }
                    });
                } catch (e) {
                    oneDone(pos, pair, null);
                }
            })(i, pairs[i]);
        }
        setTimeout(finish, 2000);
    },

    /* ---------------- 单词操作 ---------------- */
    showdetails(index, event) {
        var offset = -1;
        if (event) {
            if (event.globalY < 160) offset += 1;
            if (event.globalY > 320) offset -= 1;
        }
        var note = this.wordItems[index];
        if (!note) { return; }
        var moveY = ((index + offset) * 88) + 124;
        common.writeMultiParams({
            result: note,
            searchType: note.type || 'a',
            moveY: moveY
        }, function () {
            router.push({ uri: 'pages/show_word/show_word' });
        });
    },
    handleDeleteWord(index) {
        var note = this.wordItems[index];
        if (!note) { return; }
        var that = this;
        this.showConfirm('从收藏夹「' + this.currentFolder + '」移除该单词？', '确定', '取消', function () {
            that.doRemoveWord(note);
        });
    },
    doRemoveWord(note) {
        if (!note) { return; }
        var f = WB_FOLDERS[CUR_IDX];
        if (f) {
            var ws = f.words || [];
            for (var i = 0; i < ws.length; i++) {
                if (ws[i][0] === note.words && ws[i][1] === (note.type || 'a')) {
                    ws.splice(i, 1);
                    break;
                }
            }
            if (!wbstore.hasWord(WB_FOLDERS, note.words, note.type || 'a')) {
                wbstore.deleteWordNote(note.words, note.type || 'a');
            }
            this.persistFolders();
            this.refreshFolders();
        }
        var arr = [];
        for (var j = 0; j < this.wordItems.length; j++) {
            if (this.wordItems[j] !== note) { arr.push(this.wordItems[j]); }
        }
        this.wordItems = arr;
        this.wordCount = arr.length;
    },

    /* ---------------- 导航 ---------------- */
    goHome() {
        this.rotation(this.listRef(), false);
        var last = '';
        try { last = router.getLastUri() || ''; } catch (e) {}
        if (last.indexOf('pages/index/index') !== -1 || last.indexOf('home') !== -1) {
            router.back();
        } else {
            router.replace({ uri: 'pages/index/index' });
        }
    },
    touchmove(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) {
            if (this.confirmShow || this.popShow) { return; }
            if (this.showWord) {
                this.backToPos();
            } else {
                router.back();
            }
        }
    },

    /* ---------------- NexusBox 确定框 ---------------- */
    showConfirm(msg, okLabel, cancelLabel, cb) {
        this.confirmMsg = msg;
        this.confirmOkLabel = okLabel || '确定';
        this.confirmCancelLabel = cancelLabel || '取消';
        this._confirmCb = cb || null;
        this.confirmIf = true;
        this.confirmShow = true;
        this.rotation(this.listRef(), false);
    },
    hideConfirm() {
        this.confirmShow = false;
        var that = this;
        setTimeout(function () {
            if (!that.confirmShow) { that.confirmIf = false; }
        }, 300);
        if (!this.popShow) { this.rotation(this.listRef(), true); }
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
    showMessage(text) {
        this.showConfirm(text, '确定', '取消', null);
    },

    /* ---------------- NexusBox 弹窗（操作列表） ---------------- */
    openPopup(title, items) {
        this.popTitle = title || '';
        this.popItems = items || [];
        /* 列表最多显示 4 项，超出改为弹窗内部滚动，避免弹窗随条目无限膨胀超出屏幕 */
        var screenH = Number(this.uiSizes && this.uiSizes.screenHeight) || 480;
        var cap = Math.min(4 * 74, screenH - 190);
        var listH = Math.min(this.popItems.length * 74, cap);
        this.popListH = Math.max(74, listH);
        this.popH = 100 + this.popListH;
        this.popTop = Math.max(12, Math.round((screenH - this.popH) / 2));
        this.popIf = true;
        this.popShow = true;
        this.rotation(this.listRef(), false);
    },
    closePopup() {
        this.popShow = false;
        var that = this;
        setTimeout(function () {
            if (!that.popShow) { that.popIf = false; }
        }, 300);
        if (!this.confirmShow) { this.rotation(this.listRef(), true); }
    },
    onPopMask() {
        this.closePopup();
    },
    onPopClose() {
        this.closePopup();
    },
    onPopPick(idx) {
        var it = this.popItems[idx];
        if (!it) { return; }
        this.closePopup();
        if (it.action === 'rename') {
            this.openInput('rename', it.idx);
        } else if (it.action === 'delete') {
            this.confirmDeleteFolder(it.idx);
        }
    }
}
