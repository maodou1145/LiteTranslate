/*
 * search_word —— 查词执行页（2026-11-08 改用 devdemo 的 lookupDictV5 引擎）
 *
 * ★ 相对旧版（dic_a/dic_b + 52 个 map + bundleName 路径探测）的变化：
 *   - 英→中：rawfile/dictv5/en 的 V5 索引树（common/dictv5.js），一次查询 ≈ 词长次 I/O
 *   - 键统一归一化 ⇒ xray / X-ray / x ray 同一词条，不再需要「组键兜底遍历」
 *   - A/B 两库在生成时合并 ⇒ 不再切库重搜、不再读 map、不再探测 bundleName
 *   - 中→英：rawfile/dictv5/cn 反查树（与英文同构，2026-12-20 重做：A 库 + ECDICT 常用词/精选短语）
 *
 * ★ 结果对象结构保持不变（show_word / wordbook / history 都依赖它）：
 *   单词 { words, part, phonetic, frequency, mean, ex, tran, extra, type, related }
 *   中文 { words, preview, type, data:[英文词...] }，且每个候选词写入
 *        internal://app/history/<type>/<中文词>/<英文词>（JSON）
 *
 * ⚠️ 全文件禁止正则字面量（jerry-snapshot 不支持 Regexp ⇒ 不产 .bc ⇒ 真机黑屏）
 */
import file from '@system.file';
import storage from '@system.storage';
import router from '../../common/router.js';
import common from '../../common/common.js';
import { KeepLight } from '../../common/Light.js';
import dictv5 from '../../common/dictv5.js';

var DICT_EN_URI = 'internal://app/rawfile/dictv5/en';
/* ★ 2026-11-14：扩展词库 B（ECDICT 5 万常用词，A 查不到时自动兜底）*/
var DICT_EN_B_URI = 'internal://app/rawfile/dictv5/en_b';
/* 中文反查树（与英文同构，键 = <桶字符><中文前缀>）
 * ★ 2026-12-20 重做：tools/gen_dict_cn.py 生成，数据在 rawfile/dictv5/cn。*/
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
        /* 上限 12：一次桶扫描能稳定给出的条数；设置页的候选范围已同步为 4~12 */
        if (!(chineseCount > 0)) { chineseCount = 8; }
        if (chineseCount > 12) { chineseCount = 12; }
    }
});

/* UTF-8 字节长度：readText 的 position/length 按字节算，不能用 t.length 判断读满 */
function utf8Len(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c < 0x80) { n += 1; }
        else if (c < 0x800) { n += 2; }
        else if (c >= 0xD800 && c <= 0xDFFF) { n += 2; }
        else { n += 3; }
    }
    return n;
}

/* 文件名安全化：桶里的英文词可能带 '/'（如 browse Taobao / TikTok），
 * 直接当路径会把文件写到子目录里 ⇒ 统一换成 '_'（纯手写，lite 禁正则字面量）*/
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

/* ★ 2026-12-20：中文候选列表要显示中文释义预览（show_word.loadMultiBatch 读 stub 的 mean）。
 *   不在 cn 树里重复存释义（会把 2MB 前缀树吹到 6MB+），改为候选词查本地 en/en_b 取 mean，
 *   清洗（去 [音标]/括号注释、换行转；、收掉开头标点）后写进候选 stub 文件。
 *   ⚠️ 只针对候选英文词（≤8 个）查，带模块级缓存；每个都挂 2.5s 兜底不拖住结果页。*/
