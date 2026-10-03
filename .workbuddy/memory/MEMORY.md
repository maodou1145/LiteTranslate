# LiteTranslate · 项目长期记忆

## 工程约定

- **定位**：HarmonyOS **Lite Wearable**，JS FA，`compatibleSdkVersion: 4.0.0(10)`，
  DevEco Studio **6.1.1**，hvigor 构建。bundleName `com.example.litetranslate`。
- **`deviceType` 只声明 `["liteWearable"]`**（与上游 CrabKeyboard 官方 config 一致）——
  ⚠️ 一旦加上 `wearable`，同一份 HML 会被标准 ArkUI 工具链按另一套规则校验，
  直接报 `ERROR: The 'list-item' tag can have only one child node` → **BUILD FAILED**。
  保持 liteWearable 单一声明，**原版键盘零改动一次编译通过**。
- **它从 NexusCheckin fork 而来**：`oh-package.json5` / `app.js` / `i18n` 里的 NexusCheckin 残留在 2026-09-30 已清理干净。
- **页面 8 个**：`pages/index/index`（主菜单）、`pages/detail/detail`（翻译详情）、
  `pages/history/history`（搜索历史）、`pages/fav/fav`（单词笔记/收藏）、
  `pages/setting/setting`（词典设置：联网/本地）、`pages/about/about`（关于词典）、
  `pages/keyboard_circle/keyboard`（螃蟹键盘 · 圆表 466）、
  `pages/keyboard_rect/keyboard`（螃蟹键盘 · **方表 408**）。主页按 `@system.device` 的 `screenShape` 二选一。
  旧的 `pages/kb`（自研键盘）与 `pages/pick`（选字页）已于 2026-09-30 移除（备份在 `.workbuddy/backup/20260930/`）。

## 尺寸自适应（方表 408×480 / 圆表 466×466）

- **尺寸只有一处来源**：`index.js` 的 `applyMetrics()` 读 `@system.device.getInfo` →
  写 `data.screenW/screenH`（默认兜底 466px），HML 里用 `style="width: {{screenW}};height: {{screenH}};"`
  注入给 `.root`(stack) 与 `.page`。
  （主页另有壁纸层 `.bg-img`（`common/wall/bg.png`）+ `.bg-mask` 压暗遮罩；
  其余页面为纯 `#1C1C1C` 深黑。壁纸取自必应每日一图，见下方「壁纸」条。）
- ⚠️ **铁律：用 CSS 类的 div 容器，`width` 和 `height` 都必须写死（两个都要）。**
  只写一个、或都不写 → **整块不渲染**，里面的元素**集体消失**；
  而同页里自己写了宽高的元素照常显示 —— 这是识别的关键特征。
  2026-10-01「按钮不见了」正因如此：`.row2`（row 并排容器）只写了 flex 方向、没写尺寸，
  结果里面的 4 个按钮全都不显示，而 `.big-btn` / 模式按钮（自己写了宽高）正常。
  **排查顺序：先查尺寸（width + height 在不在），再查 `row > column` 嵌套** ——
  实战中先改方向、白花一轮。
  改完 CSS 建议跑审计：扫 HML 里每个 `<div class>`，核对 CSS 同名块是否两样都有
  （`class="pill pill-quad pill-blue"` 这种多 class 要**合并判断**）。
- ⚠️ **铁律：`list` / `list-item` 自带黑底。** 页面底色不是纯黑时，必须显式写
  `background-color: transparent`，否则整块列表变一片黑、内容全看不见（很像「没渲染」）。
  2026-10-02 详情页改米色底后立刻爆雷就是这个原因。
- **卡片圆角（2026-10-02 定型）**：长条卡一律做**胶囊/跑道形**，
  取值 **= 卡片高度的一半**（140px 卡 → `40px`；150px 卡 → `45px`；
  80px 按钮 → `40px`；30px toast → `15px`）。
  ⚠️ 超过半高 lite 会**退化成直角/渲染异常**，别贪大。
  涉及 `.background`（index/setting/about/history/fav）与 `.button`（detail）。
  ⚠️ **键盘页的圆角绝不动**（逐字节照搬上游 crabKeyboard）。
- ⚠️ **lite 的 CSS 会被编译进 `.bc` 字节码**，产物里**无法用 grep/strings 验证 CSS 值**。
  验证 CSS 改动只能靠：① 源码 grep ② 「HAP 构建时间戳晚于源码修改时间」双重确认。
  （JS 改动仍可在 lite_source 的 `.js` 里直接 grep 到。）
