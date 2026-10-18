import file from '@system.file';
import storage from '@system.storage';
import router from '../../common/router.js';
import common from '../../common/common.js';
import { KeepLight } from '../../common/Light.js';

let bundle_name = ''
let isAutoSearch = false
let historyCount = 30
let chineseCount = 50
let chineseCurrentCount = 0
let chinesePendingWriteCount = 0
let chineseWaitingForWrites = false
let chineseResult = {
    words: "",
    preview: "",
    type: "",
    data: []
}
let internal_uri = ""
let dict_map = []
storage.get({
    key: 'bundle_name',
    success: (data) => {
        bundle_name = data
        internal_uri = 'internal://app/..\\..\\run\\' + bundle_name + '\\assets\\js\\default\\common\\dict\\';
    }
});
storage.get({
    key: 'AutoSearch',
    default: '1',
    success: (data) => {
        if (data == '0') {
            isAutoSearch = false
        } else {
            isAutoSearch = true
        }
    }
});
storage.get({
    key: 'historyCount',
    default: '30',
    success: (data) => {
        historyCount = Number(data);
    }
});
storage.get({
    key: 'chineseCount',
    default: '50',
    success: (data) => {
        chineseCount = Number(data);
    }
});
let searching_file = ""
let A_SCHEMA_V2 = "__WEICI_A_V2__"

let chineseSearchFileMap = "abcdefghijklmnopqrstuvwxyz";
let chineseSearchFileIndex = 0;

