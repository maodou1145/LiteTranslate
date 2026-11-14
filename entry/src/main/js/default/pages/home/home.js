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
        console.log('[LT] 首页:点击搜索 方屏=' + IS_RECT + ' -> 键盘页 ' + kbPage());
        router.push({
            uri: kbPage(),
            params: {
                targetPage: '/pages/search_word/search_word',
                backPage: '/pages/home/home',
                targetKey: 'kw',
                prompt: '输入单词',
                maxLen: 30,
                forbidden: '',
                allowNewline: false,
                /* ★ 2026-11-14：不传 wantType —— search_word 按**输入内容**判中英。
                 *   键盘里切到中文（拼音）打汉字，也能直接走中文反查，不用另开入口。
                 *   from 是给键盘的哨兵：页面重建时 params 会丢，键盘靠它判断要不要用缓存。*/
                from: 'search',
                keyType: 1
            }
        })
    },
    /* ★ 联网翻译（独立入口，2026-10-18）：
     *   跳螃蟹键盘 → 键盘回填 kw → net_translate 页联网查 MyMemory。
     *   和「搜索单词」完全分开：那条是离线查高考词库，这条是联网整句翻译。 */
    searchNet() {
        console.log('[LT] 首页:点击联网翻译 方屏=' + IS_RECT + ' -> 键盘页 ' + kbPage());
        router.push({
            uri: kbPage(),
            params: {
                targetPage: '/pages/net_translate/net_translate',
                backPage: '/pages/home/home',
                targetKey: 'kw',
                prompt: '输入要翻译的内容',
                maxLen: 60,
                forbidden: '',
                allowNewline: false,
                /* ★ 默认「中文」键盘（keyType:0）：
                 *   模式循环是 0中文→1小写→2大写→3符号→0，
                 *   从英文切到中文要按 3 次，从中文切到英文只要 1 次
                 *   ⇒ 双向翻译场景默认中文更划算。切换键 = 工具栏左数第二个。*/
                keyType: 0,
                from: 'net',
                wantType: 'net'
            }
        })
    },
    about() {
        console.log('[LT] 首页:点击关于');
        router.push({
            uri: 'pages/about/about',
        })
    },
    wordbook() {
        console.log('[LT] 首页:点击单词笔记');
        router.push({
            uri: 'pages/wordbook/wordbook',
        })
    },
    history() {
        console.log('[LT] 首页:点击搜索历史');
        router.push({
            uri: 'pages/history/history',
        })
    },
    settings() {
        console.log('[LT] 首页:点击词典设置');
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
        /* ★ 菜单条左右留白 = (barW - 内容宽) / 2，内容宽 = 84(图标) + 210(文字) + 44(箭头)
         *   圆表 barW=420 ⇒ padW=41；方表 barW=362 ⇒ padW=12
         *   ⚠️⚠️ 不要靠 flex 分配（`justify-content: center` 会偏、flex 还会压缩最后一个子元素）。
         *      实测两个问题：① 整体右移 ② 右侧占位 div 被 shrink 成 0 → 右边贴边。
         *      ⇒ 改用 **stack + 显式 left 定位**：每个元素的 left 都是算出来的，不可能偏。*/
        padW: 41,
        textW: 210,
        RounderBackgroundValue: {
            background: "transparent",
            radius: 0
        },
        list: [{
            name: "搜索单词", icon: getIconPath("search.png"), click: clickObj.search
        }, {
            name: "联网翻译", icon: getIconPath("netsearch.png"), click: clickObj.searchNet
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
                console.log('[LT] 首页:屏幕 宽=' + w + ' 高=' + h + ' 形态=' + d.screenShape + ' API=' + d.apiVersion);
                /* 菜单条 = 屏宽 - 46（圆表 420 / 方表 362） */
                this.screenW = w;
                this.screenH = h;
                this.barW = w - 46;
                this.padW = Math.floor((this.barW - 338) / 2);
                if (this.padW < 0) { this.padW = 0; }
                this.textW = this.barW - (this.padW * 2) - 84 - 44;
            },
            fail: (e, code) => {
                console.log('[LT] 首页:读屏幕信息失败 码=' + code + ' -> 兜底 466 圆表');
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
        console.log('[LT] 首页:初始化');
        this.applyScreen();
        this.getBackgroundSettings();
    },
    onShow() {
        console.log('[LT] 首页:显示');
        if (this.$refs.list.rotation) {
            this.$refs.list.rotation();
        }
        /* ★ 实测坐标（2026-10-18）：偏右这件事已经猜了三轮，不再猜了。
         *   直接把菜单条的真实 x 打出来：
         *     期望 x ≈ (screenW - barW) / 2   （圆表 23 / 方表 23）
         *   x 明显大于期望值 ⇒ 容器起点偏右（list-item 内边距 / 滚动条占位）
         *   x ≈ 0 ⇒ 菜单条从最左边开始（居中没生效，内容超宽可横拖）*/
        var that = this;
        setTimeout(function () {
            try {
                var r = that.$refs.bar;
                var el = (r && r.length) ? r[0] : r;
                if (el && el.getPosition) {
                    var p = el.getPosition();
                    var want = Math.floor((that.screenW - 400) / 2);   /* 菜单条已固定 400px */
                    console.log('[LT] 首页:菜单条实际 x=' + p.x + ' y=' + p.y +
                        ' | 期望 x=' + want + ' | 屏宽=' + that.screenW + ' 条宽=400');
                } else {
                    console.log('[LT] 首页:拿不到菜单条位置');
                }
            } catch (e) {}
        }, 600);
    },
    onHide() {
        console.log('[LT] 首页:隐藏');
        if (this.$refs.list.rotation) {
            this.$refs.list.rotation({
                focus: false
            });
        }
    },
    onswipe(e) {
        if (e.direction == "right" && e.distance >= 150) {
            console.log('[LT] 首页:右滑退出');
            app.terminate();
        }
    }
}