- ⚠️⚠️ **铁律：data 初值 / 兜底文本一律用 ASCII 或有字形的字符，绝不用 `—`（em dash U+2014）。**
  lite 字体未必有该字形 → **渲染成空白** → 看起来就是「这行没显示」。
  2026-10-02「关于页只有 3 行没小字」就是这个（那 3 行恰好是唯一带 `{{}}` 绑定、
  会显示 data 初值的行）。`detail.js` 里 13 处 `'—'` 已全换 ASCII `'-'`。
  **诊断指纹：静态文本全好、只有带 `{{}}` 的行空白 → 查 data 初值的字符字形。**
- ⚠️⚠️ **铁律：数据加载不能只挂 `onInit`，`onShow` 必须有兜底。**
  lite 的 `onInit` **部分环境（DevEco 预览器等）根本不触发** → 只挂 onInit 会永远停在 data 初值。
  2026-10-02 全站补齐：`about`/`detail`/`history`/`fav`/`setting` 的 `onShow` 都加了数据加载
  （index 本就有）。
  - **数据会变的页面**（detail 翻译结果 / fav 笔记 / setting 模式）→ **不加幂等锁**，onShow 重读是对的。
  - **数据恒定的页面**（about 词库规模/屏幕尺寸）→ 加幂等标志避免重复读文件，
    且标志**只在成功时锁定**（失败要允许重试）。
- ⚠️ **铁律：lite 的 `<text>` 一律要写 `width`。** 不给就按**内容宽度**撑出去，
  长文案左右两头都被卡片裁掉。2026-10-02 关于页「屏幕 圆表454×454 已修正」只剩
  「幕 圆表454×454 已修」就是这个原因。**同页 `.settings_tips` 有 `width:100%` 所以从不出事**
  —— 这种「同类元素一个坏一个正常」的不对称就是定位指纹。
- **壁纸**：2026-10-02 起**已弃用**（主页改纯黑菜单，`common/wall/` 已删）。
  需要时跑 `python tools/fetch_bing_wall.py`（必应每日一图 → Pillow 裁方 → PNG）重新生成，
  再在 HML 里加回 `.bg-img` + `.bg-mask` 两层即可。
- **图标**：主菜单图标由 `python tools/gen_icons.py` 生成到 `common/icons/`
  （Pillow 画的彩色圆 + 白色图形；**不用 Unicode 符号**——lite 字体未必有字形）。
- **启动图标**（2026-10-03 定型）：
  - `resources/base/media/icon.png` **114×114** ← **启动图标**
    （`config.json` 唯一引用 `"icon": "$media:icon"`）
  - `resources/base/media/icon_small.png` **80×80**
  - `resources/base/media/app_icon.png` 114×114 —— **无任何引用**（逆向包遗留闲置件，
    但按用户要求一并换成同色）
  - 设计取自**逆向包** `_reverse/weardict/png/icon.png`（180×180，棕底圆形 + 米黄书本 +
    绿书签 + 白「Aa」），**只把圆底换成墨绿 `#1F6B4A`**。
  - 换色手法：按颜色距离 <70 建掩码选中圆底（书本色距远不会被误选），
    掩码内按亮度比例重映射到目标色（保留渐变），白字/绿书签不动。
    ⇒ 需要再换色时照这个套路，源图 180×180 缩 114/80（LANCZOS）。
  - ⚠️ 逆向包**没有** `icon_small.png`，必须自己缩。
  - 原图备份 `.workbuddy/backup/20261003/icon_orig/`。

## ⚠️ 工具链小坑

- **`tools/inspect.py` 会遮蔽标准库 `inspect`**：脚本放在 `tools/` 下执行时，
  Python 把脚本目录加进 `sys.path` → Pillow 等间接 `import inspect` 会加载本工程那份
  → `AttributeError: module 'inspect' has no attribute 'signature'`。
  ⇒ **临时脚本一律放项目根目录跑。**
- **改完 `resources/base/media/` 后要回头 `ls` 确认源文件还在** ——
  2026-10-03 遇到过写入成功后文件从源目录消失的情况。
