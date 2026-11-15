/*
 * net_translate —— 独立的联网翻译页（2026-10-18）
 *
 * 入口：首页「联网翻译」→ 螃蟹键盘 → 本页（键盘回填字段 = kw）
 * 落点：★ 2026-11-15 起本页只做「请求 + 中转」，拿到结果后 replace 到 show_word 展示
 *       （params: result{type:'b'} + searchType:'b' + netMode:true）
 *       失败也跳，把失败原因当释义显示，结果页还能点「本地查询」切回本地词库。
 * 接口：MyMemory（免 key）：https://api.mymemory.translated.net/get?q=..&langpair=en|zh-CN
 * 方向：含 CJK ⇒ 中→英；否则 英→中（自动判断）
 *
 * ⚠️ 铁律：
 *   ① lite 不保证有 encodeURIComponent ⇒ 自己写 UTF-8 百分号编码
 *   ② 网络请求必须挂**总超时**（lite 上 fetch 可能既不 success 也不 fail）
 *   ③ 全文件不许出现正则字面量（jerry-snapshot 不支持 Regexp）
 */
import fetchApi from '@system.fetch';
import router from '../../common/router.js';
import common from '../../common/common.js';

/* UTF-8 百分号编码（手写，不用 encodeURIComponent）*/
function utf8pct(c) {
    var h = '0123456789ABCDEF';
    return '%' + h.charAt((c >> 4) & 15) + h.charAt(c & 15);
}

function encodeURL(str) {
    var s = String(str || '');
    var out = '';
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
            c === 45 || c === 46 || c === 95 || c === 126) {
            out += s.charAt(i);
        } else if (c < 0x80) {
            out += utf8pct(c);
        } else if (c < 0x800) {
            out += utf8pct(0xC0 | (c >> 6));
            out += utf8pct(0x80 | (c & 0x3F));
        } else if (c < 0xD800 || c >= 0xE000) {
            out += utf8pct(0xE0 | (c >> 12));
            out += utf8pct(0x80 | ((c >> 6) & 0x3F));
            out += utf8pct(0x80 | (c & 0x3F));
        }
    }
    return out;
}

export default {
    data: {
        src: '',
        dst: '翻译中…',
        info: '',
        /* ★ 2026-11-11：文本区高度由 JS 按行数算出来，HML 注入。
         *   原来写死 110/150，长句在垂直居中的容器里上下都被裁。*/
        wordsHeight: 110,
        srcHeight: 150
    },

    /* 按字宽估算行数 → 高度（中文 1em，英文约 0.55em，空格 0.28em）
     * 纯手写，不用正则（lite 快照不支持 Regexp） */
    measureHeight(text, fontSize, lineHeight, maxWidth) {
        var s = String(text || '');
        var lines = 1;
        var w = 0;
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if (c === 10) { lines++; w = 0; continue; }
            /* 英文按 0.62em 估（偏保守：宁可多留一行空白，也别把末行裁掉）*/
            var cw = c >= 0x2e80 ? fontSize : (c === 32 ? fontSize * 0.3 : fontSize * 0.62);
            if (w + cw > maxWidth) { lines++; w = cw; }
            else { w += cw; }
        }
        return Math.ceil(lines * lineHeight + 26);
    },
    onInit() {
        console.log('[LT] 联网页:初始化');
        /* ⚠️ 直接读 this.kw —— 键盘是用 `@system.router` 的 params 回填的，
         *   会直接挂到页面实例上；不走 `$app.getAllParams` 那条通道
         *   （两套参数通道不同，混用会读不到）。*/
        var text = this.kw || this.text || '';
        console.log('[LT] 联网页:入参 kw=[' + text + ']');
        if (!text) {
            this.dst = '没有输入内容';
            this.info = '点下面按钮重新输入';
            return;
        }
        this.src = text;
        this.srcHeight = this.measureHeight(text, 26, 30, 350);
        this.doTranslate(text);
    },
    doTranslate(text) {
        var that = this;
        var hasCjk = false;
        var i = 0;
        for (i = 0; i < text.length; i++) {
            var c = text.charCodeAt(i);
            if (c >= 0x4e00 && c <= 0x9fff) { hasCjk = true; break; }
        }
        var from = hasCjk ? 'zh-CN' : 'en';
        var to = hasCjk ? 'en' : 'zh-CN';
        this.info = (hasCjk ? '中文 → English' : 'English → 中文');
        var url = 'https://api.mymemory.translated.net/get?q=' + encodeURL(text) +
            '&langpair=' + from + '%7C' + to;

        var done = false;

        /* 把结果交给 show_word 展示（本页只做中转）*/
        var jump = function (srcText, dstText, infoText) {
            var obj = {
                words: srcText,
                part: infoText,
                phonetic: '',
                frequency: '',
                mean: dstText,
                ex: '',
                tran: '',
                extra: '',
                type: 'b',
                related: []
            };
            console.log('[LT] 联网页:跳结果页 原文=[' + srcText + '] 译文=[' + dstText + ']');
            common.writeMultiParams({
                result: obj,
                searchType: 'b',
                netMode: true,
                moveY: -1
            }, function () {
                router.replace({
                    uri: 'pages/show_word/show_word'
                });
            });
        };

        var finish = function (t, msg) {
            if (done) { return; }
            done = true;
            if (t) {
                that.dst = t;
                that.info = that.info + ' · MyMemory';
                console.log('[LT] 联网页:成功 [' + t + ']');
                jump(text, t, that.info);
            } else {
                that.dst = '翻译失败';
                that.info = msg || '请检查网络';
                console.log('[LT] 联网页:失败 ' + that.info);
                jump(text, '翻译失败：' + that.info, that.info);
            }
        };
        /* ★ 总超时：lite 上 fetch 可能既不 success 也不 fail */
        try {
            setTimeout(function () { finish('', '超时未响应'); }, 12000);
        } catch (e) {}

        console.log('[LT] 联网页:请求 ' + url);
        try {
            fetchApi.fetch({
                url: url,
                method: 'GET',
                success: function (res) {
                    var raw = res ? res.data : null;
                    console.log('[LT] 联网页:响应 ' + (raw ? String(raw).slice(0, 160) : 'null'));
                    var t = '';
                    try {
                        var o = raw;
                        if (typeof raw === 'string') { o = JSON.parse(raw); }
                        if (o && o.responseData) { t = String(o.responseData.translatedText || ''); }
                    } catch (e) { t = ''; }
                    if (!t) { finish('', '没解析出译文'); return; }
                    finish(t, '');
                },
                fail: function (e, code) {
                    console.log('[LT] 联网页:请求失败 code=' + code);
                    finish('', '网络错误（' + code + '）');
                }
            });
        } catch (e) {
            finish('', '联网模块不可用');
        }
    },
    retype() {
        /* div 与 text 双绑 ⇒ 冒泡触发两次，80ms 去重（第二次 back 会误退上一页） */
        var now = (new Date()).getTime();
        if (this._lastRetype && now - this._lastRetype < 80) { return; }
        this._lastRetype = now;
        console.log('[LT] 联网页:点重新输入');
        router.back();
    },
    onSwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            console.log('[LT] 联网页:右滑返回');
            router.back();
        }
    }
}
