import router from '../../common/router.js'
import storage from '@system.storage';
import file from '@system.file';
import { KeepLight } from '../../common/Light.js';
import crown from '../../common/crown.js';
import devui from '../../common/devui.js';

let toastTimeout = null;
let _ref = {
    list: "list",
    settings: "settings",
    chineseCount: "chineseCount",
    historyCount: "historyCount"
}

/* 2026-11-11：原来的模块级 `range` 已废弃，改用实例属性 this._range
   （模块级变量在每个页面 bundle 里各一份，页面复用时容易读到上一次的值）。*/

function toBoolean(value) {
    return value === "1";
}

function toString(value) {
    return value === true ? "1" : "0";
}

export default {
    data: {

        isShow: {
            Main: true,
            SearchSettings: false,
            chineseCount: false,
            historyCount: false
        },
        AutoSearch: true,
        AlwaysOn: true,
        ScreenOffAlive: true,
        /* 扩展词库 B（ECDICT 高频前 2 万 + 考纲词）：主库查不到时自动兜底 */
        ExtDict: true,
        dictType: 0,
        historyCount: 30,
        chineseCount: 4,
        toast: {
            show: false,
            width: 0,
            left: 0,
            top: 350,
            text: ""
        },
        historyRange: [10,20,30,40,50,60,70,80],
        /* 中文反查上限：默认 4、最少 2、最多 10（用户 2026-12-31 指定：上限改回 10）；值即所见 */
        chineseRange: [2, 4, 6, 8, 10],
        /* 上限调整：picker-view 子页面状态 */
        defaultIndex: 0,
        selectProcessName: "",
        /* NexusBox 确定框：清除历史确认 */
        confirmIf: false,
        confirmShow: false,
        confirmMsg: '',
        confirmLeft: 34,
        confirmTop: 160,
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 },
    },
    onInit() {
        var that = this;
        devui.attach(this, function (sz) {
            that.confirmLeft = Math.round((sz.screenWidth - 340) / 2);
            that.confirmTop = Math.round((sz.screenHeight - 150) / 2) - 10;
        });
        this.getBoolean("AutoSearch", "1");
        this.getBoolean("ExtDict", "1");
        this.getBoolean("AlwaysOn", "1");
        this.getBoolean("ScreenOffAlive", "1");
        this.getDictType();
        this.getNumber("historyCount", "30");
        this.getChineseCount();
    },
    getBoolean(key, defaultValue) {
        storage.get({
            key: key,
            default: defaultValue,
            success: (data) => {
                this[key] = toBoolean(data);
            }
        });
    },
    writeStorage(key, value) {
        storage.set({
            key: key,
            value: value
        });
    },
    getNumber(key, defaultValue) {
        storage.get({
            key: key,
            default: defaultValue,
            success: (data) => {
                this[key] = Number(data);
            }
        });
    },
    /* 上限 2~10，默认 4 */
    getChineseCount() {
        storage.get({
            key: 'chineseCount',
            default: '4',
            success: (data) => {
                var v = Number(data);
                if (!(v > 0)) { v = 4; }
                if (v < 2) { v = 2; }
                if (v > 10) { v = 10; }
                this.chineseCount = v;
            }
        });
    },
    getDictType() {
        storage.get({
            key: "default_dict",
            default: "a",
            success: (data) => {
                this.dictType = data === "a" ? 0 : 1;
            }
        });
    },
    writeDictType(type) {
        storage.set({
            key: "default_dict",
            value: type
        });
    },
    onShow() {
        /* ★ 2026-11-15：原来会判断「是否从 search_keyboard 页回来」再直接进搜索设置。
         *   那个页面已经删除（config 里也没有、无人跳转），分支永远不成立，直接走列表。*/
        this.rotation(_ref.list, true);
    },
    onHide() {
        crown.offAll(this, ['list', 'settings', 'chineseCount', 'historyCount']);
    },
    onDestroy() {
        devui.destroy(this);
        crown.offAll(this, ['list', 'settings', 'chineseCount', 'historyCount']);
    },
    handleBack() {
        /* 双绑（on:click + grab:click）会冒泡两次，80ms 去重 */
        var now = (new Date()).getTime();
        if (this._lastBack && now - this._lastBack < 80) { return; }
        this._lastBack = now;
        this.rotation(_ref.list, false);
        router.back();
    },
    backToMain() {
        this.rotation(_ref.settings, false);
        this.isShow.SearchSettings = false;
        var that = this;
        setTimeout(function () {
            that.isShow.Main = true;
            that.rotation(_ref.list, true);
        }, 50);
    },
    handleBooleanChange(name) {
        this[name] = !this[name];
        this.writeStorage(name, toString(this[name]));
        if (name === "AlwaysOn") {
            KeepLight(this[name]);
        }
    },
    handleChangeDictType(type) {
        this.dictType = type === "a" ? 0 : 1;
        this.writeDictType(type);
    },
    handleCleanHistory() {
        this.confirmMsg = '清除全部历史记录？';
        this.confirmIf = true;
        this.confirmShow = true;
        this.rotation(_ref.list, false);
    },
    hideConfirm() {
        this.confirmShow = false;
        var that = this;
        setTimeout(function () {
            if (!that.confirmShow) { that.confirmIf = false; }
        }, 300);
        this.rotation(_ref.list, true);
    },
    confirmCancel() {
        this.hideConfirm();
    },
    confirmOk() {
        this.hideConfirm();
        this.doCleanHistory();
    },
    doCleanHistory() {
        let that = this;
        file.rmdir({
            uri: 'internal://app/history',
            recursive: true,
            success: function () {
                file.mkdir({
                    uri: 'internal://app/history/a',
                    recursive: true
                });
                file.mkdir({
                    uri: 'internal://app/history/b',
                    recursive: true
                });
                that.showToast('历史记录清除完成', 320, 2000);
            },
            fail: function (data, code) {
                if (code == 301) {
                    that.showToast('历史记录清除完成', 320, 2000);
                } else {
                    that.showToast('历史记录清除失败', 320, 2000);
                }
            }
        })
    },
    handleReplaceSearchSettings() {
        this.rotation(_ref.list, false);
        this.isShow.Main = false;
        setTimeout(() => {
            this.isShow.SearchSettings = true;
            this.rotation(_ref.settings, true);
        }, 50);
    },
    /* 上限调整：进入独立子页面，picker-view 选择 + 确定 */
    switchCount(value) {
        this.rotation(_ref.list, false);
        this.isShow.Main = false;
        /* ★ 原来 `range` 是没声明的隐式全局，现在挂实例上，避免确认时取到旧值 */
        if (value === "historyCount") {
            this._range = this.historyRange;
        } else if (value === "chineseCount") {
            this._range = this.chineseRange;
        } else {
            this._range = this.historyRange;
        }
        var idx = this._range.indexOf(this[value]);
        if (idx < 0) { idx = 0; }
        this.defaultIndex = idx;
        this.selectProcessName = value;
        setTimeout(() => {
            this.isShow[value] = true;
            this.rotation(value, true);
        }, 50);
    },
    selectChange(data) {
        this.defaultIndex = data.newSelected;
    },
    confirmSelect() {
        /* div 与 text 双绑同一 handler ⇒ 冒泡会触发两次，80ms 去重 */
        var now = (new Date()).getTime();
        if (this._lastConfirm && now - this._lastConfirm < 80) { return; }
        this._lastConfirm = now;
        if (!this._range) { this._range = this.historyRange; }
        var idx = this.defaultIndex;
        if (!(idx >= 0) || idx >= this._range.length) { idx = 0; }
        this[this.selectProcessName] = this._range[idx];
        storage.set({
            key: this.selectProcessName,
            value: String(this[this.selectProcessName])
        });
        this.rotation(this.selectProcessName, false);
        if (this.selectProcessName == "historyCount") {
            this.trimHistory();
        }
        this.isShow[this.selectProcessName] = false;
        setTimeout(() => {
            this.isShow.Main = true
            this.rotation(_ref.list, true);
        }, 50);
    },
    countSwipe(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) {
            this.rotation(this.selectProcessName, false);
            this.isShow[this.selectProcessName] = false;
            setTimeout(() => {
                this.isShow.Main = true;
                this.rotation(_ref.list, true);
            }, 50);
        }
    },
    /* 历史上限调小后把多出来的历史记录删掉 */
    trimHistory() {
        file.readText({
            /* 不传 length：真机对 length > 文件大小 直接 fail */
            uri: "internal://app/history/list.json",
            success: (data) => {
                let history = JSON.parse(data.text);
                if (history.length > this.historyCount) {
                    for (let i = this.historyCount, len = history.length; i < len; i++) {
                        if (history[i][1][1] == undefined) this.deleteFile(`internal://app/history/${history[i][1]}/${history[i][0]}`);
                        else this.deleteDir(`internal://app/history/${history[i][1][0]}/${history[i][0]}`);
                        delete history[i];
                    }
                    history = history.filter(item => item !== null);
                    file.writeText({
                        uri: "internal://app/history/list.json",
                        text: JSON.stringify(history)
                    });
                }
            }
        });
    },
    deleteFile(uri) {
        file.delete({
            uri: uri
        });
    },
    deleteDir(uri) {
        file.rmdir({
            uri: uri,
            recursive: true
        });
    },
    handleSwipe(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) {
            this.rotation(_ref.list, false);
            router.back();
        }
    },
    handleSettingsSwipe(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) {
            /* 同上：search_keyboard 页已删，只保留「回设置列表」这一条路径 */
            this.rotation(_ref.settings, false);
            this.isShow.SearchSettings = false;
            setTimeout(() => {
                this.isShow.Main = true;
                this.rotation(_ref.list, true);
            }, 50);
        }
    },
    showToast(text, width, time) {
        clearTimeout(toastTimeout);
        this.toast.text = text;
        this.toast.width = width;
        /* 按实际屏宽居中（原来写死 466，方屏上偏右）；贴屏幕底部显示 */
        this.toast.left = Math.round((Number(this.uiSizes.screenWidth) - this.toast.width) / 2);
        this.toast.top = Math.max(0, Number(this.uiSizes.screenHeight) - 130);
        this.toast.show = true;
        toastTimeout = setTimeout(() => {
            this.toast.show = false;
            clearTimeout(toastTimeout);
        }, time);
    },
    rotation(ref, focus) {
        if (focus) { crown.on(this, ref); }
        else { crown.off(this, ref); }
    },
}