- ⚠️ **铁律：凡在 HML 注入了尺寸的容器，CSS 里就绝不能再写死另一套尺寸。**
  2026-09-30 的 bug 就是 `.root` 注入了（方表=408）、`.page` 却写死 `466×466`：
  lite 的 stack 子节点默认落 (0,0) 且**不会自动居中**，于是 466 宽的 `.page` 在 408 屏上右溢 58px，
  内部内容按 466 居中 → 中心 233px vs 屏中心 204px → **视觉偏右 ≈29px**。
- **stack 子节点要靠显式 `top/left` 定位**，别指望 flex 居中；需要居中的内容要自己包一层
  「注入了全屏尺寸 + `flex-direction:column` + `justify/align:center`」的 div（本工程即 `.page`）。
- toast 同理：CSS 固定 `width:300px`，JS 算 `toastLeft = (w-300)/2`，HML 注入 `left`。
- 页面内容竖排总高 ≈430px，466 圆屏 / 480 方屏都放得下；改内容行高时留意别超。

## 键盘：crabKeyboard（螃蟹键盘）—— **零改动，严格照官方文档接入**

- 上游 `https://github.com/crabPangXie/crabKeyboard`（MIT，作者 crabKun）；本机解包副本 `G:/Huawei_Lite_wearable_profile/_ref/crab_dl`。
  ⚠️ 本机还有个 `G:/Huawei_Lite_wearable_profile/crabkeybroad/`，那是**老版**（pinyin + pinyincandidate，454×454），**不是**上游仓库内容。
- **键盘文件与上游逐字节一致**（`keyboard.js/.hml/.css` + `common/keyboard/lookupDictV5.js`），
  上游副本在 `tools/vendor/crabKeyboard/*.orig`，随时用 `cmp` 校验。**不要再自己魔改。**
- **上游有两套键盘页，本工程都接**：

  | 页 | 设备 | 平移上限 `maxLimit` | 进度条基准 |
  |---|---|---|---|
  | `pages/keyboard_circle/keyboard` | 圆表 466×466 | −104 / −275 | 165 |
  | `pages/keyboard_rect/keyboard` | **方表 408×480** | **−162 / −333** | **136** |

  两页 JS 只差 4 处常量；`common/keyboard/` 下 `common/` + `circle/` + `rect/` 三套图都要留着。
- 官方接入 4 步：① 复制 `rawfile/pinyinDictV5_20260416/` ② 复制两个 `pages/keyboard_*/`
  ③ 复制 `common/keyboard/`（含 lookupDictV5.js）④ `config.json` 注册**两个**页面。
- 打开键盘（官方参数契约）：主页 `openTrInput()` 用 `uri: this.kbPage`
  （`screenShape === 'rect'` → rect 页，否则 circle 页），
  `params:{ targetPage:'/pages/index/index', backPage:'/pages/index/index', targetKey:'trInput',
  prompt, maxLen, forbidden, allowNewline, keyType }`；键盘完成后自己 replace 回写 `targetKey` 字段。
- **方表页唯一对上游的改动**：`keyboard_rect/keyboard.hml` 第 15 行 pyShadow `width: 466px → 408px`
  （上游漏改；pyShadow 可见像素铺满整幅 466，原样用会在 408 屏上右溢 58px）。
- 上游**圆表页**第 708 行惯性函数残留方表常量 `-333:-162`，**保持零改动**（上游自己的不一致）。
- 键盘词典在 `rawfile/pinyinDictV5_20260416/`（41 个 key*/value*.dat，≈3.9MB），**不要改目录名**
  （`lookupDictV5.js` 与 keyboard.js 里写死了 `internal://app/rawfile/pinyinDictV5_20260416`）。
- ⚠️ **键盘是 Lite 运行时专用，只能在真机验证**：布局依赖 lite 的隐式 stack 语义（子节点直接吃 `left/top`），
  键位底图 570px 宽于屏幕 466px、靠 `left` 平移才能看到全部按键。本机只有 wearable（非 Lite）模拟器，
  在那里 `left/top` 需显式 `position`、且「比父容器宽的子节点」会丢掉 `left` → 渲染错乱、平移无效。
  **结论：不要在模拟器上「修」这个组件。** 魔改版本留在 `.workbuddy/backup/20260930/keyboard_mod/` 备查。

## ⚠️⚠️ `readText` 分块读的三条铁律（2026-10-03 最终定稿）

