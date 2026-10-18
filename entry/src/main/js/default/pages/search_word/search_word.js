import file from '@system.file';
import storage from '@system.storage';
import router from '../../common/router.js';
import common from '../../common/common.js';
import { KeepLight } from '../../common/Light.js';

let bundle_name = ''
let isAutoSearch = false
let historyCount = 30
let chineseCount = 12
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
        /* ★ 上限夹到 12：为了凑满 50 条会把 26 个 map 文件全扫一遍（500+ 块），
         *   真机根本等不起。12 条已经够用，凑满立刻返回。*/
        if (!(chineseCount > 0) || chineseCount > 12) { chineseCount = 12; }
    }
});
let searching_file = ""
let A_SCHEMA_V2 = "__WEICI_A_V2__"

let chineseSearchFileMap = "abcdefghijklmnopqrstuvwxyz";
/* ★ 中文反查总时限：全表扫描 500+ 块，真机不可能扫完。
 *   到点就带着已有结果收尾（有命中显示命中，没命中报空），绝不无限等。*/
let cnDeadline = 0;
let CN_TOTAL_MS = 18000;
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
                console.log('[LT] 查词:地图已加载 键数=' + Object.keys(dict_map || {}).length + ' 方向=' + that0.wantType + ' 词=' + that0.searchWord);
                setTimeout(function () {
                    that0.searchWordProcess();
                }, 5);
            };
            console.log('[LT] 查词:页面初始化 方向=' + this.wantType + ' 词=' + this.searchWord +
                ' 库=' + this.searchType + ' 词典路径=[' + internal_uri + ']');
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
        console.log('[LT] 查词:开始 方向=' + this.wantType);
        if (this.wantType == 'chinese') {
            this.resetChineseSearchState();
            chineseResult.words = this.searchWord;
            chineseResult.type = this.searchType;
            cnDeadline = (new Date()).getTime() + CN_TOTAL_MS;
            console.log('[LT] 查词:中文-准备目录 ' + this.searchType + '/' + this.searchWord + ' 总时限=' + CN_TOTAL_MS + 'ms');
            this.prepareChineseResultDir(() => {
                console.log('[LT] 查词:中文-目录就绪 首个文件=' + chineseSearchFileMap[chineseSearchFileIndex]);
                this.searchChineseWordProcess1();
            });
        } else if (this.wantType == 'english') {
            console.log('[LT] 查词:英文-开始');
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
        /* ★★★ 2026-10-18 换中文索引：
         *   原来遍历 26 个 map 文件 = 500+ 块，每块 2 次 readText ⇒ 上千次 I/O，
         *   真机根本扫不完（实测卡在 8/22、15/22）。
         *   现在：查询词首字码点 % 128 → 只读**一个桶**
         *        `internal://app/rawfile/cnidx/bNNN.bin`（最大 42KB ≈ 11 次 readText）
         *        → 桶内逐行 indexOf 匹配。
         *   桶行格式：`中文词|英文|词性|释义摘要`（由 tools 离线生成，见 memory）
         *   ⇒ I/O 从 ~1000 次降到 ~10 次，几百毫秒出结果。*/
        let q = String(this.searchWord || '');
        if (!q) { this.searchChineseResultNullFunc(); return; }
        let b = q.charCodeAt(0) % 128;
        let name = 'b' + ('00' + b).slice(-3) + '.bin';
        let uri = 'internal://app/rawfile/cnidx/' + name;
        console.log('[LT] 查词:中文-索引桶=' + name + ' 词=' + q);
        this.readNormalText(uri, (text) => {
            if (!text) {
                console.log('[LT] 查词:中文-桶读不到，按无结果处理');
                this.searchChineseResultNullFunc();
                return;
            }
            let lines = text.split("\n");
            let seen = {};
            let n = 0;
            for (let i = 0, len = lines.length; i < len; i++) {
                let ln = lines[i];
                if (!ln) continue;
                let p = ln.split("|");
                if (!p[0] || p[0].indexOf(q) === -1) continue;
                let en = p[1];
                if (!en || seen[en]) continue;
                seen[en] = 1;
                this.searchChineseAddResult({
                    words: en,
                    part: p[2] || '',
                    mean: p[3] || '',
                    ex: '',
                    tran: ''
                });
                n++;
                if (n >= chineseCount) break;
            }
            console.log('[LT] 查词:中文-索引命中 ' + n + ' 条');
            if (n === 0) { this.searchChineseResultNullFunc(); return; }
            this.searchChineseCompleted();
        });
    },
    chineseNextFile() {
        if (chineseSearchFileIndex != 25) {
            chineseSearchFileIndex++;
            console.log('[LT] 查词:中文-下一个文件 ' + chineseSearchFileMap[chineseSearchFileIndex]);
            this.readNormalText(internal_uri + searching_file + "_" + chineseSearchFileMap[chineseSearchFileIndex] + "_map.bin", (data) => {
                this.getDictMap(data);
                setTimeout(() => {
                    this.searchChineseWordProcess1();
                }, 5)
            });
        } else if (chineseCurrentCount == 0) {
            console.log('[LT] 查词:中文-全部扫完仍无结果');
            setTimeout(() => {
                this.searchChineseResultNullFunc();
            }, 5)
        } else {
            console.log('[LT] 查词:中文-最后一个文件收尾 命中=' + chineseCurrentCount);
            setTimeout(() => {
                this.searchChineseCompleted();
            }, 5)
        }
    },
    searchChineseWordProcess2(process_list, length, index) {
        if (cnDeadline && (new Date()).getTime() > cnDeadline) {
            console.log('[LT] 查词:中文-总时限到，强制收尾 已命中=' + chineseCurrentCount);
            this.searchChineseCompleted();
            return;
        }
        if (!process_list || !process_list[index]) {
            console.log('[LT] 查词:中文-块索引越界 ' + index + '/' + length + ' -> 下一个文件');
            this.chineseNextFile();
            return;
        }
        console.log('[LT] 查词:中文-扫描块 ' + (index + 1) + '/' + length + ' 已命中=' + chineseCurrentCount);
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
            console.log('[LT] 查词:中文-等待写入 待完成=' + chinesePendingWriteCount + '（3 秒后强制收尾）');
            if (!this._cnWaitTimer) {
                var thatW = this;
                this._cnWaitTimer = setTimeout(function () {
                    thatW._cnWaitTimer = null;
                    if (chineseWaitingForWrites) {
                        console.log('[LT] 查词:中文-等待写入超时，强制收尾 待完成=' + chinesePendingWriteCount);
                        chinesePendingWriteCount = 0;
                        chineseWaitingForWrites = false;
                        thatW.searchChineseCompleted();
                    }
                }, 3000);
            }
            return;
        }
        if (this._cnWaitTimer) { clearTimeout(this._cnWaitTimer); this._cnWaitTimer = null; }
        console.log('[LT] 查词:中文-完成 结果数=' + chineseResult.data.length);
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
        /* ★★★ 2026-10-18：原来靠 `file.get` 取文件长度再并发读。
         *   本工程实测 file.get 不可靠（可能不回调）⇒ 整条链卡死；
         *   并发 for 循环还会「最后一块先回来的话 temp 不完整」。
         *   改成**串行读到不满一屏为止**，每块 1.2s 超时兜底。
         *   map 都是纯 ASCII JSON（最大 1615 B），一次就读完。*/
        let temp = "";
        let pos = 0;
        let guard = 0;
        let finished = false;
        let finish = () => {
            if (finished) { return; }
            finished = true;
            callback(temp, param);
        };
        let step = () => {
            if (finished) { return; }
            if (guard > 40) { finish(); return; }
            guard++;
            let settled = false;
            let onChunk = (t) => {
                if (settled || finished) { return; }
                settled = true;
                temp += t;
                if (t.length < 4096) { finish(); return; }
                pos += 4096;
                setTimeout(step, 0);
            };
            try {
                file.readText({
                    uri: uri,
                    position: pos,
                    length: 4096,
                    success: (d) => { onChunk((d && d.text) || ""); },
                    fail: () => { console.log('[LT] 查词:普通读失败 pos=' + pos); onChunk(""); }
                });
            } catch (e) {
                onChunk("");
            }
            setTimeout(() => { onChunk(""); }, 1200);
        };
        step();
    },
    readDictText(uri, length, position, callback, param=undefined) {
        /* ★★★ 2026-10-18 修「卡在 8/22」：
         *   原实现是**串行链** `success → readPart(i+1)`，且没有 fail、没有超时。
         *   lite 上 readText 可能**既不 success 也不 fail** ⇒ 链在那一块直接断掉
         *   ⇒ 永远走不到 callback ⇒ 页面永久卡在「正在扫描块 8/22」（用户实测）。
         *   修法：① 挂 fail 分支 ② 每块 1.2s 超时兜底 ③ settled 守卫防重复回调
         *        ④ 最后一块长度改用「剩余字节数」（原来 %4096 == 0 时会读 0 字节）*/
        let read_count = Math.ceil(length / 4096);
        let temp = "";
        let finished = false;
        let finish = () => {
            if (finished) { return; }
            finished = true;
            callback(temp, param);
        };
        let readPart = (i) => {
            if (i >= read_count || finished) { finish(); return; }
            let remaining = length - (i * 4096);
            let ask = remaining > 4096 ? 4096 : remaining;
            if (ask <= 0) { ask = 4096; }
            let settled = false;
            let next = (txt) => {
                if (settled) { return; }
                if (finished) { return; }
                settled = true;
                temp += txt;
                readPart(i + 1);
            };
            try {
                file.readText({
                    uri: uri,
                    length: ask,
                    position: position + (i * 4096),
                    success: (data) => { next((data && data.text) || ""); },
                    fail: () => { console.log('[LT] 查词:中文-块读取失败 ' + i + '/' + read_count); next(""); }
                });
            } catch (e) {
                next("");
            }
            setTimeout(() => { next(""); }, 800);
        };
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
