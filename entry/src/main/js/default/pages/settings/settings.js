import router from '../../common/router.js'
import storage from '@system.storage';
import file from '@system.file';
import app from '@system.app';
import { KeepLight } from '../../common/Light.js';
import crown from '../../common/crown.js';
import openanim from '../../common/openanim.js';
import devui from '../../common/devui.js';

let toastTimeout = null;
let _ref = {
    list: "list",
    settings: "settings",
    chineseCount: "chineseCount",
    historyCount: "historyCount",
    theme: "theme",
    mode: "mode"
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
        openIdx: -1,
        openAni: 0,
        openIconSrc: '',
        openIconImgStyle: '',

        isShow: {
            Main: true,
            SearchSettings: false,
            Theme: false,
            chineseCount: false,
            historyCount: false
        },
        AutoSearch: true,
        AlwaysOn: true,
        ScreenOffAlive: true,
        SaveKeyboardWord: true,
        CleanKeyboardAfterSearch: false,
        /* 扩展词库 B（ECDICT 5 万常用词）：主库查不到时自动兜底 */
        ExtDict: true,
        RounderBackground: false,
        isNeedSaveData: true,
        RounderBackgroundValue: {
            background: "transparent",
            radius: 0
        },
        dictType: 0,
        historyCount: 30,
        chineseCount: 8,
        toast: {
            show: false,
            width: 0,
            left: 0,
            text: ""
        },
        historyRange: [10,20,30,40,50,60,70,80],
        /* ★ 2026-11-11：原来这里是 20/40/…/300（全是 2·4·6 打头的大数），
         *   但 search_word 实际把 chineseCount 夹到 **12**（一次桶扫描就这么多），
         *   选 40/300 完全无效。改成真实可选范围，值即所见。*/
        chineseRange: [4, 6, 8, 10, 12],
        defaultIndex: 0,
        selectProcessName: "",
        colorList: [{name:"纸色",value:"#ffe2cbad",checked:true,textColor:"#000000"},{name:"黑色",value:"#000000",checked:false,textColor:"#F1F3F5"},{name:"白色",value:"#F1F3F5",checked:false,textColor:"#000000"}],
        themeIndex: 0,
        isGt4: false,
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, leftMargin: 36 },
        timeBatteryStr: ''
    },
    onInit() {
        openanim.attachEnter(this);
        devui.attach(this);
        this.isGt4 = app.setSwipeToDismiss != undefined;
        this.getBoolean("RounderBackground", "0");
        this.getBoolean("AutoSearch", "1");
        this.getBoolean("ExtDict", "1");
        this.getBoolean("AlwaysOn", "1");
        this.getBoolean("ScreenOffAlive", "1");
        this.getBoolean("SaveKeyboardWord", "1");
        this.getBoolean("CleanKeyboardAfterSearch", "0");
        this.getBoolean("isNeedSaveData", "1");
        this.getNumber("themeIndex", "0");
        this.getDictType();
        this.getNumber("historyCount", "30");
        this.getChineseCount();
        this.getThemeType();
        this.getRounderBackgroundValue();
    },
    getRounderBackgroundValue() {
        if (this.RounderBackground) {
            this.RounderBackgroundValue.background = "rgb(36,36,36)";
            this.RounderBackgroundValue.radius = 75;
        }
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
    /* 旧版存过 20/40/300 这类超出能力范围的值 ⇒ 读出来先夹到 4~12 */
    getChineseCount() {
        storage.get({
            key: 'chineseCount',
            default: '8',
            success: (data) => {
                var v = Number(data);
                if (!(v > 0)) { v = 8; }
                if (v > 12) { v = 12; }
                if (v < 4) { v = 4; }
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
    getThemeType() {
        for (let i = 0, len = this.colorList.length;i < len; i++) {
            if (i === this.themeIndex) {
                this.colorList[i].checked = true;
                continue;
            }
            this.colorList[i].checked = false;
        }
    },
    openMaskNoop() {},
    onShow() {
        /* ★ 2026-11-15：原来会判断「是否从 search_keyboard 页回来」再直接进搜索设置。
         *   那个页面已经删除（config 里也没有、无人跳转），分支永远不成立，直接走列表。*/
        this.rotation(_ref.list, true);
        devui.show(this);
        openanim.playEnter(this);
    },
    onHide() {
        openanim.stop(this);
        devui.hide(this);
        crown.offAll(this, ['list', 'settings', 'theme', 'chineseCount', 'historyCount']);
    },
    onDestroy() {
        openanim.stop(this);
        devui.destroy(this);
        crown.offAll(this, ['list', 'settings', 'theme', 'chineseCount', 'historyCount']);
    },
    handleBack() {
        this.rotation(_ref.list, false);
        router.back();
    },
    backToMain() {
        this.rotation(_ref.settings, false);
        this.rotation(_ref.theme, false);
        this.isShow.SearchSettings = false;
        this.isShow.Theme = false;
        var that = this;
        setTimeout(function () {
            that.isShow.Main = true;
            that.rotation(_ref.list, true);
        }, 50);
    },
    handleSwitchTheme(index) {
        if (index === this.themeIndex) return;
        this.colorList[index].checked = true;
        this.colorList[this.themeIndex].checked = false;
        this.themeIndex = index;
        storage.set({
            key: "themeIndex",
            value: String(this.themeIndex)
        });
    },
    handleBooleanChange(name) {
        this[name] = !this[name];
        this.writeStorage(name, toString(this[name]));
        if (name === "AlwaysOn") {
            KeepLight(this[name]);
        } else if (name === "SaveKeyboardWord" && !this[name]) {
            this.writeStorage("chinese", "");
            this.writeStorage("english", "");
            this.listScroll(_ref.settings, 2);
        }
    },
    handleChangeDictType(type) {
        this.dictType = type === "a" ? 0 : 1;
        this.writeDictType(type);
    },
    handleCleanHistory() {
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
    handleReplaceTheme() {
        this.rotation(_ref.list, false);
        this.isShow.Main = false;
        setTimeout(() => {
            this.isShow.Theme = true;
            this.rotation(_ref.theme, true);
        }, 50);
    },
    handleReplaceMode() {
        this.rotation(_ref.list, false);
        this.isShow.Main = false;
        setTimeout(() => {
            this.isShow.Mode = true;
            this.rotation(_ref.mode, true);
        }, 50);
    },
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
        }
        this.isShow[this.selectProcessName] = false;
        setTimeout(() => {
            this.isShow.Main = true
            this.rotation(_ref.list, true);
        }, 50);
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
        if (e.direction == 'right' && e.distance >= 150) {
            this.rotation(_ref.list, false);
            router.back();
        }
    },
    handleThemeSwipe(e) {
        if (e.direction == 'right' && (e.distance ? (e.distance >= 150) : true)) {
            this.rotation(_ref.theme, false);
            this.isShow.Theme = false;
            setTimeout(() => {
                this.isShow.Main = true;
                this.rotation(_ref.list, true);
            }, 50);
        }
    },
    handleModeSwipe(e) {
        if (e.direction == 'right' && (e.distance ? (e.distance >= 150) : true)) {
            this.rotation(_ref.mode, false);
            this.isShow.Mode = false;
            setTimeout(() => {
                this.isShow.Main = true;
                this.rotation(_ref.list, true);
            }, 50);
        }
    },
    countSwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            this.rotation(this.selectProcessName, false);
            this.isShow[this.selectProcessName] = false;
            setTimeout(() => {
                this.isShow.Main = true;
                this.rotation(_ref.list, true);
            }, 50);
        }
    },
    handleSettingsSwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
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
        this.toast.left = (466 - this.toast.width) / 2;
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
    listScroll(ref, index) {
        if (this.$refs[ref] && this.$refs[ref].scrollTo) {
            this.$refs[ref].scrollTo({
                index: index
            });
        }
    }
}