1. **`length` 必须夹到「剩余字节数」** —— 绝不能请求越过文件末尾的区间！
   ```
   var ask = READ_CHUNK;
   if (total >= 0) { var rem = total - pos; if (rem <= 0) break; if (rem < ask) ask = rem; }
   ```
   恒传 4096 的话最后一块必然越界（dict.idx 13799 B → 请 12288+4096=16384 > 13799），
   部分 Lite 固件对越界区间**直接 fail** → 拿到残缺内容。
   ⚠️ **只在「需要分块 + 最后一块不满」时暴露** —— 所以小文件（<4KB）一直正常，
   文件一长大就突然全废。**诊断指纹：功能在某个文件变大/扩容后才坏。**
2. **判成功要看「是否读满 `file.get` 给的长度」，不能只看 `minLen`** ——
   minLen 是粗估（dict.idx 给 400、实际 13799），**残缺内容会被当成功接受**，
   后续解析静默失败。拿不到长度时（get 不可用）才退回 minLen 粗判。
3. **读不完整要重试**（同一 URI 重试 1 次，试满再换候选 URI）；
   ⚠️ 只有真读全时才记 `RAWFILE_PREFIX`，否则按需读会拿错前缀。

## 表冠（crown）焦点三条铁律（2026-10-03）

- **任何 data 写入都会让 `<list>` 重渲染 → 丢掉 `rotation` 焦点**。
  ⇒ `crown()` 要**多段补焦**：50ms / 400ms / 1100ms 各 arm 一次（rotation 幂等）。
- **写 data 前先判「真的变了」**：`onShow` 每次都会调 restoreTrMode / applyMetrics，
  无脑赋值 = 每次进页面都冲掉一次焦点（`applyTrMode` 已加 changed 守卫）。
- 数据异步落地后（`loadRows`/`loadLast` 回调）要补一次 `crown(true)`。

## ⚠️⚠️ 页面存活标记：**用代际计数，不用模块级布尔**（2026-10-03 定案）

- ❌ **不要** `var PAGE_ALIVE = true` + `onInit` 置真 / `onDestroy` 置假 + 各处
  `if (!PAGE_ALIVE) return;`。**在 lite 上必然出错**：
  ① `onInit` 本就不可靠 → 可能永不置真；
  ② `replace` 的时序是「**新页 onInit/onShow → 旧页 onDestroy**」→
     **旧实例的 onDestroy 会把新实例刚置的 true 冲成 false** → 活着的页被当成已销毁。
- **症状指纹**（记住这个）：**结果其实已拿到，只是「收尾动作」全被守卫拦掉** ——
  「加载界面收不收得起」取决于查询耗时是否跨过 loading 最短显示时长（500ms）：
  **快查询一直卡在「正在查询中」；慢查询能退出界面但看不到结果、也不跳页**。
- ✅ **正解 = 代际计数 `PAGE_GEN`**：实例在 `onInit` **且** `onShow`（onInit 不可靠，
  必须两处都取号）`this.gen = ++PAGE_GEN`；每条异步链/定时器**发起时**记 `myGen`，
  回调 `if (myGen !== PAGE_GEN) return;`。**`onDestroy` 什么都不用置** —— 与生命周期顺序无关。
  需要「旧实例不得再导航/改界面」时用**实例级** `this._gone`，不要用模块级布尔。
- 本工程 `index.js` 现状：`PAGE_ALIVE` 只在 onInit/onShow 置真、**任何地方都不置假**；
  失效全由 `PAGE_GEN` 判定（`dead()` 与 `lookupIn` 内）。

## ⚠️ `onInit` + `onShow` 双跑必须加「在飞守卫」（2026-10-03）

- 为了 `onInit` 不可靠的环境，数据加载同时挂了 `onInit` 和 `onShow`
  → **两条读链并发抢同一文件的 file I/O → Lite 上吊死 → 打开页面即卡死**（笔记页实证）。
- 修：加载方法加**实例级在飞守卫** `if (this._ld) return; this._ld = true;`
  ⚠️ 挂**实例**而非模块级 —— 模块级标志会跨页面实例残留（本项目已踩过多次）。

## 离线词库（rawfile/dict.txt）—— 本工程自己的功能