var cnPreviewCache = {};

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
    /* 压缩连续空格 */
    var compact = '';
    for (var j = 0; j < out.length; j++) {
        var ch = out.charAt(j);
        if (ch === ' ' || ch === '\u3000') {
            if (compact && compact.charAt(compact.length - 1) !== ' ') { compact += ' '; }
        } else {
            compact += ch;
        }
    }
    /* 去首尾空白和常见标点（& 来自 A 库 [C] & [U] 语法标记） */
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
        /* ★ 键盘 finish 用 Router.replace({params:{kw: text}}) 回填。
         *   lite 的 params 只对**已声明的 data 字段**可靠生效，没声明就会丢
         *   ⇒ searchWord 为空、走 router.back()，表现就是「输入完什么也查不到」。*/
        kw: '',
        searchWord: '',
        searchType: '',
        wantType: '',
        isSearchAgain: false,
        moveY: -1,
        dict: { words: '', part: '', mean: '', ex: '', tran: '' }
    },

    onInit() {
        /* 每次进页面刷一次扩展库开关（模块级变量只在 bundle 首次加载时读过 storage）*/
        storage.get({
            key: 'ExtDict',
            default: '1',
            success: function (data) { useExtDict = (data !== '0'); }
        });
        common.getParams(this, () => {
            /* 键盘回填兜底：只保证 kw，其余参数可能丢 */
            if (!this.searchWord && this.kw) { this.searchWord = this.kw; }
            if (!this.searchType) { this.searchType = 'a'; }
            /* ★ 2026-11-14：**一律按内容判方向**，不再信入口传的 wantType。
             *   键盘默认是英文模式，用户切到拼音打汉字后 wantType 仍是 english
             *   ⇒ 以前中文会被丢进 V5 英文树，必然 miss（中文查词"没反应"的真因）。*/
            var t0 = String(this.searchWord || '');
            var cjk0 = false;
            for (var ci = 0; ci < t0.length; ci++) {
                var cc = t0.charCodeAt(ci);
                if (cc >= 0x4e00 && cc <= 0x9fff) { cjk0 = true; break; }
            }
            this.wantType = cjk0 ? 'chinese' : 'english';
            if (this.moveY === undefined) { this.moveY = -1; }
            if (!this.searchWord) { router.back(); return; }

            KeepLight(true);
            if (this.wantType === 'english') { this.searchWord = this.searchWord.toLowerCase(); }
            console.log('[LT] 查词:V5 方向=' + this.wantType + ' 词=' + this.searchWord +
                ' 库=' + this.searchType);
            var that0 = this;
            setTimeout(function () { that0.searchWordProcess(); }, 5);
        });
    },

    onDestroy() {
        chineseResult = { words: '', preview: '', type: '', data: [] };
    },

    searchWordProcess() {
        if (this.wantType === 'chinese') {
            this.resetChineseSearchState();
            chineseResult.words = this.searchWord;
            chineseResult.type = this.searchType;
            console.log('[LT] 查词:中文-准备目录 ' + this.searchType + '/' + this.searchWord);
            var that = this;
            this.prepareChineseResultDir(function () { that.searchChineseFromIndex(); });
        } else {
            this.searchEnglishV5();
        }
    },

    /* ---------------- 英 → 中：V5 索引树 ---------------- */
    searchEnglishV5() {
        var that = this;
        var settled = false;
        var finish = function (value) {
            if (settled) { return; }
            settled = true;
            if (that._v5Timer) { clearTimeout(that._v5Timer); that._v5Timer = null; }
            if (!value) {
                console.log('[LT] 查词:V5 未命中 词=' + that.searchWord);
                that.searchEnglishResultNullFunc();
                return;
            }
            var obj = dictv5.parseEntry(value);
            if (!obj) { that.searchEnglishResultNullFunc(); return; }
            console.log('[LT] 查词:V5 命中 词=' + obj.words + ' 类型=' + obj.type +
                ' 关联=' + (obj.related ? obj.related.length : 0));
            that.searchEnglishCompleted(obj);
        };
        /* 引擎内部有 8s 总超时，这里再挂 12s 保底（防 import/回调彻底失效） */
        this._v5Timer = setTimeout(function () { finish(null); }, 12000);
        try {
            /* A 库没精确命中 ⇒ 若开了扩展词库就去 B 库再查一次 */
            var tryExt = function () {
                if (!useExtDict) { finish(null); return; }
                dictv5.lookup(DICT_EN_B_URI, that.searchWord, function (m2, k2, v2) {
                    if (m2 && v2) {
                        console.log('[LT] 查词:扩展库B 命中 词=' + that.searchWord);
                        finish(v2);
                    } else {
                        finish(null);
                    }
                });
            };
            dictv5.lookup(DICT_EN_URI, this.searchWord, function (matched, key, value) {
                /* ★ 2026-11-14：只有**精确命中**才算结果。
                 *   V5 找不到完整键时会回退到「最长前缀」词条 ⇒ 搜 apple tree 会拿到 apple。
                 *   实测就是这个坑，必须卡 matched。*/
                if (matched && value) {
                    finish(value);
                } else {
                    console.log('[LT] 查词:主库未精确命中 词=' + that.searchWord + ' 前缀=[' + key + '] → 试 B 库');
                    tryExt();
                }
            });
        } catch (e) {
            console.log('[LT] 查词:V5 异常 ' + e);
            finish(null);
        }
    },

    searchEnglishCompleted(obj) {
        this.dict = obj;
        var that = this;
        setTimeout(function () {
            that.recordIntoHistory(obj, function () {
                KeepLight(false);
                common.writeMultiParams({
                    result: obj,
                    searchType: that.searchType,
                    moveY: that.moveY
                }, function () {
                    router.replace({ uri: 'pages/show_word/show_word' });
                });
            });
        }, 100);
    },

    searchEnglishResultNullFunc() {
        /* A/B 两库已在生成时合并，不再切库重搜 */
        var that = this;
        common.writeMultiParams({
            result: null,
            moveY: this.moveY
        }, function () {
            router.replace({ uri: 'pages/show_word/show_word' });
            KeepLight(false);
        });
    },

    /* ---------------- 中 → 英：V5 中文反查树 ---------------- */
    /* ★ 2026-11-14：这里原来用 file.get 判存在 + rmdir + mkdir 三段串行。
     *   本工程实测 **file.get 经常不回调**（记忆里的老坑）⇒ 整条中文查词链卡死在这里，
     *   表现就是「中文反查没反应」。改成直接 mkdir（recursive 幂等）+ 超时兜底。*/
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

    /* ★ 2026-11-14：中文反查改成和英文**同一套 V5 索引树**（rawfile/dictv5/cn）。
     *   原来读 cnidx 桶要自己分块 + 逐行 indexOf，踩了 file.get 不回调、
     *   4096 字节切在汉字中间一堆坑；换成 V5 后复用已验证的 lookup，键 = <桶字符><中文>。
     *   值是英文词列表（'|' 分隔），点候选时再用英文树查完整词条。
     *   ★ 2026-12-20：必须 matched（查询是某个中文词条的前缀）才认，
     *     否则 V5 的最长前缀回退会让「高考」命中「高」→ high/tall 这种无关结果。*/
    searchChineseFromIndex() {
        var that = this;
        var q = String(this.searchWord || '');
        if (!q) { this.searchChineseResultNullFunc(); return; }
        console.log('[LT] 查词:中文-V5 词=' + q);
        dictv5.lookupCn(DICT_CN_URI, q, function (matched, key, value) {
            if (!matched || !value) {
                console.log('[LT] 查词:中文-未命中 词=' + q + ' key=' + key);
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
            console.log('[LT] 查词:中文-命中 ' + n + ' 条 键=' + key);
            if (n === 0) { that.searchChineseResultNullFunc(); return; }
            /* 并发取候选词的中文释义预览；全部回来（或各自 2.5s 兜底）后按原顺序落盘 */
            var previews = [];
            var pending = n;
            var onPreview = function (idx, pv) {
                previews[idx] = pv || '';
                pending--;
                if (pending === 0) {
                    for (var k = 0; k < cands.length; k++) {
                        that.searchChineseAddResult({
                            words: cands[k], part: '', mean: previews[k],
                            ex: '', tran: ''
                        });
                    }
                    that.searchChineseCompleted();
                }
            };
            for (var j = 0; j < n; j++) {
                (function (idx) {
                    lookupPreview(cands[idx], function (pv) { onPreview(idx, pv); });
                })(j);
            }
        });
    },

    searchChineseCompleted() {
        /* 防死锁：writeText 可能两个回调都不来，3 秒后强制收尾 */
        var that = this;
        if (chinesePendingWriteCount > 0) {
            chineseWaitingForWrites = true;
            console.log('[LT] 查词:中文-等待写入 待完成=' + chinesePendingWriteCount);
            if (!this._cnWaitTimer) {
                this._cnWaitTimer = setTimeout(function () {
                    that._cnWaitTimer = null;
                    if (chineseWaitingForWrites) {
                        console.log('[LT] 查词:中文-等待写入超时，强制收尾');
                        chinesePendingWriteCount = 0;
                        chineseWaitingForWrites = false;
                        that.searchChineseCompleted();
                    }
                }, 3000);
            }
            return;
        }
        if (this._cnWaitTimer) { clearTimeout(this._cnWaitTimer); this._cnWaitTimer = null; }
        console.log('[LT] 查词:中文-完成 结果数=' + chineseResult.data.length);
        if (chineseResult.data.length === 0) { this.searchChineseResultNullFunc(); return; }
        var preview = chineseResult.data[0];
        for (var i = 1; i < chineseResult.data.length && i < 6; i++) {
            preview = preview + ', ' + chineseResult.data[i];
        }
        chineseResult.preview = preview;
        this.recordIntoChineseHistory(function () {
            common.writeMultiParams({
                result: chineseResult,
                searchType: that.searchType,
                moveY: that.moveY,
                chineseWord: that.searchWord
            }, function () {
                router.replace({ uri: 'pages/show_word/show_word' });
            });
            KeepLight(false);
        });
    },

    searchChineseAddResult(obj) {
        var that = this;
        var analyzeUri = 'internal://app/history/' + this.searchType + '/' + safeName(this.searchWord);
        var word = obj.words;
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
                fail: function () {
                    for (var i = 0; i < chineseResult.data.length; i++) {
                        if (chineseResult.data[i] === word) {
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
        if (chinesePendingWriteCount < 0) { chinesePendingWriteCount = 0; }
        if (chineseWaitingForWrites && chinesePendingWriteCount === 0) {
            chineseWaitingForWrites = false;
            this.searchChineseCompleted();
        }
    },

    searchChineseResultNullFunc() {
        var that = this;
        common.writeMultiParams({
            result: null,
            moveY: this.moveY
        }, function () {
            router.replace({ uri: 'pages/show_word/show_word' });
            KeepLight(false);
        });
    },

    resetChineseSearchState() {
        chineseCurrentCount = 0;
        chinesePendingWriteCount = 0;
        chineseWaitingForWrites = false;
        chineseResult = { words: '', preview: '', type: '', data: [] };
    },

    /* ---------------- 历史记录 ---------------- */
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
            /* 真机对 length > 文件大小 会 fail，别写死 4096 */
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
            /* 真机对 length > 文件大小 会 fail，别写死 4096 */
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

    /* ---------------- 文件工具 ---------------- */
    /* 串行分块读：按 UTF-8 字节推进，★ 判「读满」必须用字节长度而不是 t.length */
    readNormalText(uri, callback) {
        var temp = '';
        var pos = 0;
        var guard = 0;
        var finished = false;
        var finish = function () {
            if (finished) { return; }
            finished = true;
            callback(temp);
        };
        var step = function () {
            if (finished) { return; }
            if (guard > 40) { finish(); return; }
            guard++;
            var settled = false;
            var onChunk = function (t) {
                if (settled || finished) { return; }
                settled = true;
                temp += t;
                if (utf8Len(t) < 4096) { finish(); return; }
                pos += 4096;
                setTimeout(step, 0);
            };
            try {
                var ropt = {
                    uri: uri,
                    success: function (d) { onChunk(textOf(d)); },
                    fail: function () { onChunk(''); }
                };
                /* 首块裸读（真机 length 超过文件大小会 fail），之后按 4096 分块 */
                if (pos > 0) { ropt.position = pos; ropt.length = 4096; }
                file.readText(ropt);
            } catch (e) { onChunk(''); }
            setTimeout(function () { onChunk(''); }, 1200);
        };
        step();
    },

    deleteFile(uri) { file.delete({ uri: uri }); },
    deleteDir(uri) { file.rmdir({ uri: uri, recursive: true }); }
}
