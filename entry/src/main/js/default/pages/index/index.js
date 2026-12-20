import router from '../../common/router.js';
import app from '@system.app';
import file from '@system.file';
import storage from '@system.storage';
import common from '../../common/common.js';

export default {
    data: {},
    onInit() {
        /* ★ 2026-11-11：删掉 Device.getInfo 算 left/top —— 方屏 408 上它返回
         *   screenWidth=466（圆屏设计宽），(466-114)/2=176 ⇒ 图标偏右 28px。
         *   改由 HML 的 .center-box flex 居中，彻底与屏宽解耦。*/
        common.clean();
        storage.get({
            key: 'ScreenOffAlive',
            default: '1',
            success: function (data) {
                if (data == '1' && !app.setSwipeToDismiss) {
                    /* 兼容：模拟器/部分设备没有 screenOnVisible，别让它把启动页打崩 */
                    try {
                        app.screenOnVisible({
                            visible: true
                        })
                    } catch (e) {
                        console.log('[LT] 启动页:screenOnVisible 不可用');
                    }
                }
            }
        });
        this.checkDir("internal://app/history/a");
        this.checkDir("internal://app/history/b");
        this.checkDir("internal://app/wordbook/a");
        this.checkDir("internal://app/wordbook/b");
    },
    checkDir(uri) {
        /* 直接建（recursive 幂等），不再用 file.get 探测：
         *   file.get 在本工程实测不稳定，且部分运行环境根本不存在该接口，
         *   一抛异常整个启动页模块就挂掉（表现为 Error loading app）。*/
        try {
            file.mkdir({
                uri: uri,
                recursive: true,
                fail: function () {}
            });
        } catch (e) {
            console.log('[LT] 启动页:mkdir 失败 ' + uri);
        }
    },
    onswipe(e) {
        if (e.direction == 'right' && e.distance >= 150 && !this.isUpgrading) {
            app.terminate();
        }
    },
    readNormalText(uri, callback) {
        /* 按 4096 逐块读，读到不满一块为止；兼容回调形参，按 UTF-8 字节推进。
         * 首块显式 position:0 + length:4096（真机验证过的写法），失败降级 1024 → 不传 length；
         * 末块越界 fail 降级「只传 position」取剩余。*/
        let acc = '';
        let pos = 0;
        let guard = 0;
        const utf8Len = (t) => {
            let n = 0;
            for (let i = 0; i < t.length; i++) {
                const c = t.charCodeAt(i);
                n += (c < 0x80) ? 1 : (c < 0x800 ? 2 : ((c >= 0xD800 && c <= 0xDFFF) ? 2 : 3));
            }
            return n;
        };
        let step = (mode) => {
            if (guard++ > 64) { callback(acc || null); return; }
            var ropt = {
                uri: uri,
                success: (data) => {
                    let t = (data && data.text !== undefined) ? data.text : (data || '');
                    let n = utf8Len(t);
                    if (mode === 'bare') {
                        if (t && n < 4096) acc += t;
                        callback(acc || null); return;
                    }
                    let ask = mode === 'small' ? 1024 : 4096;
                    if (!t) {
                        if (mode === 'full') { step('small'); return; }
                        if (mode === 'small' || mode === 'chunk') { step('bare'); return; }
                        callback(pos === 0 ? null : acc); return;
                    }
                    acc += t;
                    if (n < ask) { callback(acc); return; }
                    pos += n;
                    step('chunk');
                },
                fail: () => {
                    if (mode === 'full') { step('small'); return; }
                    if (mode === 'small' || mode === 'chunk') { step('bare'); return; }
                    callback(pos === 0 ? null : acc);
                }
            };
            if (mode === 'full') { ropt.position = 0; ropt.length = 4096; }
            else if (mode === 'small') { ropt.position = 0; ropt.length = 1024; }
            else if (mode === 'chunk') { ropt.position = pos; ropt.length = 4096; }
            else if (pos > 0) { ropt.position = pos; }
            file.readText(ropt);
        };
        step('full');
    },
    upgradeHistory(callback1, callback2) {
        this.readNormalText("internal://app/history.json", (data) => {
            if (data == null) {
                callback1(callback2);
                return;
            }
            let history = JSON.parse(data).data;
            let write_list = [];
            for (let i = 0, len = history.length;i < len; i++) {
                if (history[i].search_word != undefined) {
                    write_list.push([history[i].search_word, (history[i].type + "C")]);
                    this.checkDir(`internal://app/history/${history[i].type}/${history[i].search_word}`);
                    let list_obj = {
                        words: history[i].search_word,
                        preview: history[i].preview_word,
                        type: history[i].type,
                        data: []
                    };
                    for (let a = 0, obj = history[i].raw_result, len = obj.length;a < len; a++) {
                        list_obj.data.push(obj[a].words);
                        this.writeFile(`internal://app/history/${history[i].type}/${history[i].search_word}/${obj[a].words}`, JSON.stringify(obj[a]));
                    }
                    this.writeFile(`internal://app/history/${history[i].type}/${history[i].search_word}/list.json`, JSON.stringify(list_obj));
                } else {
                    write_list.push([history[i].words, history[i].type]);
                    this.writeFile(`internal://app/history/${history[i].type}/${history[i].words}`, JSON.stringify(history[i]));
                }
            }
            this.writeFile("internal://app/history/list.json", JSON.stringify(write_list));
            file.delete({
                uri: "internal://app/history.json"
            });
            callback1(callback2);
        });
    },
    upgradeWordBook(callback) {
        this.readNormalText("internal://app/wordbook.json", (data) => {
            if (data == null) {
                callback();
                return;
            }
            let wordbook = JSON.parse(data).data;
            let write_list = [];
            for (let i = 0, len = wordbook.length;i < len; i++) {
                if (wordbook[i].words == undefined) break;
                write_list.push([wordbook[i].words, wordbook[i].type]);
                this.writeFile(`internal://app/wordbook/${wordbook[i].type}/${wordbook[i].words}`, JSON.stringify(wordbook[i]));
            }
            this.writeFile("internal://app/wordbook/list.json", JSON.stringify(write_list));
            file.delete({
                uri: "internal://app/wordbook.json"
            });
            callback();
        });
    },
    writeFile(uri, text, callback=undefined) {
        file.writeText({
            uri: uri,
            text: text,
            success: () => {
                if (callback != undefined) callback();
            }
        })
    },
    onShow() {
        setTimeout(() => {
            router.replace({
                uri: 'pages/home/home'
            });
        }, 350);
    }
}