- 格式：一行一条 `单词|音标|释义`，**按单词 ASCII 升序**；释义内多个义项用**双空格**分隔（配合 index.js 的 `joinSenses`）。
- 规模：**5000 词 / 289KB**（COCA 前 6500 候选取 5000，专名义项已过滤）+
  **中文反查表 dict_cn.txt（9799 中文词 / 179KB）**——本地中译英就靠它。
- 生成：`python tools/gen_dict.py 5000`（断点缓存续抓）+ `python tools/gen_dict_cn.py`
  （由释义抽中文词生成反查表，末尾自动重建 dict_cn.idx）。
  ⚠️ gen_dict.py 内部调 gen_dict_idx.main() 前必须重置 sys.argv，否则「5000」会被当成文件名。
- 检索：**稀疏索引 + 按需读** —— `dict.idx`（**13799 B / 801 段**）与 `dict_cn.idx`（1443 B / 97 段）
  → 采样点二分 → 按需读命中**两段**（≈3.6KB）→ 段内线性找。**查一次 2 次 I/O**，
  英汉与中文反查**共用同一个 `lookupIn`**。
  - ★ **索引已切分片（2026-10-03）**：`tools/gen_dict_idx.py` 额外产出
    `dict.idx0..3`（4090/4093/4096/1520 B）与 `dict_cn.idx0`（1443 B），**每片 ≤4096 B →
      运行时 `readIdxParts()` 按序读、每片只发一次 readText，彻底不分块**。
    原 `.idx` 保留（离线测试 + 兜底），首片读不到会自动退回整块读。
    ⚠️ 重新生成词库后分片由生成器自动产出/清理，**不要手工增删**。
  - ⚠️ **别改回整表读**：5000 词的 dict.txt 有 295953 B ÷ 4KB = 73 次 I/O；
    现在 dict.txt 已 **1268640 B**（11335 词）。
  - 索引由 `tools/gen_dict_idx.py` **贪心按字节分段 + 自动调优**生成（别改回固定行数采样——
    行数多了索引超块、长词条会把段撑爆）；离线回归 `node tools/test_dict_idx.js`
    （双套件，与整表线性零差异）。
- 页面内还保留一份 `DICT_MINI` 极小兜底：读不到 rawfile 时用。
- ⚠️ **读 rawfile：两条硬约束（缺一不可）+ 一条性能铁律**（2026-10-01 分两次修全）：
  1. **URI 必须带 `/app`**：`internal://app/rawfile/<name>`。少写 `/app` 会**静默失败**（不报错、也读不到）。
  2. **`@system.file.readText` 单次至多 4KB**（官方：`length` 默认 **4096**；fail 码 **302** =
     「要读取的文件内容超过 4KB」）。**不传 `length` 只拿到前 4KB** —— `dict.txt` 119460 B
     只读到 ≈65 个词，且旧 `minLen`(1000) 会把它**误判成成功** → 界面正常但查啥都没有。
     ⇒ **大文件必须分块循环读**：`readText({uri, position, length:4096})`，`pos += 4096`，
     块间 `setTimeout(step, 5)` 让出 runtime（Lite 一次吞几十 KB 会卡死/被看门狗重启）。
     EOF 在部分固件走 `fail` → 按「读毕」处理，别当失败丢弃。
  3. **但「分块读全」只是下策（2026-10-01 二次修）**：能读全 ≠ 够快。大文件应
     **「建小索引 + 按需读命中的那一段」**（见上「检索」条），查一次仅 2 次 I/O。
     键盘读 3.9MB 拼音词典也是这个套路（`lookupDictV5` 按 position 精确取块）。
  现统一走 `readRawfile(name, minLen, cb)`：候选 URI 依次试 + 分块读全 + 取最长结果；
  成功后把实测可用的前缀记进 `RAWFILE_PREFIX`，供 `dictLookup` 按需读时拼同一套 URI。
  `minLen` 取「近似真实文件大小」（dict.idx **400**、phrase.txt **6000**）以区分「只读到 4KB」和「真读全」。
  **第三方实证**：参考 app「腕上词典 6.4.0」与螃蟹键盘 `lookupDictV5.js` 都是显式传
  `position`/`length` 分段读（前者还先 `file.get()` 取长度）——两个都在 Lite 真机上正常出词。

## 历史记录（pages/history，2026-10-01 加）

- **存储**：主页每次翻译成功写 `internal://app/nx_history.txt`，一行「原文|译文」，
  最新在前、最多 20 条、最新一条重复则不重记；写入前把内容里的 `|` 和换行清掉。
  文件 ≤2KB，readText/writeText 都在 4KB 上限内，**无需分块**。
