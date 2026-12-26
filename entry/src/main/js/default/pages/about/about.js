import router from '../../common/router.js'
import storage from '@system.storage';
import app from '@system.app';
import crown from '../../common/crown.js';
import openanim from '../../common/openanim.js';
import devui from '../../common/devui.js';

export default {
    data: {
        openIdx: -1,
        openAni: 0,
        openIconSrc: '',
        openIconImgStyle: '',

        versionName: '',
        isShow: false,
        showQrDialog: false,
        dialogTitle: '',
        dialogQr: '',
        dialogText: '',
        dialogHasQr: false,
        dialogHasText: false,
        uiSizes: { screenWidth: 408, screenHeight: 480, uiWidth: 336, uiHeight: 396, topMargin: 42, leftMargin: 36 },
        timeBatteryStr: ''
    },
    onInit() {
        openanim.attachEnter(this);
        devui.attach(this);
        this.versionName = app.getInfo().versionName;
    },
    handleBack() {
        crown.off(this, 'list');
        router.back();
    },
    openMaskNoop() {},
    onShow() {
        var self = this;
        devui.show(this);
        setTimeout(function () {
            self.isShow = true;
            self.rotation(true);
        }, 50);
        openanim.playEnter(this);
    },
    onHide() {
        openanim.stop(this);
        devui.hide(this);
        crown.off(this, 'list');
    },
    onDestroy() {
        openanim.stop(this);
        devui.destroy(this);
        crown.off(this, 'list');
    },
    openSource() {
        this.dialogTitle = '开源代码许可';
        this.dialogQr = 'https://github.com/kqakqakqa/hmlitewareable_devdemo';
        this.dialogText = '';
        this.dialogHasQr = true;
        this.dialogHasText = false;
        this.rotation(false);
        this.showQrDialog = true;
    },
    openPrivacy() {
        this.dialogTitle = '隐私政策';
        this.dialogQr = '';
        this.dialogText = '《关于腕上词典与隐私的声明》：本应用为离线词典，不联网、不收集任何个人信息。';
        this.dialogHasQr = false;
        this.dialogHasText = true;
        this.rotation(false);
        this.showQrDialog = true;
    },
    closeQrDialog() {
        this.exitQrDialog();
    },
    exitQrDialog() {
        this.showQrDialog = false;
        this.dialogTitle = '';
        this.dialogQr = '';
        this.dialogText = '';
        this.dialogHasQr = false;
        this.dialogHasText = false;
        this.rotation(true);
    },
    doNotPropagation(event) {
        event[event.StopPropagation ? 'StopPropagation' : 'stopPropagation']();
    },
    dialogClick(event) {
        this.exitQrDialog();
        this.doNotPropagation(event);
    },
    dialogSwipe(e) {
        if ((e.direction == 'down' || e.direction == 'left' || e.direction == 'right') &&
            (e.distance ? e.distance >= 80 : true)) {
            this.exitQrDialog();
        }
    },
    handleSwipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            this.rotation(false);
            router.back();
        }
    },
    rotation(focus) {
        if (focus) { crown.on(this, 'list'); }
        else { crown.off(this, 'list'); }
    }
}
