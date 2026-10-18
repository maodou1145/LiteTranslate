import router from '../../common/router.js'
import app from '@system.app';
import storage from '@system.storage';

function getIconPath(name) {
    return '/common/' + name;
}

let clickObj = {
    search() {
        /* ★ 改用螃蟹键盘（crabKeyboard）输入。
         *   键盘完成时 `Router.replace(targetPage, {targetKey: text})` 回填，
         *   所以 targetPage 直接指向 search_word，回填字段名 = kw。
         *   ⚠️ lite 上 router params 注入在部分设备会失效 ⇒ 键盘 data 里已经填了同款默认值，
         *      两边一致，即使 params 丢了也能正常跳转。 */
        router.push({
            uri: 'pages/keyboard_circle/keyboard',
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
        router.push({
            uri: 'pages/keyboard_circle/keyboard',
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
        router.push({
            uri: 'pages/about/about',
        })
    },
    wordbook() {
        router.push({
            uri: 'pages/wordbook/wordbook',
        })
    },
    history() {
        router.push({
            uri: 'pages/history/history',
        })
    },
    settings() {
        router.push({
            uri: 'pages/settings/settings',
        })
    }
}

export default {
    data: {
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
    onShow() {
        if (this.$refs.list.rotation) {
            this.$refs.list.rotation();
        }
    },
    onHide() {
        if (this.$refs.list.rotation) {
            this.$refs.list.rotation({
                focus: false
            });
        }
    },
    onswipe(e) {
        if (e.direction == "right" && e.distance >= 150) {
            app.terminate();
        }
    }
}