- **写入点**：5 个翻译成功出口（有道 / 整句 / 短语 / 英汉词库 / 中文反查）都调 `addHistory(src, dst)`。
- **主页入口**：「清空」改半宽、与「历史」并排（`.row2` + `.pill-half` 155px；
  半宽按钮的文字必须用 `.pill-ht`(135px)，`.pill-t`(220px) 会溢出）。
- **历史页写法**（关键）：
  - 列表用 **list + list-item + for**（螃蟹键盘候选词同款，**上游真机验证过**）；
  - ⚠️ **list-item 只能有 1 个子节点** → 包一个 `.h-cell` div，点击绑在 div 上；
  - 事件传参用 `on:click="pick($idx)"` → `pick: function (idx)`（上游 `clickShear($item)` 同模式，
    即 `$idx`/`$item` 直接作为第一个参数传入）；
  - 点条目 → `Router.replace('pages/index/index', {trInput: 原文})` → 主页 `onShow` →
    `readTrInput()` 自动重译（**复用键盘回填的同一套路**）。
- 列表区/行容器都要给**固定高度**；背景同 `#1C1C1C`。

## ⚠️ 签名证书（2026-10-01 丢失）

- `build-profile.json5` 原引用 `G:/系统文件存放/下载/15151Debug.p7b` 与 `2 (1).cer`
  —— **两个文件都没了**（下载目录被别的应用证书覆盖），构建报 `00303107`。
- 幸存的：`G:/p12和cer/LiteTranslate/maodou.p12` + `maodou.csr`。
- 处置：原配置备份为 **`build-profile.json5.bak`**，当前**临时清空 `signingConfigs`**
  （产出 unsigned 包；本工程真机装的本来就是这个）。
- 恢复：用 `maodou.csr` 去 AGC 重新申请 Debug profile + 证书 → 恢复 `.bak` 的 signingConfigs 段。

## 主页流程（2026-10-01 晚 定型）

- **主页只有「翻译」一个大按钮**（200×92 圆角）+ 状态行 + 一行**两个小字入口**
  （`.mini-row` > `.mini`：`模式 · 联网` ｜ `历史`）；
  内容总高仅 ~234px（圆屏也不会贴弧边）。
- **点「翻译」→ 键盘页 → 确认回填 → 主页 onShow 翻译 → 自动 replace 进详情页**。
- 自动跳转由模块级 **`JUMP_AFTER`** 控制：`applyTrText()`（键盘路径）置 true，
  `toggleTrMode()` 置 false（**切模式重译时不能把用户甩走**）；`recordTr()` 末尾按它跳。
- **历史 / 笔记入口在详情页**（一行四按钮：收藏｜历史｜笔记｜返回），主页不再有。
- 详情数据仍走 `nx_last.txt`，详情页 `onInit` 读。

## 详情页 / 单词笔记 / 应用内文件（2026-10-01 加）

三个应用内文件（都不是 rawfile，走 `@system.file`，都很小、一次读写就够）：

| 文件 | 写 | 读 | 格式 |
|---|---|---|---|
| `internal://app/nx_history.txt` | 主页每次翻译成功 | 历史页 | 一行 `原文|译文`，最新在前，≤20 条 |
| `internal://app/nx_last.txt` | 主页**最近一次**结果 | **详情页** | `原文|译文|音标|来源|耗时ms`（单行）|
| `internal://app/nx_fav.txt` | 详情页「收藏」 | 单词笔记页 | 一行 `原文|译文`，最新在前，≤50 条 |

- **主页统一出口 `recordTr(src, dst, phone, srcName)`**：算耗时 + 写 `nx_last` + 记历史，
  5 个翻译成功出口各只加一行（省体积）。耗时起点在 `translate()` 开头的 `TR_T0`。
- **详情页**（`pages/detail`）整体 `list > list-item` 展示 5 项（原文/译文/音标/来源/耗时），
  表冠滚动是 list 原生能力；底部一行三个按钮 `.pill-third`(124px) + 文字 108px。
- **单词笔记页**（`pages/fav`）由 history 页骨架复制，只是换个文件与标题。
- 公共清洗 `oneLine(s, max)`：去 `|` 与换行再截断（三个文件都用它保证「一行一条」）。
- ⚠️ **详情数据不用 params 传**（长文本/类型都不稳），一律走 `nx_last.txt`。

