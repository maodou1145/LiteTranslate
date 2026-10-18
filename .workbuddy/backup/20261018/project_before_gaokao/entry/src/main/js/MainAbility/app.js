/*
 * 应用级共享状态（Lite FA）
 *
 * ⚠️ 为什么需要它：**lite 上文件持久化不可靠**（真机/仿真器都可能写失败），
 *    而「词典设置页选联网/本地 → 回主页生效」需要跨页共享状态。
 *    ⇒ 把状态放在应用实例上（`getApp()` 返回本对象），**不依赖任何文件 I/O**。
 *
 * 上游 Weardict 同源做法：用 `$app.addAllParams / getAllParams` 做跨页共享
 *（反编译统计：addAllParams / getAllParams / cleanAllParams 各出现 6 次）。
 *
 * 注意：应用级状态只在**本次运行**内有效（进程结束即消失），
 *      所以文件仍作为「重启后恢复」的辅助通道 —— 写失败也不影响本次使用。
 */
/* ★★★ 官方 imports 机制（照 hmlitewearable_devdemo 的 app.js ✓）
 *   入口页 onInit 里调 `$app.setImports({ file: requireNative("system.file"), ... })`
 *   各页用 `$app.getImports().file.readText(...)` 读文件 ✓
 *
 *   为什么必须这样：lite 真机上 `import file from '@system.file'` 拿到的模块**不可靠**
 *   （预览器能读、真机读不到 —— 本项目实测多次 ✗）。
 *   官方 demo 全程用 `requireNative("system.xxx")` + `$app.getImports()` ✓ 这是正路 ✓
 */
const imports = {};

export default {
    setImports: function (o) {
        for (const k in o) { imports[k] = o[k]; }
    },
    getImports: function () {
        return imports;
    },

    /* ★ 翻译模式：'net' 联网 / 'local' 本地 / **'' 未设置**
     *
     * ⚠️⚠️ 这里必须是空串，**不能写 'net'**！
     *   主页 `appModeGet()` 拿到非空值就认为「模式已知」并**直接 return**，
     *   不再走文件降级通道。若初始写成 'net'，则冷启动后永远是 'net'，
     *   用户上次选的「本地」被这个默认值吃掉 → 回主页又联网（真机必现）。
     *   空串 = 「未知，去读文件」；只有设置页真正选过才非空。*/
    trMode: '',

    onCreate() {
        console.info('LiteTranslate Application onCreate');
    },
    onDestroy() {
        console.info('WristDict Application onDestroy');
    }
};