export default {
    data: {
        searchWord: "",
        searchType: "",
        wantType: "",
        isSearchAgain: false,
        moveY: -1,
        dict: {
            words: "",
            part: "",
            mean: "",
            ex: "",
            tran: ""
        }
    },
    onInit() {
        common.getParams(this, () => {
            /* ★ 螃蟹键盘回填兜底（2026-10-18）：
             *   键盘完成时只保证回填 targetKey（这里叫 kw），
             *   其余参数（searchType / wantType / moveY）若因 router params 注入失效而丢失，
             *   就用下面的默认值补齐 —— 否则 this.searchWord[0] 会直接抛错、页面黑屏。
             *   连词都没有 ⇒ 退回上一页（home），不硬跑。 */
            if (!this.searchWord && this.kw) { this.searchWord = this.kw; }
            if (!this.searchType) { this.searchType = 'a'; }
            /* ★ wantType 兜底：优先用入口传进来的；丢了就按内容自动判断 ——
             *   含 CJK 统一汉字 ⇒ chinese（中译英），否则 english（英译中）。 */
            if (!this.wantType) {
                var t0 = String(this.searchWord || '');
                var cjk0 = false;
                for (var ci = 0; ci < t0.length; ci++) {
                    var cc = t0.charCodeAt(ci);
                    if (cc >= 0x4e00 && cc <= 0x9fff) { cjk0 = true; break; }
                }
                this.wantType = cjk0 ? 'chinese' : 'english';
            }
            if (this.moveY === undefined) { this.moveY = -1; }
            if (!this.searchWord) {
                router.back();
                return;
            }
            KeepLight(true);
            if (this.wantType == "english") this.searchWord = this.searchWord.toLowerCase();
            searching_file = "dic_" + this.searchType;
            /* ★★★ 2026-10-18 修死锁：原来这里是
             *     readNormalText(map, getDictMap);
             *     setTimeout(() => searchWordProcess(), 5);
             *   readNormalText 是**异步**的，5ms 根本等不到 map 读完
             *   ⇒ dict_map 还是初始的 [] ⇒ process_list 为空
             *   ⇒ searchChineseWordProcess2 里 `process_list[0][0]` 直接抛错
             *   ⇒ 异常被 setTimeout 吞掉 ⇒ 页面永远卡在「正在查询」（中文 60s 无结果的真因）
             *   ⇒ 必须**在 map 读完的回调里**再开始搜索。*/
            var that0 = this;
            var afterMap = function (data) {
                that0.getDictMap(data);
                console.log('[LT] map loaded, keys=' + Object.keys(dict_map || {}).length + ' wantType=' + that0.wantType + ' word=' + that0.searchWord);
                setTimeout(function () {
                    that0.searchWordProcess();
                }, 5);
            };
            console.log('[LT] search_word onInit wantType=' + this.wantType + ' word=' + this.searchWord +
                ' searchType=' + this.searchType + ' internal_uri=[' + internal_uri + ']');
            if (this.wantType == "english") {
                this.readNormalText(internal_uri + searching_file + "_" + this.searchWord[0] + "_map.bin", afterMap);
            } else if (this.wantType == "chinese") {
                this.readNormalText(internal_uri + searching_file + "_" + chineseSearchFileMap[chineseSearchFileIndex] + "_map.bin", afterMap);
            } else {
                setTimeout(function () { that0.searchWordProcess(); }, 5);
            }
        });
    },
    onDestroy() {
        chineseResult = null;
        dict_map = null;
    },
    searchWordProcess() {
        console.log('[LT] searchWordProcess start wantType=' + this.wantType);
        if (this.wantType == 'chinese') {
            this.resetChineseSearchState();
            chineseResult.words = this.searchWord;
            chineseResult.type = this.searchType;
            console.log('[LT] cn:prepareDir ' + this.searchType + '/' + this.searchWord);
            this.prepareChineseResultDir(() => {
                console.log('[LT] cn:prepareDir done, firstFile=' + chineseSearchFileMap[chineseSearchFileIndex]);
                this.searchChineseWordProcess1();
            });
        } else if (this.wantType == 'english') {
            console.log('[LT] en:start');
            this.searchEnglishWordProcess1();
        }
    },
    prepareChineseResultDir(callback) {
        let analyzeUri = `internal://app/history/${this.searchType}/${this.searchWord}`;
        let makeDir = () => {
            file.mkdir({
                uri: analyzeUri,
                recursive: true,
                success: callback,
                fail: callback
            });
        };
        this.checkFileExist(analyzeUri, (isExist) => {
            if (isExist) {
                file.rmdir({
                    uri: analyzeUri,
                    recursive: true,
                    success: makeDir,
                    fail: makeDir
                });
            } else {
                makeDir();
            }
        });
    },
    searchEnglishWordProcess1(index=0) {
        // 首次进入时构建组键序列：优先 getSecondLetter 组（常规词快速命中），再兜底遍历其余组
        // （连字符词如 X-ray/T-shirt 被 map 生成器归入 'a' 组，输入变体 xray/tshirt 的组键不同，必须兜底遍历）
        if (this.searchGroupKeys === undefined) {
            let first = this.getSecondLetter(this.searchWord);
            let keys = [first];
            let all = Object.keys(dict_map);
            for (let i = 0, len = all.length; i < len; i++) {
                if (all[i] !== first) keys.push(all[i]);
            }
            this.searchGroupKeys = keys;
        }
        let keys = this.searchGroupKeys;
        if (index >= keys.length) {
            setTimeout(() => {
                this.searchEnglishResultNullFunc();
            }, 5);
            return;
        }
        let second = keys[index];
        let map_index;
        try {
            map_index = dict_map[second][0];
        } catch (e) {
            map_index = undefined;
        }
        if (map_index === undefined) {
            setTimeout(() => {
                this.searchEnglishWordProcess1(index + 1);
            }, 5);
            return;
        }
        let uri = internal_uri + searching_file + ".bin";
        let length = map_index[0];
        let position = map_index[1];
        setTimeout(() => {
            this.readDictText(uri, length, position, this.searchEnglishWordProcess2, index);
        }, 5);
    },
    // 归一化：小写 + 去连字符/撇号/空格，用于大小写与连字符变体互相匹配（xray <-> X-ray <-> x-ray）
    normalizeForMatch(str) {
        let s = String(str).toLowerCase();
        let out = "";
        for (let i = 0, len = s.length; i < len; i++) {
            let c = s[i];
            if (c !== "-" && c !== "'" && c !== " " && c !== "　") {
                out += c;
            }
        }
        return out;
    },
    // 归一化精确查找词条字段，找不到返回 -1
    findWordIndex(dict, word) {
        let norm = this.normalizeForMatch(word);
        for (let i = 0, len = dict.length; i < len; i++) {
            if (dict[i] !== undefined && this.normalizeForMatch(dict[i]) === norm) {
                return i;
            }
        }
        return -1;
    },
    searchEnglishWordProcess2(data, index) {
        let dict = data.split("|")
        let word_find_index = this.findWordIndex(dict, this.searchWord)
        if (word_find_index == -1) {
            this.searchEnglishWordProcess1(index + 1);
            return;
        }
        var obj
        if (this.searchType == "a") {
            obj = this.getDictAObject(dict, word_find_index);
            this.searchEnglishCompleted(obj);
            return;
        } else if (this.searchType == "b") {
            obj = {
                words: dict[word_find_index],
                part: "",
                mean: dict[word_find_index+1],
                type: "b"
            }
            // 收集该词后面紧随的关联短语（如 due 后的 due to）
            obj.related = this.collectRelatedPhrases(dict, word_find_index + 2, this.searchWord);
            this.searchEnglishCompleted(obj);
            return;
        }
    },
    searchEnglishCompleted(obj) {
        this.dict = obj;
        setTimeout(() => {
            this.recordIntoHistory(obj, () => {
                KeepLight(false);
                common.writeMultiParams({
                    result: obj,
                    searchType: this.searchType,
                    moveY: this.moveY
                }, () => {
                    router.replace({
                        uri: 'pages/show_word/show_word'
                    });
                });
            });
        }, 100);
    },
    searchEnglishResultNullFunc() {
        let replace_null = () => {
            common.writeMultiParams({
                result: null,
                moveY: this.moveY
            }, () => {
                router.replace({
                    uri: 'pages/show_word/show_word'
                });
                KeepLight(false);
            });
        }
        if (!this.isSearchFromKeyboard()) {
            replace_null();
        } else if (isAutoSearch && !this.isSearchAgain) {
            // 同页面内切换到另一词库重搜，避免 router.replace 重建页面与残留回调竞争导致崩溃
            this.isSearchAgain = true;
            this.searchType = this.searchType === "a" ? "b" : "a";
            searching_file = "dic_" + this.searchType;
            this.searchGroupKeys = undefined;   // 重置组键序列，用新词库 map 重新构建
            this.readNormalText(internal_uri + searching_file + "_" + this.searchWord[0] + "_map.bin", (data) => {
                this.getDictMap(data);
                setTimeout(() => {
                    this.searchEnglishWordProcess1();
                }, 5)
            });
        } else {
            replace_null();
        }
    },
    searchChineseWordProcess1() {
        let process_list = this.objectGetValues(dict_map);
        process_list = [].concat.apply([], process_list);
        console.log('[LT] cn:p1 file=' + chineseSearchFileMap[chineseSearchFileIndex] + ' blocks=' + process_list.length);
        if (!process_list.length) {
            /* ★ 空表兜底：别再往下一层传，否则 process_list[0][0] 直接抛错、异常被吞、永久卡死 */
            console.log('[LT] cn:p1 empty blocks, skip to next file');
            this.chineseNextFile();
            return;
        }
        this.searchChineseWordProcess2(process_list, process_list.length, 0);
    },
    chineseNextFile() {
        if (chineseSearchFileIndex != 25) {
            chineseSearchFileIndex++;
            console.log('[LT] cn:nextFile ' + chineseSearchFileMap[chineseSearchFileIndex]);
            this.readNormalText(internal_uri + searching_file + "_" + chineseSearchFileMap[chineseSearchFileIndex] + "_map.bin", (data) => {
                this.getDictMap(data);
                setTimeout(() => {
                    this.searchChineseWordProcess1();
                }, 5)
            });
        } else if (chineseCurrentCount == 0) {
            console.log('[LT] cn:null (no hit after all files)');
            setTimeout(() => {
                this.searchChineseResultNullFunc();
            }, 5)
        } else {
            console.log('[LT] cn:done at last file, count=' + chineseCurrentCount);
            setTimeout(() => {
                this.searchChineseCompleted();
            }, 5)
        }
    },
    searchChineseWordProcess2(process_list, length, index) {
        if (!process_list || !process_list[index]) {
            console.log('[LT] cn:p2 bad index ' + index + '/' + length + ' → nextFile');
            this.chineseNextFile();
            return;
        }
        console.log('[LT] cn:p2 block ' + (index + 1) + '/' + length + ' hits=' + chineseCurrentCount);
        this.readDictText(internal_uri + searching_file + ".bin", process_list[index][0], process_list[index][1], this.searchChineseWordProcess3, {
            process_list: process_list, length: length, index: index
        });
    },
    searchChineseWordProcess3(data, param) {
        if (data.indexOf(this.searchWord) != -1) {
            let dict = data.split("|")
            for (let i = 0, len = dict.length; i < len;) {
                let add_count = this.getDictFieldCount(dict, i);
                let result = this.recordMeanContains(dict, i, this.searchWord)
                if (chineseCurrentCount > chineseCount - 1) {
                    setTimeout(() => {
                        this.searchChineseCompleted();
                    }, 5)
                    return;
                } else if (result) {
                    var obj
                    if (this.searchType == "a") {
                        obj = this.getDictAObject(dict, i);
                    } else if (this.searchType == "b") {
                        obj = {
                            words: dict[i],
                            part: "",
                            mean: dict[i+1],
                        }
                    }
                    this.searchChineseAddResult(obj);
                }
                i += add_count;
                if (i >= len) {
                    break;
                }
            }
        }
        if (param.length - 1 == param.index) {
            /* 本文件所有块扫完了 ⇒ 统一交给 chineseNextFile（切下一个首字母 / 收尾）*/
            this.chineseNextFile();
        } else {
            setTimeout(() => {
                this.searchChineseWordProcess2(param.process_list, param.length, param.index + 1);
            }, 5)
        }
    },
    searchChineseCompleted() {
        /* ★★★ 2026-10-18 防死锁：原来只要 pendingWriteCount > 0 就 return，
         *   等所有 file.writeText 回调。但 lite 上 writeText 可能**既不 success 也不 fail**
         *   ⇒ count 永不归零 ⇒ 永远等不到结果（中文 60s 无结果的第二个真因）。
         *   ⇒ 等待超过 3 秒就强制收尾。*/
        if (chinesePendingWriteCount > 0) {
            chineseWaitingForWrites = true;
            console.log('[LT] cn:waitWrites pending=' + chinesePendingWriteCount + ' (3s 强制收尾)');
            if (!this._cnWaitTimer) {
                var thatW = this;
                this._cnWaitTimer = setTimeout(function () {
                    thatW._cnWaitTimer = null;
                    if (chineseWaitingForWrites) {
                        console.log('[LT] cn:waitWrites timeout, force done. pending=' + chinesePendingWriteCount);
                        chinesePendingWriteCount = 0;
                        chineseWaitingForWrites = false;
                        thatW.searchChineseCompleted();
                    }
                }, 3000);
            }
            return;
        }
        if (this._cnWaitTimer) { clearTimeout(this._cnWaitTimer); this._cnWaitTimer = null; }
        console.log('[LT] cn:completed count=' + chineseResult.data.length);
        if (chineseResult.data.length == 0) {
            this.searchChineseResultNullFunc();
            return;
        }
        var preview_word = chineseResult.data[0]
        for (let i = 1, len = chineseResult.data.length;i < (len < 6 ? len : 6); i++) {
            preview_word = preview_word + ', ' + chineseResult.data[i]
        }
        chineseResult.preview = preview_word;
        this.recordIntoChineseHistory(() => {
            common.writeMultiParams({
                result: chineseResult,
                searchType: this.searchType,
                moveY: this.moveY,
                chineseWord: this.searchWord
            }, () => {
                router.replace({
                    uri: 'pages/show_word/show_word'
                });
            });
            KeepLight(false);
        });
    },
    searchChineseAddResult(obj) {
        let analyzeUri = `internal://app/history/${this.searchType}/${this.searchWord}`;
        let word = obj.words;
        chinesePendingWriteCount++;
        /* ★ 写入单次兜底：lite 的 writeText 可能两个回调都不来 ⇒ pending 永不归零 ⇒ 永久卡死。
         *   每个写入 2 秒没动静就当作完成（一次有效，success/fail/超时 只认第一个）。*/
        let settled = false;
        let onceDone = () => {
            if (settled) { return; }
            settled = true;
            this.finishChineseResultWrite();
        };
        try {
            file.writeText({
                uri: analyzeUri + "/" + obj.words,
                text: JSON.stringify(obj),
                success: () => { onceDone(); },
                fail: () => {
                    for (let i = 0, len = chineseResult.data.length; i < len; i++) {
                        if (chineseResult.data[i] == word) {
                            chineseResult.data.splice(i, 1);
                            chineseCurrentCount--;
                            break;
                        }
                    }
                    onceDone();
                }
            });
        } catch (e) { onceDone(); }
        setTimeout(onceDone, 2000);
        chineseCurrentCount++;
        chineseResult.data.push(obj.words);
    },
    finishChineseResultWrite() {
        chinesePendingWriteCount--;
        if (chinesePendingWriteCount < 0) chinesePendingWriteCount = 0;
        if (chineseWaitingForWrites && chinesePendingWriteCount == 0) {
            chineseWaitingForWrites = false;
            this.searchChineseCompleted();
        }
    },
    searchChineseResultNullFunc() {
        let replace_null = () => {
            common.writeMultiParams({
                result: null,
                moveY: this.moveY
            }, () => {
                router.replace({
                    uri: 'pages/show_word/show_word'
                });
            });
            KeepLight(false);
        }
        if (!this.isSearchFromKeyboard()) {
            replace_null();
        } else if (isAutoSearch && !this.isSearchAgain) {
            common.writeMultiParams({
                searchWord: this.searchWord,
                searchType: this.searchType === "a" ? "b" : "a",
                wantType: 'chinese',
                moveY: this.moveY,
                isSearchAgain: true
            }, () => {
                router.replace({
                    uri: "pages/search_word/search_word"
                });
            });
        } else {
            replace_null();
        }
    },
    isSearchFromKeyboard() {
        let lastUri = router.getLastUri();
        return lastUri == "pages/search_keyboard/english/english";
    },
    resetChineseSearchState() {
        chineseCurrentCount = 0;
        chinesePendingWriteCount = 0;
        chineseWaitingForWrites = false;
        chineseSearchFileIndex = 0;
        chineseResult = {
            words: "",
            preview: "",
            type: "",
            data: []
        };
    },
    recordIntoHistory(obj, callback) {
        let history_path = "internal://app/history";
        let write_uri = history_path + "/" + this.searchType + "/" + obj.words;
        let history = [];
        let write_data = [obj.words, this.searchType];
        let write_history = () => {
            file.writeText({
                uri: write_uri,
                text: JSON.stringify(obj)
            });
        }
        let write_history_list = () => {
            file.writeText({
                uri: history_path + "/list.json",
                text: JSON.stringify(history)
            });
        }
        file.readText({
            uri: history_path + "/list.json",
            length: 4096,
            success: (data) => {
                history = JSON.parse(data.text);
                for (let i = 0, len = history.length;i < len; i++) {
                    if (history[i][0] == obj.words && history[i][1] == this.searchType) {
                        history.splice(i, 1);
                        break;
                    }
                }
                history.unshift(write_data);
                if (history.length > historyCount) {
                    if (history[history.length - 1][1][1] == undefined) this.deleteFile(`${history_path}/${history[history.length - 1][1][0]}/${history[history.length - 1][0]}`);
                    else this.deleteDir(`${history_path}/${history[history.length - 1][1][0]}/${history[history.length - 1][0]}`)
                    history.splice(history.length - 1, 1);
                }
                write_history();
                write_history_list();
            },
            fail: (_data, code) => {
                if (code == 301) {
                    history.unshift(write_data);
                    write_history();
                    write_history_list();
                }
            }
        });
        callback();
    },
    recordIntoChineseHistory(callback) {
        let history_path = "internal://app/history";
        let write_path = `${history_path}/${this.searchType}/${this.searchWord}/list.json`;
        let history = [];
        let searchType = this.searchType + "C";
        let write_data = [chineseResult.words, searchType];
        let write_history = () => {
            file.writeText({
                uri: write_path,
                text: JSON.stringify(chineseResult)
            });
        }
        let write_history_list = () => {
            file.writeText({
                uri: history_path + "/list.json",
                text: JSON.stringify(history)
            });
        }
        file.readText({
            uri: history_path + "/list.json",
            length: 4096,
            success: (data) => {
                history = JSON.parse(data.text);
                for (let i = 0, len = history.length;i < len; i++) {
                    if (history[i][0] == chineseResult.words && history[i][1] == searchType) {
                        history.splice(i, 1);
                        break;
                    }
                }
                history.unshift(write_data);
                if (history.length > historyCount) {
                    if (history[history.length - 1][1][1] == undefined) this.deleteFile(`${history_path}/${history[history.length - 1][1][0]}/${history[history.length - 1][0]}`);
                    else this.deleteDir(`${history_path}/${history[history.length - 1][1][0]}/${history[history.length - 1][0]}`)
                    history.splice(history.length - 1, 1);
                }
                write_history();
                write_history_list();
            },
            fail: (_data, code) => {
                if (code == 301) {
                    history.unshift(write_data);
                    write_history();
                    write_history_list();
                }
            }
        });
        callback();
    },
    cleanData() {
        dict_map = null;
    },
    getDictMap(data) {
        dict_map = JSON.parse(data)
    },
    checkFileExist(uri, callback) {
        file.get({
            uri: uri,
            success: () => {
                callback(true);
            },
            fail: () => {
                callback(false);
            }
        });
    },
    readNormalText(uri, callback, failCallback, param=undefined) {
        file.get({
            uri: uri,
            success: (data) => {
                let length = data.length
                let read_count = Math.ceil(length / 4096)
                let temp = ""
                for (let i = 0;i < read_count; i++) {
                    file.readText({
                        uri: uri,
                        position: i * 4096,
                        length: 4096,
                        success: (data) => {
                            temp += data.text
                            if (i + 1 === read_count) {
                                callback(temp, param);
                                temp = null;
                            }
                        }
                    })
                }
            },
            fail: (data, code) => {
                failCallback({
                    data: data, code: code
                }, param);
            }
        })
    },
    readDictText(uri, length, position, callback, param=undefined) {
        let read_count = Math.ceil(length / 4096);
        let last_length = length % 4096
        let temp = ""
        let readPart = (i) => {
            if (i >= read_count) {
                callback(temp, param);
                temp = null;
                return;
            }
            file.readText({
                uri: uri,
                length: i === (read_count - 1) ? (last_length === 0 ? 4096 : last_length) : 4096,
                position: position + (i * 4096),
                success: (data) => {
                    temp += data.text
                    readPart(i + 1);
                }
            })
        }
        readPart(0);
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
    getSecondLetter(str) {
        var second_letter
        second_letter = String(str[1])
        if (!isNaN(Number(str[1]))) {
            second_letter = 'a'
        }
        if (str[1] == undefined) {
            second_letter = "a"
        }
        return second_letter
    },
    getDictFieldCount(dict, index) {
        if (this.searchType === "a") {
            return dict[index + 1] === A_SCHEMA_V2 ? 9 : 5;
        }
        return 2;
    },
    recordMeanContains(dict, index, word) {
        let meanIndex = index + 1;
        if (this.searchType === "a") {
            meanIndex = dict[index + 1] === A_SCHEMA_V2 ? index + 5 : index + 2;
        }
        return dict[meanIndex] != undefined && dict[meanIndex].indexOf(word) != -1;
    },
    getDictAObject(dict, index) {
        if (dict[index + 1] === A_SCHEMA_V2) {
            return {
                words: dict[index],
                part: dict[index + 2],
                phonetic: dict[index + 3],
                frequency: dict[index + 4],
                mean: dict[index + 5],
                ex: dict[index + 6],
                tran: dict[index + 7],
                extra: dict[index + 8],
                type: "a"
            }
        }
        return {
            words: dict[index],
            part: dict[index + 1],
            phonetic: "",
            frequency: "",
            mean: dict[index + 2],
            ex: dict[index + 3],
            tran: dict[index + 4],
            extra: "",
            type: "a"
        }
    },
    // 收集 B 库中紧跟在该词后面的关联短语条目（词条格式为 词|释义，词以 查询词+空格/撇号 开头）
    collectRelatedPhrases(dict, start, word) {
        var rel = [];
        var w0 = String(word).toLowerCase();
        var prefix1 = w0 + " ";
        var prefix2 = w0 + "'";
        var i = start;
        while (i < dict.length) {
            var w = dict[i];
            if (w === undefined) break;
            var lw = String(w).toLowerCase();
            if (lw.indexOf(prefix1) === 0 || lw.indexOf(prefix2) === 0) {
                rel.push({ words: w, mean: dict[i + 1] !== undefined ? dict[i + 1] : "" });
                i += 2;
                if (rel.length >= 6) break;   // 限制数量，避免文本过长
            } else {
                break;
            }
        }
        return rel;
    },
    objectGetValues(data) {
        let keys = Object.keys(data)
        let buffer = []
        for (let i = 0, len = keys.length;i < len; i++) {
            buffer.push(data[keys[i]])
        }
        return buffer;
    }
}