## 翻译模式跨页共享（`net` / `local`）—— 2026-10-02 重修

- 三通道：`$app` / `getApp()` / 模块闭包 `MEM_MODE`；文件 `internal://app/nx_trmode.txt`
  仅作**冷启动辅助**（写失败不影响本次运行）。
- ⚠️ **`app.js` 的 `trMode` 初值必须是空串 `''`，不能写 `'net'`** ——
  主页 `appModeGet()` 拿到非空就认为「已知」并直接 return，文件通道成死代码，
  冷启动必丢用户选择。初值 `''` = 未知 → 才去读文件。只有设置页真选过才非空。
- ⚠️ **模式恢复必须是启动串行链的第 0 环**（`bootLoad` → `restoreTrMode(cb)` → 回调进下一环），
  不能排在词库索引之后：键盘确认后 `onShow → readTrInput → translate()` 立刻就跑，
  那时 data 初值还是 `'net'`。**但不能 fire-and-forget**，会与 `loadPhraseTable` 并发抢 file I/O。
- **`translate()` 双层拦截**：① 开头 `modeGate(text)`——`MODE_KNOWN` 之前挂起查询、
  **一个网络包都不发**；② 发有道请求前一毫秒再查 `trMode`，是 local 就地改走本地。
  辅助符号：`isMode()` 白名单、`MODE_READING`（防重复发起）、`MODE_WAITERS`（补 bootLoad 的 done，
  否则启动链卡死在第 0 环）、`MODE_PENDING`/`PENDING_TEXT`（挂起队列）、`REPLAYING`（防递归重译）。
  `onInit` 必须重置全部这些标记 —— 残留 `MODE_KNOWN=true` 会让新实例跳过闸门直接发有道。
- ⚠️ **「模式未知」绝不能当 `'net'`**，也必须有兜底：文件读失败/为空要落回 `'net'` 并重放挂起查询，
  否则第一次查询永远卡在加载界面。
- ⚠️⚠️ **凡是放进启动串行链的文件读，必须有超时兜底**（`restoreTrMode` 就因缺兜底
  把整条链吊死：`nx_trmode.txt` 首次运行不存在时，部分固件既不 success 也不 fail）。
  串行链任一环吊住 = 整条链死掉，表现是「不卡死、只是查询失败回主菜单」——
  比并发问题更隐蔽。
- ⚠️⚠️ **链中途的「自动重翻」必须压进 `DEFER_TEXT` 延迟槽**，等 `bootLoad` 收尾再执行。
  否则 `translate → waitForDict → loadDictIdx` 会与链上的 rawfile 读并发 → 两条读链一起吊死。
  `waitForDict` 自己**不得**发起 `loadDictIdx`（链在跑就只等；链没跑就调完整 `bootLoad()`）。
- ⚠️ **兜底值落回必须 `persist=false`**（`applyTrMode(t, persist)`）：
  超时/失败猜出的 `'net'` 若写回全局，会把用户真实的「本地」永久覆盖，
  下次冷启动直接读到假值 → 「修好后又复发」。

## ⚠️⚠️ 模块级状态跨页面实例残留（2026-10-02，本工程最阴的一类 bug）

- **`onInit` 必须重置所有模块级可变状态**。它们是**跨页面实例**共享的，
  而页面被 `router.replace` 销毁时，在飞的读链会直接 `return`（**既不回调也不收尾**），
  状态就永远卡住 → 新实例行为异常。
- 已修的清单（`index.js` onInit）：`DICT_TRIED`/`CN_TRIED`（**只在不持数据时放开**，
  已加载的保留）、`LOOKUP_BUSY`、`KB_RETURN`、`JUMP_AFTER`、`MODE_*`、`DEFER_TEXT`、
  `PAGE_GEN`。
- **`PAGE_ALIVE` 布尔量不够用**：`onDestroy` 置 false 掐断旧链，但 `onInit` 又置回 true
  → **旧链的在飞回调会被「唤醒」继续跑** → 新旧两条链并发抢 file I/O → 双双吊死。
  ⇒ 必须用 **`PAGE_GEN` 代际令牌**（onInit 自增）：读链记 `myGen`，
  回调比对 `myGen !== PAGE_GEN` 即停手。所有异步读（`readRawfile` / `lookupIn`）都要带。
