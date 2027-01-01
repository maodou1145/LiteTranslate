/*
 * wbstore.js —— 单词笔记（收藏夹）持久化公共模块
 *
 * 目录：internal://app/wordbook/
 *   folders.json  [{ name: '我的收藏', words: [[word, type], ...] }, ...]
 *   <type>/<word> 每个单词的完整词条 JSON（沿用旧结构，type 为 a / b）
 *   list.json     旧版扁平列表 [[word, type], ...]（仅迁移时读取）
 *
 * 备注：lite 构建会把 common 模块内联进每个页面，页面之间靠文件共享数据。
 */
import file from '@system.file';

var BASE = 'internal://app/wordbook';
var DEFAULT_NAME = '我的收藏';

function textOf(d) {
    if (d === undefined || d === null) { return ''; }
    if (typeof d === 'string') { return d; }
    if (d.text !== undefined) { return d.text || ''; }
    return '';
}

function cleanWordPair(w, t) {
    var word = String(w || '');
    var type = String(t || 'a');
    if (!word) { return null; }
    if (type !== 'a' && type !== 'b') { type = 'a'; }
    return [word, type];
}

/* 规范化 folders 数组：保证每项有 name + words:[[word,type]] */
export function normalizeFolders(arr) {
    var out = [];
    if (!arr || typeof arr !== 'object' || arr.length === undefined) { return out; }
    var i, j;
    for (i = 0; i < arr.length; i++) {
        var f = arr[i];
        if (!f || typeof f !== 'object') { continue; }
        var name = String(f.name || '').trim();
        if (!name) { continue; }
        var words = [];
        var ws = f.words || [];
        for (j = 0; j < ws.length; j++) {
            var pair = cleanWordPair(ws[j] && ws[j][0], ws[j] && ws[j][1]);
            if (!pair) { continue; }
            var dup = false;
            for (var k = 0; k < words.length; k++) {
                if (words[k][0] === pair[0] && words[k][1] === pair[1]) { dup = true; break; }
            }
            if (!dup) { words.push(pair); }
        }
        out.push({ name: name, words: words });
    }
    return out;
}

export function defaultFolders(legacyWords) {
    return [{ name: DEFAULT_NAME, words: legacyWords || [] }];
}

/* 读收藏夹：优先 folders.json；不存在则用旧 list.json 迁移；都没有则建默认夹 */
export function readFolders(cb) {
    file.readText({
        uri: BASE + '/folders.json',
        success: function (d) {
            var arr = null;
            try { arr = JSON.parse(textOf(d)); } catch (e) { arr = null; }
            if (arr && typeof arr === 'object' && arr.length !== undefined) {
                cb(normalizeFolders(arr), true);
                return;
            }
            migrate(cb);
        },
        fail: function () {
            migrate(cb);
        }
    });
}

function migrate(cb) {
    file.readText({
        uri: BASE + '/list.json',
        success: function (d) {
            var legacy = null;
            try { legacy = JSON.parse(textOf(d)); } catch (e) { legacy = null; }
            var words = [];
            if (legacy && typeof legacy === 'object' && legacy.length !== undefined) {
                for (var i = 0; i < legacy.length; i++) {
                    var item = legacy[i];
                    var pair = cleanWordPair(item && item[0], item && item[1]);
                    if (pair) { words.push(pair); }
                }
            }
            var fs2 = defaultFolders(words);
            writeFolders(fs2, function () { cb(fs2, true); });
        },
        fail: function () {
            var fs2 = defaultFolders([]);
            writeFolders(fs2, function () { cb(fs2, true); });
        }
    });
}

export function writeFolders(folders, cb) {
    var done = cb || function () {};
    try {
        file.writeText({
            uri: BASE + '/folders.json',
            text: JSON.stringify(folders || []),
            success: function () { done(true); },
            fail: function () { done(false); }
        });
    } catch (e) {
        done(false);
    }
}

/* 写单个单词笔记文件（词条内容 JSON） */
export function writeWordNote(obj, type, cb) {
    var done = cb || function () {};
    if (!obj || !obj.words) { done(false); return; }
    var t = (type === 'b') ? 'b' : 'a';
    try {
        file.writeText({
            uri: BASE + '/' + t + '/' + obj.words,
            text: JSON.stringify(obj),
            success: function () { done(true); },
            fail: function () { done(false); }
        });
    } catch (e) {
        done(false);
    }
}

export function deleteWordNote(word, type) {
    var t = (type === 'b') ? 'b' : 'a';
    try {
        file.delete({ uri: BASE + '/' + t + '/' + word });
    } catch (e) {}
}

export function hasWord(folders, word, type) {
    var t = (type === 'b') ? 'b' : 'a';
    for (var i = 0; i < (folders || []).length; i++) {
        var ws = folders[i].words || [];
        for (var j = 0; j < ws.length; j++) {
            if (ws[j][0] === word && ws[j][1] === t) { return true; }
        }
    }
    return false;
}

export function findFolderIndex(folders, name) {
    var key = String(name || '').trim();
    for (var i = 0; i < (folders || []).length; i++) {
        if (folders[i].name === key) { return i; }
    }
    return -1;
}

export default {
    normalizeFolders: normalizeFolders,
    defaultFolders: defaultFolders,
    readFolders: readFolders,
    writeFolders: writeFolders,
    writeWordNote: writeWordNote,
    deleteWordNote: deleteWordNote,
    hasWord: hasWord,
    findFolderIndex: findFolderIndex
};
