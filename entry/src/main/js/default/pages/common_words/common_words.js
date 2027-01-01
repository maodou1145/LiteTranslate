import router from '../../common/router.js';
import file from '@system.file';
import crown from '../../common/crown.js';
import devui from '../../common/devui.js';

/* 常用词：职业 / 月份 / 节日 / 星期 / 季节 / 身体 / 家庭 / 学科 / 颜色 / 数字 / 国家
 * 数据在 rawfile/common_words/<id>.txt，每行 word|中文（单文件 < 4096B） */
var CATS = [
    { id: 'occupation', name: '职业' },
    { id: 'months', name: '月份' },
    { id: 'festivals', name: '节日' },
    { id: 'weekdays', name: '星期' },
    { id: 'seasons', name: '季节' },
    { id: 'body', name: '身体部位' },
    { id: 'family', name: '家庭成员' },
    { id: 'subjects', name: '学科' },
    { id: 'colors', name: '颜色' },
    { id: 'numbers', name: '数字' },
    { id: 'countries', name: '国家' }
];

export default {
    data: {
        title: '常用词',
        showWords: false,
        showEmpty: false,
        words: [],
        categories: CATS.slice(0),
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 },
    },
    onInit() {
        devui.attach(this);
    },
    onShow() {
        crown.on(this, 'list');
    },
    onHide() {
        crown.off(this, 'list');
    },
    onDestroy() {
        crown.off(this, 'list');
        devui.destroy(this);
    },
    focusList() {
        crown.on(this, 'list');
    },
    openCategory(idx) {
        var cat = CATS[idx];
        if (!cat) { return; }
        var that = this;
        var apply = function (text) {
            var arr = [];
            var lines = String(text || '').split('\n');
            for (var i = 0; i < lines.length; i++) {
                var ln = lines[i];
                if (ln && ln.charAt(ln.length - 1) === '\r') { ln = ln.substring(0, ln.length - 1); }
                if (!ln) { continue; }
                var p = ln.indexOf('|');
                if (p <= 0) { continue; }
                arr.push({ w: ln.substring(0, p), cn: ln.substring(p + 1) });
            }
            that.words = arr;
            that.showEmpty = arr.length === 0;
            that.showWords = true;
            that.title = cat.name;
            that.categories = [];
            that.focusList();
        };
        try {
            file.readText({
                uri: 'internal://app/rawfile/common_words/' + cat.id + '.txt',
                success: function (d) {
                    var t = (d && d.text !== undefined) ? d.text : (d || '');
                    apply(t);
                },
                fail: function () {
                    apply('');
                }
            });
        } catch (e) {
            apply('');
        }
    },
    goBack() {
        if (this.showWords) {
            this.showWords = false;
            this.showEmpty = false;
            this.words = [];
            this.title = '常用词';
            this.categories = CATS.slice(0);
            this.focusList();
        } else {
            crown.off(this, 'list');
            router.back();
        }
    },
    onSwipe(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) { this.goBack(); }
    }
}