- **诊断指纹**：若「只有某几个功能坏、同类的另一个却正常」，
  先对比**有无一次性锁（TRIED 类）** —— 本项目就是
  `loadPhraseTable`（无锁）一直正常、`loadDictIdx`/`loadDictCnIdx`（有锁）反复坏。

## ⚠️ 读链必须有「保底收尾」（2026-10-02）

- Lite 固件上 `readText` 可能**既不 success 也不 fail** → 链吊死 →
  串行链的 `done` 永不触发 → 索引永不加载。
- 所有关键读链都要挂超时兜底（`readRawfile` 4s / `restoreTrMode` 800ms /
  `readTextAll` 每块 400ms），到点拿已读内容收尾。**兜底定时器同样要带代际校验**，
  否则旧页面的定时器会误触发新页面的链。

## 体积（2026-10-02 实测，产物 = lite 实际加载的）

| 页 | 产物 | 占 55KB 黑屏线 |
|---|---|---|
| **index** | **52077 B** | **92%** ⚠️ |
| keyboard_circle / keyboard_rect | 54459 / 54601 B | 96% ⚠️ |
| detail | 14034 B | 24% |
| about | 11858 B | 21% |
| history / fav | 10752 / 10739 B | 19% |
| setting | 9313 B | 16% |

- index 源码 ≈62 KB，产物 **92%**（余量 **4243 B**）。
  （2026-10-03 删掉死代码 `DICT_MINI`+`dictFindMini` 换回 ~2.9 KB 产物余量。）
  **⚠️ 往 index 加东西前先估体积 —— 超 55KB 真机黑屏。后续功能一律开新页面。**

- HAP 真实体积 **8.78MB**；⚠️ 必须**全量重建**才准（lite 的包只增不减，
  删资源后增量构建大小不变 —— 瘦身要 `bash tools/build.sh debug clean`）。
- 产物比源码大约 1.4×，因为 ace-loader 先过 Babel 降级 ES5、**按 AST 重新生成** ——
  **删注释/缩进对产物体积零影响**。编译产物才 55KB 是黑屏线，源码的经验线只作参考。

## 构建

```bash
cd H:/LiteTranslate
bash tools/build.sh debug        # 构建 + 安装一条龙（推荐）
```

等价的手工命令：

```bash
export DEVECO_SDK_HOME="D:/Devceo Studio 6.1.1/DevEco Studio/sdk"
unset NODE_OPTIONS     # ← 必须！否则 CLI 的 fs 劫持会让 hvigor ETIMEDOUT
"D:/Devceo Studio 6.1.1/DevEco Studio/tools/node/node.exe" \
  "D:/Devceo Studio 6.1.1/DevEco Studio/tools/hvigor/bin/hvigorw.js" \
  --mode module -p product=default -p buildMode=debug assembleHap --no-daemon
```

- `local.properties`（不入 git）内容：`hwsdk.dir=D:/Devceo Studio 6.1.1/DevEco Studio/sdk`
- 产物：`entry/build/default/outputs/default/entry-default-lite-unsigned.hap`

### 构建脚本两个坑（都踩过）
1. 必须 `unset NODE_OPTIONS`；脚本里设了 `MSYS_NO_PATHCONV=1` 时，传给 node 的路径要写 `D:/...`（写 `/d/...` 会被当相对路径 → MODULE_NOT_FOUND）。
2. **绝不能把 hvigor 输出接 `head`**：SIGPIPE 会在构建中途掐死它 → 「看起来构建跑完、其实装的是旧包」。

## 模拟器联调工具（已留下，但**键盘相关不要用它下结论**）

- `bash tools/shot.sh kb|swipe|tap|get|launch`：启动 / 进键盘 / 截图 / 滑动 / 点击
- 设备：`127.0.0.1:5555`（wearable / API 24 / 466×466，**非 Lite 运行时**）
- 启动：`aa start -b com.example.litetranslate -a com.example.myapplication.MainAbility`
- 装包：`hdc install -r <相对路径>`；截图：`snapshot_display` + `hdc file recv`
- 注入：`uinput -T -c/-d/-m/-u`（**时灵时不灵**，起点别贴屏幕右缘，会触发系统返回手势）
- 日志：`hdc shell hilog -x | grep <标记>`
