import * as system_router from '@system.router';

let current_uri = ""
let pages_array = []
try {
   var globalApp = $app;
} catch (e) {
   globalApp = undefined;
}

globalApp.getCurrentUri((uri) => {
   current_uri = uri;
});

globalApp.getRouterUriList((pages) => {
   pages_array = pages;
});

export default class router {
   /**
    * 切换应用页面。该函数会覆盖掉当前存在的页面。
    * 若需跳转至下一级页面，请使用router.push。
    * @param obj router传入参数，就和系统的router一样的参数
    */
   /* 实时取当前页：每个页面 bundle 各有一份 router 模块快照，
    * 启动时首页尚未触发 onPageChange 时快照可能是空串，push 会把空串压栈导致 back 失效 */
   static _cur() {
      let cur = current_uri;
      try {
         if (globalApp && globalApp.getCurrentUri) {
            globalApp.getCurrentUri(function (u) { if (u) { cur = u; } });
         }
      } catch (e) {}
      return cur || 'pages/index/index';
   }

   static replace(obj) {
      if (globalApp && globalApp.addAllParams && obj && obj.params && Object.keys(obj.params).length > 0) {
         globalApp.addAllParams(obj.params);
      }
      if (globalApp && globalApp.onPageChange) globalApp.onPageChange(obj.uri);
      system_router.default.replace(obj);
   }

   /**
    * 跳转应用至下一级页面。该函数不会覆盖掉当前存在的页面。
    * 若需跳转至上一级页面，请使用router.back。
    * @param obj router传入参数，就和系统的router一样的参数
    */
   static push(obj) {
      pages_array.push(this._cur());
      globalApp.writeRouterUriList(pages_array);
      if (globalApp && globalApp.addAllParams && obj && obj.params && Object.keys(obj.params).length > 0) {
         globalApp.addAllParams(obj.params);
      }
      /* ★ 2026-12-26：onPageChange 必须先于 replace —— 新页面 bundle 若在 replace 时
       *   同步加载，它内联的 router 快照会抓 current_uri，晚设置就会抓到旧值，
       *   导致后续 push/back 压错页面（详情页返回进键盘）。*/
      if (globalApp && globalApp.onPageChange) globalApp.onPageChange(obj.uri);
      system_router.default.replace(obj);
   }

   /**
    * 跳转应用至上一级页面。该函数会删除掉当前存在的页面。
    * 若需跳转至下一级页面，请使用router.push。
    * @param obj router传入参数，就和系统的router一样的参数，但该函数不可带uri，即使携带也不会被使用。
    */
   static back(obj) {
      let uri = pages_array.pop();
      globalApp.writeRouterUriList(pages_array);
      /* 栈为空或脏数据（空串）时统一回首页 index，否则 replace({uri:''}) 会原地卡住 */
      if (!uri) { uri = 'pages/index/index'; }
      if (globalApp && globalApp.addAllParams && obj && obj.params && Object.keys(obj.params).length > 0) {
         globalApp.addAllParams(obj.params);
      }
      /* 同 push：先同步 current_uri 再导航 */
      if (globalApp && globalApp.onPageChange) globalApp.onPageChange(uri);
      if (obj == undefined) {
         system_router.default.replace({
            uri: uri
         })
      } else {
         system_router.default.replace({
            uri: uri,
            params: obj.params
         })
      }
   }

   /**
    * 获取上一页面URI。
    * @return string 上一页面的URI。
    */
   static getLastUri() {
      return pages_array[pages_array.length-1]
   }
}