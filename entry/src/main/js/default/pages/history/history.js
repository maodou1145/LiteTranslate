import router from '../../common/router.js';
import fs from '../../common/fs';
import storage from '@system.storage';
import common from '../../common/common.js';
import crown from '../../common/crown.js';
import devui from '../../common/devui.js';

let working_uri = "internal://app/history";
let history = [];
let render_temp = [];

var index = 0;

fs.readLargeFile(working_uri + "/list.json", (err, data) => {
    if (err) {
        fs.printGeneralError(fs, data);
        return;
    }
    history = JSON.parse(data);
    data = null;
    if (history.length == 0) {
        return;
    }
    analyzeItem();
});

function analyzeItem(renderObj = render_temp) {
    var item_uri = "";
    var obj;
    var len = history.length;
    for (let i = index; i < len; i++) {
        if (history[index] != undefined) {
            item_uri = working_uri + "/" + history[index][1][0] + "/" + history[index][0];
            if (history[index][1][1] != undefined) {
                fs.rawApi.readText({
                    /* 不传 length：真机对 length > 文件大小 直接 fail */
                    uri: item_uri + "/list.json",
                    success: (data) => {
                        obj = JSON.parse(data.text);
                        data.text = null;
                        obj.showMean = obj.preview;
                        renderObj.push(obj);
                    }
                })
            } else {
                fs.rawApi.readText({
                    uri: item_uri,
                    success: (data) => {
                        obj = JSON.parse(data.text);
                        data.text = null;
                        obj.showMean = obj.part + obj.mean;
                        renderObj.push(obj);
                    }
                });
            }
        }
        index++;
    }
    obj = null;
    item_uri = null;
}

var deleteItem = -1;

export default {
    data: {

        content: render_temp,
        confirmIf: false,
        confirmShow: false,
        confirmLeft: 34,
        confirmTop: 160,
        showLoading: false,
        historyCount: 30,
        totalCount: history.length,
        moveY: -1,
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 },
    },
    onInit() {
        var that = this;
        devui.attach(this, function (sz) {
            that.confirmLeft = Math.round((sz.screenWidth - 340) / 2);
            that.confirmTop = Math.round((sz.screenHeight - 150) / 2) - 10;
        });
        common.clean();
        storage.get({
            key: 'historyCount',
            default: '30',
            success: (data) => {
                this.historyCount = Number(data)
            }
        });
    },
    onShow() {
        this.rotation("list", true);
        if (this.moveY !== -1) {
            if (this.$refs.list.scrollBy) {
                this.$refs.list.scrollBy({
                    distance: -this.moveY
                });
            }
        }
    },
    onHide() {
        this.rotation("list", false);
    },
    onDestroy() {
        devui.destroy(this);
        history = null;
    },
    goHome() {
        this.rotation("list", false);
        var last = '';
        try { last = router.getLastUri() || ''; } catch (e) {}
        if (last.indexOf('pages/index/index') !== -1 || last.indexOf('home') !== -1) {
            router.back();
        } else {
            router.replace({ uri: 'pages/index/index' });
        }
    },
    showdetails(index, event) {
        var offset = -1;
        if (event) {
            if (event.globalY < 160) offset += 1;
            if (event.globalY > 320) offset -= 1;
        }
        let moveY = ((index + offset) * 88) + 124;
        var isChinese = this.content[index].preview !== undefined;
        common.writeMultiParams({
            result: this.content[index],
            searchType: this.content[index].type,
            chineseWord: isChinese ? this.content[index].words : null,
            moveY: moveY
        }, () => {
            var push = () => {
                router.push({
                    uri: 'pages/show_word/show_word'
                });
            }
            if (isChinese) {
                this.showLoading = true;
                setTimeout(push, 100);
            } else {
                push();
            }
        });
    },
    touchmove(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) {
            router.back();
        }
    },
    reRenderList(_index) {
        index = _index;
        this.content = [];
        analyzeItem(this.content);
    },
    rotation(ref, value) {
        if (value) { crown.on(this, ref); }
        else { crown.off(this, ref); }
    },
    handleDelete(index) {
        deleteItem = index;
        this.rotation("list", false);
        this.confirmIf = true;
        this.confirmShow = true;
    },
    exitDialog() {
        deleteItem = -1;
        this.confirmShow = false;
        var that = this;
        setTimeout(function () { if (!that.confirmShow) { that.confirmIf = false; } }, 300);
        this.rotation("list", true);
    },
    confirmDelete() {
        var that = this;
        let then = () => {
            history.splice(deleteItem, 1);
            fs.rawApi.writeText({
                uri: working_uri + "/list.json",
                text: JSON.stringify(history)
            });
            that.exitDialog();
        }
        this.content.splice(deleteItem, 1);
        if (history[deleteItem][1][1] != undefined) {
            fs.rawApi.rmdir({
                uri: working_uri + "/" + history[deleteItem][1][0] + "/" + history[deleteItem][0],
                recursive: true,
                success: then
            });
        } else {
            fs.rawApi.delete({
                uri: working_uri + "/" + history[deleteItem][1][0] + "/" + history[deleteItem][0],
                success: then
            });
        }
    }
}
