import router from '../../common/router.js';
import app from '@system.app';
import file from '@system.file';
import storage from '@system.storage';
import Device from '@system.device';
import common from '../../common/common.js';
import crown from '../../common/crown.js';

/* index 主页：原生 <list> 菜单（2026-12-31 重写）
 * 取代原来的启动动画页 + home 自定义手势菜单；无过渡动画，点击直接 push 目标页。*/
var MENUS = [
    { name: '英文查词', icon: '/common/menu/search.png' },
    { name: '中文反查', icon: '/common/menu/search.png' },
    { name: '常用词', icon: '/common/menu/exam.png' },
    { name: '单词笔记', icon: '/common/menu/wordbook.png' },
    { name: '搜索历史', icon: '/common/menu/history.png' },
    { name: '词典设置', icon: '/common/menu/settings.png' },
    { name: '关于词典', icon: '/common/menu/about.png' }
];

var URIS = [
    'pages/search_word/search_word',
    'pages/search_word/search_word',
    'pages/common_words/common_words',
    'pages/wordbook/wordbook',
    'pages/history/history',
    'pages/settings/settings',
    'pages/about/about'
];

export default {
    data: {
        width: 408,
        height: 480,
        barW: 408,
        labelW: 312,
        headTop: 42,
        tailH: 30,
        menus: MENUS
    },
    onInit() {
        common.clean();
        storage.get({
            key: 'ScreenOffAlive',
            default: '1',
            success: function (data) {
                if (data == '1' && !app.setSwipeToDismiss) {
                    try {
                        app.screenOnVisible({ visible: true });
                    } catch (e) {
                        console.log('[LT] 主页:screenOnVisible 不可用');
                    }
                }
            }
        });
        this.checkDir('internal://app/history/a');
        this.checkDir('internal://app/history/b');
        this.checkDir('internal://app/wordbook/a');
        this.checkDir('internal://app/wordbook/b');

        var that = this;
        Device.getInfo({
            success: function (d) {
                var rect = (d.screenShape === 'rect') || (Number(d.screenHeight) > Number(d.screenWidth));
                var w = Number(d.screenWidth) || (rect ? 408 : 466);
                if (rect && (w > 450 || w < 360)) { w = 408; }
                var h = Number(d.screenHeight) || (rect ? 480 : 466);
                that.width = w;
                that.height = h;
                that.barW = rect ? w : (w - 84);
                that.labelW = that.barW - 96;
                that.headTop = rect ? 42 : 56;
                that.tailH = rect ? 30 : 40;
            },
            fail: function () {}
        });
    },
    checkDir(uri) {
        try {
            file.mkdir({
                uri: uri,
                recursive: true,
                fail: function () {}
            });
        } catch (e) {
            console.log('[LT] 主页:mkdir 失败 ' + uri);
        }
    },
    onShow() {
        crown.on(this, 'menuList');
    },
    onHide() {
        crown.off(this, 'menuList');
    },
    onDestroy() {
        crown.off(this, 'menuList');
    },
    onMenu(idx) {
        if (!(idx >= 0 && idx < URIS.length)) { return; }
        if (idx === 0 || idx === 1) {
            router.push({
                uri: URIS[idx],
                params: {
                    entry: 'home',
                    wantType: (idx === 0) ? 'english' : 'chinese'
                }
            });
            return;
        }
        router.push({ uri: URIS[idx] });
    },
    onswipe(e) {
        if (e.direction == 'right' && e.distance >= 150) {
            app.terminate();
        }
    }
}
