import router from '../../common/router.js';
import Device from '@system.device';
import crown from '../../common/crown.js';
import openanim from '../../common/openanim.js';

/* 8 类考纲词表配置（词数与 tools/gen_exam_vocab.py 生成的 tools/exam_lists_meta.json 一致） */
var EXAMS = [
    { tag: 'zk', title: '初中/中考', total: 1602, countText: '1602 词' },
    { tag: 'gk', title: '高中/高考', total: 3677, countText: '3677 词' },
    { tag: 'cet4', title: '四级', total: 3847, countText: '3847 词' },
    { tag: 'cet6', title: '六级', total: 5407, countText: '5407 词' },
    { tag: 'ky', title: '考研', total: 4801, countText: '4801 词' },
    { tag: 'ielts', title: '雅思', total: 5036, countText: '5036 词' },
    { tag: 'toefl', title: '托福', total: 6969, countText: '6969 词' },
    { tag: 'gre', title: 'GRE', total: 7504, countText: '7504 词' }
];

export default {
    data: {
        hdrWPct: 86,
        barWPct: 92,
        listWPct: 92,
        listHPct: 66,
        exams: EXAMS,
        sentenceCountText: '1664 条真题教材句',

        /* 去程过渡遮罩（与主页 openIdx=2 衔接） */
        openIdx: -1,
        openAni: 0,
        openIconSrc: '',
        openIconImgStyle: ''
    },

    onInit() {
        openanim.attachEnter(this);
        var self = this;
        this._isRect = true;
        try {
            Device.getInfo({
                success: function (d) {
                    var shape = d && d.screenShape ? String(d.screenShape) : '';
                    var rect = (shape === 'rect');
                    if (!shape) { rect = Number(d.screenHeight) > Number(d.screenWidth); }
                    self._isRect = rect;
                    self.applyPctLayout(rect);
                },
                fail: function () {}
            });
        } catch (e) {}
    },

    applyPctLayout(rect) {
        if (rect) {
            this.hdrWPct = 86;
            this.barWPct = 92;
            this.listWPct = 92;
            this.listHPct = 66;
        } else {
            this.hdrWPct = 62;
            this.barWPct = 86;
            this.listWPct = 80;
            this.listHPct = 58;
        }
    },

    onShow() {
        openanim.playEnter(this);
        this.armCrown();
        var self = this;
        if (this._armTimer) { clearTimeout(this._armTimer); }
        this._armTimer = setTimeout(function () { self.armCrown(); }, 600);
    },

    onHide() {
        if (this._armTimer) { clearTimeout(this._armTimer); this._armTimer = null; }
        crown.off(this, 'examList');
        openanim.stop(this);
    },

    onDestroy() {
        if (this._armTimer) { clearTimeout(this._armTimer); this._armTimer = null; }
        crown.off(this, 'examList');
        openanim.stop(this);
    },

    armCrown() {
        crown.on(this, 'examList');
    },

    openMaskNoop() {},

    openSentences() {
        crown.off(this, 'examList');
        router.push({
            uri: 'pages/exam_sentences/exam_sentences',
            params: { tag: 'all', title: '常考例文', total: 1664 }
        });
    },

    onPickTag(idx) {
        var item = this.exams[idx];
        if (!item) { return; }
        crown.off(this, 'examList');
        router.push({
            uri: 'pages/exam_list/exam_list',
            params: {
                tag: item.tag,
                title: item.title,
                total: item.total
            }
        });
    },

    goHome() {
        crown.off(this, 'examList');
        var last = '';
        try { last = router.getLastUri() || ''; } catch (e) {}
        if (last.indexOf('home') !== -1) {
            router.back();
        } else {
            router.replace({ uri: 'pages/home/home' });
        }
    },

    onSwipe(e) {
        if (e && e.direction === 'right' && e.distance >= 150) {
            this.goHome();
        }
    }
};
