import router from '../../common/router.js';
import common from '../../common/common.js';
import crown from '../../common/crown.js';
import dictv5 from '../../common/dictv5.js';
import devui from '../../common/devui.js';

/* 单词详情页「联想」入口：一次列出该词全部词形变化，不可翻页 */
var DICT_FORMS_URI = 'internal://app/rawfile/word_forms';
var DICT_EN_URI = 'internal://app/rawfile/dictv5/en';
var DICT_EN_B_URI = 'internal://app/rawfile/dictv5/en_b';
var DICT_LEMMA_URI = 'internal://app/rawfile/lemma';

export default {
    data: {
        word: '',
        forms: [],
        showEmpty: false,
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 },
        /* 轻提示（词形查不到完整词条时提示，避免点了没反应） */
        toastShow: false,
        toastText: '',
        toastW: 300,
        toastLeft: 54,
        toastTop: 350,
    },
    onInit() {
        this._dead = false;
        this._pickLock = 0;
        devui.attach(this);
        var that = this;
        common.getParams(this, function () {
            if (!that.word) {
                try {
                    $app.getData(function (d) {
                        if (d && d.formsWord) { that.word = String(d.formsWord); }
                    });
                } catch (e) {}
            }
            that.load();
        });
    },
    onShow() {
        this.rotation('formsList', true);
    },
    onHide() {
        this.rotation('formsList', false);
    },
    onDestroy() {
        this._dead = true;
        if (this._toastTimer) { clearTimeout(this._toastTimer); this._toastTimer = null; }
        this.rotation('formsList', false);
        devui.destroy(this);
    },
    load() {
        var that = this;
        if (!this.word) {
            this.showEmpty = true;
            return;
        }
        try {
            dictv5.lookupForms(DICT_FORMS_URI, this.word, function (arr) {
                that.forms = arr || [];
                that.showEmpty = that.forms.length === 0;
            });
        } catch (e) {
            that.forms = [];
            that.showEmpty = true;
        }
    },
    goBack() {
        this.rotation('formsList', false);
        /* 从详情页点「联想」进来时保存了原详情页参数，返回时原样带回，
         * 否则原详情页重建后读到的还是上一次点过的词 */
        var snap = null;
        try {
            $app.getData(function (d) {
                if (d && d.formsBack && d.formsBack.length) {
                    snap = d.formsBack.pop();
                    $app.saveData(d);
                }
            });
        } catch (e) {}
        if (snap) { router.back({ params: snap }); } else { router.back(); }
    },
    /* 点某条词形：查完整词条后进详情页（查不到给轻提示，不让点击石沉大海） */
    openForm(idx) {
        var now = Date.now();
        if (this._pickLock && now - this._pickLock < 350) { return; }
        this._pickLock = now;
        var item = this.forms[idx];
        if (!item || !item.w) { return; }
        var word = String(item.w);
        var that = this;
        var settled = false;
        var finish = function (obj) {
            if (settled) { return; }
            settled = true;
            if (that._dead) { return; }
            if (!obj) {
                that.showToast('未找到「' + word + '」词条');
                return;
            }
            that.rotation('formsList', false);
            common.writeMultiParams({
                result: obj,
                searchType: obj.type || 'a',
                wantType: 'english',
                moveY: -1
            }, function () {
                router.push({ uri: 'pages/show_word/show_word' });
            });
        };
        try {
            dictv5.lookupEnObj(DICT_EN_URI, DICT_EN_B_URI, DICT_LEMMA_URI, word, true, function (obj) {
                finish(obj || null);
            });
        } catch (e) {
            finish(null);
        }
        setTimeout(function () { finish(null); }, 6000);
    },
    showToast(text) {
        var len = String(text || '').length;
        var w = Math.min(360, 70 + len * 30);
        var sw = Number(this.uiSizes && this.uiSizes.screenWidth) || 408;
        var sh = Number(this.uiSizes && this.uiSizes.screenHeight) || 480;
        this.toastText = text;
        this.toastW = w;
        this.toastLeft = Math.round((sw - w) / 2);
        this.toastTop = Math.max(0, sh - 130);
        this.toastShow = true;
        if (this._toastTimer) { clearTimeout(this._toastTimer); }
        var that = this;
        this._toastTimer = setTimeout(function () {
            that.toastShow = false;
        }, 1500);
    },
    rotation(ref, focus) {
        if (focus) { crown.on(this, ref); }
        else { crown.off(this, ref); }
    },
    onSwipe(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) { this.goBack(); }
    },
}
