import router from '../../common/router.js';
import common from '../../common/common.js';
import crown from '../../common/crown.js';
import dictv5 from '../../common/dictv5.js';
import devui from '../../common/devui.js';

/* 单词详情页「联想」入口：一次列出该词全部词形变化，不可翻页 */
var DICT_FORMS_URI = 'internal://app/rawfile/word_forms';

export default {
    data: {
        word: '',
        forms: [],
        showEmpty: false,
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, topPad: 66, leftMargin: 36 },
    },
    onInit() {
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
        router.back();
    },
    rotation(ref, focus) {
        if (focus) { crown.on(this, ref); }
        else { crown.off(this, ref); }
    },
    onSwipe(e) {
        if (e.direction == 'right' && (!e.distance || e.distance >= 80)) { this.goBack(); }
    },
}
