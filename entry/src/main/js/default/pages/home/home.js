import router from '../../common/router.js'
import app from '@system.app';
import storage from '@system.storage';
import Device from '@system.device';

function getIconPath(name) {
    return '/common/' + name;
}

/* ★ 屏幕形态（2026-10-18）
 *   圆表 466×466 ⇒ keyboard_circle
 *   方表 408×480 ⇒ keyboard_rect（它的 pyShadow 已改成 408，上游是 466 会右溢）
 *   默认按圆表兜底；getInfo 回来后再纠正。 */
let SCREEN_W = 466;
let SCREEN_H = 466;
let IS_RECT = false;

function kbPage() {
    return IS_RECT ? 'pages/keyboard_rect/keyboard' : 'pages/keyboard_circle/keyboard';
}

let clickObj = {
    search() {
        /* ★ 改用螃蟹键盘（crabKeyboard）输入。
         *   键盘完成时 `Router.replace(targetPage, {targetKey: text})` 回填，
         *   所以 targetPage 直接指向 search_word，回填字段名 = kw。
         *   ⚠️ lite 上 router params 注入在部分设备会失效 ⇒ 键盘 data 里已经填了同款默认值，
         *      两边一致，即使 params 丢了也能正常跳转。 */
        console.log('[LT] home:search click isRect=' + IS_RECT + ' → ' + kbPage());
        router.push({
            uri: kbPage(),
            params: {
                targetPage: '/pages/search_word/search_word',
                backPage: '/pages/home/home',
                targetKey: 'kw',
                prompt: '输入单词',
                maxLen: 30,
                forbidden: ' ',
                allowNewline: false,
                keyType: 1,
                wantType: 'english'
            }
        })
    },
    /* ★ 中文查词（中译英）：同一个 search_word 页面，走 wantType='chinese' 分支。
     *   键盘必须用 keyType:0 —— 螃蟹键盘在中文模式下字母只进拼音缓冲，
     *   所以「输英文」和「输中文」不能用同一个入口。 */
    searchCn() {
        console.log('[LT] home:searchCn click isRect=' + IS_RECT + ' → ' + kbPage());
        router.push({
            uri: kbPage(),
            params: {
                targetPage: '/pages/search_word/search_word',
                backPage: '/pages/home/home',
                targetKey: 'kw',
                prompt: '输入中文',
                maxLen: 20,
                forbidden: ' ',
                allowNewline: false,
                keyType: 0,
                wantType: 'chinese'
            }
        })
    },
    about() {
        console.log('[LT] home:about click');
        router.push({
            uri: 'pages/about/about',
        })
    },
    wordbook() {
        console.log('[LT] home:wordbook click');
        router.push({
            uri: 'pages/wordbook/wordbook',
        })
    },
    history() {
        console.log('[LT] home:history click');
        router.push({
            uri: 'pages/history/history',
        })
    },
    settings() {
        console.log('[LT] home:settings click');
        router.push({
            uri: 'pages/settings/settings',
        })
    }
}

export default {
    data: {
        /* ★ 屏幕尺寸（HML 里注入，替代 CSS 里写死的 466）
         *   CSS 不支持百分比 ⇒ 写死 466 会在方表 408 上右溢 58px（用户实测「主菜单偏右」）。
         *   初值按圆表给，getInfo 回来后再覆盖。 */
        screenW: 466,
        screenH: 466,
        barW: 420,
        RounderBackgroundValue: {
            background: "transparent",
            radius: 0
        },
        list: [{
            name: "搜索单词", icon: getIconPath("search.png"), click: clickObj.search
        }, {
            name: "中文查词", icon: getIconPath("zhsearch.png"), click: clickObj.searchCn
        }, {
            name: "单词笔记", icon: getIconPath("wordbook.png"), click: clickObj.wordbook
        }, {
            name: "搜索历史", icon: getIconPath("history.png"), click: clickObj.history
        }, {
            name: "词典设置", icon: getIconPath("settings.png"), click: clickObj.settings
        }, {
            name: "关于词典", icon: getIconPath("about.png"), click: clickObj.about
        }]
    },
    /* 读屏幕尺寸 + 形态。失败就保持 466 圆表兜底。 */
    applyScreen() {
        Device.getInfo({
            success: (d) => {
                var w = Number(d.screenWidth) || 466;
                var h = Number(d.screenHeight) || 466;
                var rect = (d.screenShape === 'rect');
                SCREEN_W = w;
                SCREEN_H = h;
                IS_RECT = rect;
                console.log('[LT] home:device w=' + w + ' h=' + h + ' shape=' + d.screenShape + ' api=' + d.apiVersion);
                /* 菜单条 = 屏宽 - 46（圆表 420 / 方表 362） */
                this.screenW = w;
                this.screenH = h;
                this.barW = w - 46;
            },
            fail: (e, code) => {
                console.log('[LT] home:device getInfo FAILED code=' + code + ' → 兜底 466 圆表');
            }
        });
    },
    getBackgroundSettings() {
        storage.get({
            key: 'RounderBackground',
            default: '0',
            success: (data) => {
                if (data == '1') {
                    this.RounderBackgroundValue.background = "rgb(36,36,36)";
                    this.RounderBackgroundValue.radius = 75;
                }
            }
        });
    },
    onInit() {
        console.log('[LT] home:onInit');
        this.applyScreen();
        this.getBackgroundSettings();
    },
    onShow() {
        console.log('[LT] home:onShow');
        if (this.$refs.list.rotation) {
            this.$refs.list.rotation();
        }
    },
    onHide() {
        console.log('[LT] home:onHide');
        if (this.$refs.list.rotation) {
            this.$refs.list.rotation({
                focus: false
            });
        }
    },
    onswipe(e) {
        if (e.direction == "right" && e.distance >= 150) {
            console.log('[LT] home:swipe right → terminate');
            app.terminate();
        }
    }
}
