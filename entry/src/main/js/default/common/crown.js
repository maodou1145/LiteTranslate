/*
 * crown.js —— lite 表冠焦点（rotation）统一工具
 *
 * lite 的 <list> 需要调用 rotation({focus:true}) 才能被表冠滚动；
 * ⚠️ 任何 data 写入都会让 <list> 重渲染并丢掉 rotation 焦点
 *   （首页 Device.getInfo 回调、历史/单词本异步读文件、设置页切换子列表等）。
 *   只补一次不够：旧工程实测要在 50/400/1100ms 多段补焦才稳（rotation 幂等，重复设无害）。
 * ⚠️ onHide 必须能取消尚未触发的补焦定时器，否则离页后延迟补焦会抢走新页面的焦点。
 */
export default class crown {
    static set(context, ref, focus) {
        try {
            if (!context || !context.$refs) { return false; }
            var el = context.$refs[ref];
            if (el && el.rotation) {
                el.rotation({ focus: !!focus });
                return true;
            }
        } catch (e) {}
        return false;
    }

    static _state(context, ref) {
        if (!context._crownState) { context._crownState = {}; }
        var store = context._crownState;
        if (!store[ref]) { store[ref] = { gen: 0, timers: [] }; }
        return store[ref];
    }

    static on(context, ref, delays) {
        if (!context) { return; }
        var st = crown._state(context, ref);
        st.gen++;
        var gen = st.gen;
        for (var t = 0; t < st.timers.length; t++) { clearTimeout(st.timers[t]); }
        st.timers = [];
        crown.set(context, ref, true);
        var seq = delays || [50, 400, 1100, 1800];
        for (var i = 0; i < seq.length; i++) {
            (function (ms) {
                try {
                    st.timers.push(setTimeout(function () {
                        if (st.gen !== gen) { return; }
                        crown.set(context, ref, true);
                    }, ms));
                } catch (e) {}
            })(seq[i]);
        }
    }

    static off(context, ref) {
        if (!context) { return; }
        var st = context._crownState && context._crownState[ref];
        if (st) {
            st.gen++;
            for (var t = 0; t < st.timers.length; t++) { clearTimeout(st.timers[t]); }
            st.timers = [];
        }
        crown.set(context, ref, false);
    }

    static offAll(context, refs) {
        if (!refs) { return; }
        for (var i = 0; i < refs.length; i++) {
            crown.off(context, refs[i]);
        }
    }
}
