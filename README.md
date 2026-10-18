# 手表翻译 · Lite Translate

> 华为轻量级智能手表（Lite Wearable）上的**中英互译**小应用。
> 手表没有系统输入法 —— 输入交给开源键盘 **CrabKeyboard（螃蟹键盘）**，
> 翻译支持**联网**与**完全离线**两种模式。

---

## 一、这是什么

一块手表上的翻译工具。核心要解决两件事：

1. **输入**：手表没有系统输入法 → 集成 **CrabKeyboard** 键盘页（**圆表 466 / 方表 408 各一套，按屏形自动选**；中文拼音 + 候选词、英文大小写、数字符号、剪切板、偏好学习）
2. **翻译**：联网时走在线词典（多义项），断网时走**内置离线词库（11335 条 = 英汉 8296 词 + 3039 词组 + 中文反查 9799 词，含 5170 条例句）**，两边都能出结果

方向自动判断：输入含中文 → 译成英文；否则译成中文。

---

## 二、功能一览

| 功能                          | 说明                                                                                                            |
|-----------------------------|---------------------------------------------------------------------------------------------------------------|
| **中英互译**                    | 自动判方向，不用手动选                                                                                                   |
| **联网模式**                    | 英文→中文取**有道词典多义项**（一个词给出全部释义）；查不到词条/整句则走整句翻译兜底                                                                 |
| **本地模式（离线）**                | 英→中查词库（**11335 条**，词+词组）、中→英查反查表（**9799 中文词**）与短语表（150 条），**完全不联网**                                           |
| **极简主页**                    | 主页只有「**翻译**」大按钮 + 模式/历史两个小字入口，外加「重新翻译 / 详情 / 清空 / 历史」按钮；输入完自动进详情页                                             |
| **必应每日壁纸**                  | 主页背景用必应每日一图（`tools/fetch_bing_wall.py` 取图 → 裁方 → 转 PNG 打包，上面盖压暗遮罩保证文字可读）                                      |
| **模式记忆**                    | 「联网 / 本地」的选择会记住，退出页面再进来不会复位                                                                                   |
| **键盘（CrabKeyboard）**        | 中文拼音 + 候选词（含「更多选项」大字候选弹窗）、英文小写/大写、数字符号；左右滑切换键盘；表冠滚动文本；剪切板（应用内 15 条）；输入偏好学习。**圆表 / 方表各一套原生键盘页，按屏形自动选**（见 §4.2） |
| **失败提示**                    | 连不上时给出可自检的提示（含错误码），不会一直卡在「加载中」                                                                                |
| **翻译详情**                    | 输入完成**自动进**独立页：原文 / 译文 / **音标** / 来源 / **查询耗时**，                                                              |
| 整体 `list-item` 布局、**表冠可滚动** |                                                                                                               |
| **单词笔记**                    | 详情页可「收藏」当前条目（去重、最多 50 条），「我的笔记」页可查看 / 点条目回主页重译                                                                |
| **历史记录**                    | 每翻成功一条自动记下（最新在前、最多 20 条），存应用内 `nx_history.txt`；「历史」页点条目可带回主页**自动重译**                                          |
| **屏幕自适应**                   | 尺寸由 `@system.device` 读取后注入（方表 **408×480** / 圆表 **466×466**），不写死                                               |

---

## 三、工程结构

```
LiteTranslate/
├── oh-package.json5                 工程依赖声明
├── build-profile.json5              构建配置（compatibleSdkVersion: 4.0.0(10)）
├── hvigorfile.ts                    构建脚本入口
├── local.properties                 本机 SDK 路径（hwsdk.dir，不入版本库）
├── tools/                           开发工具（不参与打包）
│   ├── gen_dict.py                  ★ 生成 5000 词离线词库（末尾自动重建 dict.idx）
│   ├── gen_dict_idx.py              ★ 行式资源 → 稀疏索引（贪心按字节分段，自适应）
│   ├── gen_dict_cn.py               ★ 由释义抽取中文词，生成中→英反查表 dict_cn.txt
│   ├── fetch_bing_wall.py           ★ 取必应每日一图 → 裁方 → 转 PNG 壁纸
│   ├── check_code.py                ★ 代码体检：回调 this / HML 绑定 / onclick / CSS 禁忌 / 容器尺寸 / list 背景
│   ├── simulate_flow.js             ★ 端到端链路模拟：node 里跑「输入→查库→写 nx_last→详情页解析」验证字段对齐
│   ├── reverse/                     ★ Weardict 逆向工具组
│   │   ├── parse_weardict.py            解析其 dic_a/dic_b.bin（\| 分隔扁平字段流）→ TSV
│   │   ├── merge_weardict.py            把高考词库+词组合并进 dict.txt 并重建索引
│   │   ├── bin_to_png.py                ★ 还原 *.png.bin（8B 头 + RGBA 原始像素）→ 真 PNG
│   │   └── extract_css_from_modules.js  从模块 classSelectors 抽 9 页完整 CSS
│   ├── test_dict_idx.js             ★ 离线回归：模拟 readText 字节切片，校验两套索引
│   ├── slim_page.py                 页面去注释/缩进（见 §4.2 注意事项）
│   └── vendor/crabKeyboard/         上游键盘原始副本（便于日后重新同步）
└── entry/                           entry 模块
    ├── oh-package.json5
    ├── build-profile.json5
    └── src/main/
        ├── config.json             ★ 应用配置：包名 / 版本 / 页面清单 / 设备类型 / 权限
        ├── resources/
        │   ├── base/
        │   │   ├── element/        字符串资源（应用名、说明）
        │   │   └── media/          应用图标（icon.png / icon_small.png）
        │   └── rawfile/            ★ 不占页面体积预算的大文件
        │       ├── dict.txt         离线英汉词库（**5000 词 / 295953 B**，「单词|音标|释义」按词升序）
        │       ├── dict.idx         ★ 词库稀疏索引（2782 B，贪心按字节分段）—— 查词按需读
        │       ├── dict_cn.txt      中→英反查表（**9799 中文词 / 183431 B**，「中文词|英文1,英文2」）
        │       ├── dict_cn.idx      ★ 反查表稀疏索引（1443 B）—— 中文查英文按需读
        │       ├── phrase.txt       中文短语表（中文|英文|全拼|首字母;…，150 条）
        │       └── pinyinDictV5_20260416/  ★ CrabKeyboard 拼音词典（41 个 key*/value*.dat，≈3.9MB）
        └── js/MainAbility/
            ├── app.js              应用级入口（导出对象）
            ├── i18n/               应用名多语言
            ├── common/
            │   ├── wall/bg.png     必应每日壁纸（PNG；由 fetch_bing_wall.py 生成）
            │   └── keyboard/       ★ CrabKeyboard 公共素材（common/ + circle/ + rect/）+ lookupDictV5.js
            └── pages/
                ├── index/          ★ 主页面：原文 / 译文 / 模式 / 重新翻译 / 详情 / 清空 / 历史
                ├── detail/         ★ 翻译详情页（list-item：原文/译文/音标/来源/耗时 + 收藏）
                ├── history/        ★ 翻译历史页（列表 / 点条目回主页重译 / 清空）
                ├── fav/            ★ 单词笔记页（收藏列表 / 点条目回主页重译 / 清空）
                ├── keyboard_circle/
                │   └── keyboard.*  ★ CrabKeyboard 圆屏键盘页（466 圆屏）
                └── keyboard_rect/
                    └── keyboard.*  ★ CrabKeyboard 方表键盘页（408×480，上游原生，见 §4.2）
```

### 应用内数据文件

| 文件 | 谁写 | 谁读 | 格式 |
|---|---|---|---|
| `internal://app/nx_history.txt` | 主页（每次翻译成功）| 历史页 | 一行 `原文|译文`，最新在前，≤20 条 |
| `internal://app/nx_last.txt` | 主页（最近一次）| **详情页** | `原文|译文|音标|来源|耗时ms` |
| `internal://app/nx_fav.txt` | 详情页「收藏」| 单词笔记页 | 一行 `原文|译文`，最新在前，≤50 条 |

> 都是小文件（≤2KB），`readText`/`writeText` 一次搞定，无需分块；写前统一用 `oneLine()` 去掉 `|` 与换行。
> **详情页数据走 `nx_last.txt` 而不是路由 params** —— 长文本/类型在 params 上都不稳。

### 页面职责与跳转

```
   ┌──────────────────┐   点「翻译」    ┌────────────────────────────────────┐
   │  index（主页）    │ ──────────────▶ │ 键盘页（按 screenShape 自动二选一）   │
   │  只有「翻译」按钮  │ ◀────────────── │  圆表 → keyboard_circle（466 圆屏）  │
   │  + 模式/历史小字   │   确认后回填     │  方表 → keyboard_rect （408×480）   │
   └──────────────────┘   data.trInput  └────────────────────────────────────┘
        ▲   │  ▲                            │
        │   │  │ 翻译出结果后**自动进入**    │
        │   │  ▼                            │
        │  ┌──────────────────┐             │
        │  │ detail（详情页）  │ 读 nx_last.txt：原文/译文/音标/来源/耗时
        │  │ 收藏｜历史｜笔记｜返回 │
        │  └──────────────────┘
        │        │  ▲
        │        ▼  │
   ┌─────────┐  ┌─────────┐
   │ history │  │   fav   │   点条目 → params.trInput（同一条回填链路，自动重译）
   └─────────┘  └─────────┘
```

- **历史页 / 笔记页复用同一条回填链路**：点条目 → `Router.replace('pages/index/index', {trInput: 原文})`
  → 主页 `onShow` → `readTrInput()` → 自动重译（与键盘回填完全同机制）
- **翻译成功后自动进详情页**由主页的 `JUMP_AFTER` 标志控制：只有「键盘输入」这条路径会跳，
  在主页切「联网 / 本地」重译时**不跳**（否则用户会被莫名甩走）

- 输入完成由键盘用 `Router.replace(targetPage, params)` 把结果写回主页 `data.trInput`（官方文档的既定契约）
- **键盘页由主页按屏形选择**：`applyMetrics()` 读 `@system.device` 的 `screenShape`，
  `'rect'` → `keyboard_rect`，否则 → `keyboard_circle`（两页对主页是同一个契约，互不影响）

---

## 四、技术要点（Lite Wearable 的硬约束）

### 4.1 体积

| 项 | 限制 | 本工程现状（源码 / 编译产物） |
|---|---|---|
| **单页 JS 源码** | 建议 ≤ 46.6KB（超了页面打不开） | index **44.6KB** ⚠️ / detail **5.4KB** / history **3.2KB** / fav **3.2KB** / keyboard_circle **37.2KB** / keyboard_rect **37.1KB** |
| 单页 JS 编译产物 | ≈55KB 黑屏 | index **38.6KB** / detail **12.5KB** / history **8.6KB** / fav **8.6KB** / keyboard_circle **52.9KB** / keyboard_rect **53.0KB** |
| 图标占用 | ≤5KB | 已按最高压缩导出 |
| **HAP** | — | `entry-default-unsigned.hap` ≈ **8.38MB**（含 1.27MB 词库 + 图标资源）|

> 体积大头是 CrabKeyboard 拼音词典（≈3.9MB，放 `rawfile/`）。
>
> ⚠️ **lite 的包只增不减**：删掉资源后增量构建，HAP 大小**字节数都不会变**
> （实测删 357KB 壁纸后仍 8782401 B）。要真正瘦身必须**清 `entry/build` 全量重建** ——
> 那样才从 8.38MB 掉到 **7.15MB**。所以：
> `bash tools/build.sh debug clean`（第二个参数 `clean` 会先清 build 目录）。
> ⚠️ index 源码已到 46.6KB 经验线的 **~95%**，但**编译产物只 39.9KB**（离 55KB 黑屏线还远）——
> 真正的红线看产物。**再加功能优先开新页面**，别往 index 堆。
> 大文件全部放 `rawfile/` —— 它们不占页面体积预算，需要时用 `@system.file` 异步读取。

### 4.2 CrabKeyboard 集成说明（上游 MIT，见 §九）

上游仓库：`https://github.com/crabPangXie/crabKeyboard`（本机解包副本在 `G:\Huawei_Lite_wearable_profile\_ref\crab_dl`）。

**本工程严格按官方《接入步骤》接入，键盘代码零改动**——键盘文件与上游
**逐字节一致**（`tools/vendor/crabKeyboard/*.orig` 留有上游副本，可随时 `cmp` 校验）。

> **唯一一处例外**：方表页 `keyboard_rect/keyboard.hml` 里 pyShadow 的 `width: 466px` → `408px`。
> 上游方表页漏改了这一处（其余 466 都改成了 408）；而 `pyShadow.png` 的可见像素铺满整幅 466
> （实测 x≥408 处仍有 1972 个可见像素），直接用会在 408 屏上右溢 58px。详见文末说明。

**上游其实带了两套键盘页**（官方 `config.json` 里 `deviceType` 都只声明 `liteWearable`），本工程**两套都接**：

| 上游页 | 目标设备 | 键位底图宽 | 平移上限 `maxLimit` | 进度条基准 |
|---|---|---|---|---|
| `pages/keyboard_circle/keyboard` | 圆表 466×466 | 570（符号 741） | −104 / −275 | 165 |
| `pages/keyboard_rect/keyboard` | **方表 408×480** | 570（符号 741） | **−162 / −333** | **136** |

> 两页的 JS 差异只有 4 处：`numOfLists 330→370`、点击命中 `(globalX-31)/75 → (globalX-10)/75`、
> `aniPos+466 → aniPos+408`（4 处）、`maxLimit -275/-104 → -333/-162`（3 处）+ `move(466→408)`；
> CSS 整套换成方表版（`.progress left:142`、`.delete left:318+85=403`、
> 取消键 `left:35+94=129` / 确认键 `left:293+80=373` 两侧各留 35 ……408 内全部落位）。

| 官方步骤 | 本工程落地 |
|---|---|
| 1. 复制字典文件 | `entry/src/main/resources/rawfile/pinyinDictV5_20260416/`（目录名与 `key*/value*.dat` 文件名保持原样） |
| 2. 复制键盘页面 | `pages/keyboard_circle/`（圆表）+ `pages/keyboard_rect/`（方表），各含 `keyboard.hml/.css/.js` |
| 3. 复制公共素材 | `common/keyboard/`（含 `lookupDictV5.js`；`common/` + `circle/` + `rect/` 三套图，目录结构与文件名保持原样） |
| 4. 注册页面 | `config.json` → `module.js[0].pages` 加 `"pages/keyboard_circle/keyboard"` 与 `"pages/keyboard_rect/keyboard"` |

**从业务页面打开键盘**（官方文档《从业务页面打开键盘》）：主页 `pages/index`
用 `Router.replace` 传 `targetPage` / `targetKey` 等参数，键盘完成后由键盘自己
`Router.replace` 回写目标页面的同名字段。**用哪一页由主页按屏形决定**：

```js
// index.js → applyMetrics()：读 @system.device 的 screenShape
kbPage = (screenShape === 'rect') ? '/pages/keyboard_rect/keyboard'   // 方表 408×480
                                  : '/pages/keyboard_circle/keyboard'; // 圆表 466

router.replace({
  uri: kbPage,                          // 圆表 / 方表 自动二选一
  params: {
    targetPage: '/pages/index/index',   // 输入完成后返回的页面
    backPage:   '/pages/index/index',   // 取消编辑时返回的页面
    targetKey:  'trInput',              // 目标页面 data 里接收输入的字段名
    prompt:     '输入要翻译的文字',
    maxLen:     0,
    forbidden:  '',
    allowNewline: false,
    keyType:    0                       // 0 中文 / 1 小写 / 2 大写 / 3 符号
  }
});
```

> ⚠️ **`deviceType` 必须保持上游的 `["liteWearable"]`**。
> CrabKeyboard 是 Lite 专用组件（官方 `config.json` 只声明 `liteWearable`）。
> 若把它改成同时声明 `wearable`，同一份 HML 会被标准 ArkUI 工具链按另一套规则校验，
> 直接报 `ERROR ... The 'list-item' tag can have only one child node`（上游候选弹窗里
> 一个 `list-item` 挂了 4 个 `<text>`，这在 lite 下是合法的）→ **BUILD FAILED**。
> 这不是组件的问题，是声明了不该声明的设备类型。

> ⚠️ **键盘是 Lite 运行时专用**：其布局依赖 lite 的 stack 语义（子节点直接吃 `left/top`），
> 键位底图 570px 宽于屏幕（圆表 466 / 方表 408），靠 `left` 左右平移才能看到全部按键。
> 本机只有 **wearable（非 Lite）模拟器**，在该运行时下 `left/top` 需要显式 `position` 才生效、
> 且「比父容器宽的子节点」会丢失 `left`，所以**键盘在模拟器上无法正确渲染、也无法验证**。
> 结论：**键盘相关功能一律真机验证**，不要用模拟器判断。

> ⚠️ **方表页对上游的唯一改动（pyShadow）**：`keyboard_rect/keyboard.hml` 第 15 行
> `width: 466px` → `408px`。上游方表页其余 466 都改成了 408，唯独漏了这一处；
> 而 `pyShadow.png` 是 466×35 且**可见像素铺满整幅**（解码 alpha 实测：x≥408 处仍有 1972 个
> `alpha>8` 的像素），照原样用会在 408 屏上右溢 58px。改成 408 后等比压到 87.5%，
> 作为「拼音候选栏下方的一层阴影」肉眼无差。**除此之外方表页与上游逐字节一致。**

> ℹ️ 顺带记录：上游**圆表页**的惯性函数里残留了一处方表常量
> （`keyboard_circle/keyboard.js` 第 708 行 `maxLimit=this.keyType==3?-333:-162`，
> 同函数上面几行的 `maxLimit` 才是圆表的 −275/−104）。这是上游自己的不一致，
> 影响仅在「惯性甩动」的边界，本工程**未改动**（保持零改动原则）。


### 4.3 代码铁律（踩坑换来的）

- **零正则**：JS 里不出现任何正则字面量（该引擎不支持 → 整页黑屏）。字符串处理一律 `split` / `indexOf` / `charAt` 循环
- **回调内不能用 `this`**：必须用方法体第一层的闭包变量（否则运行时抛错，且常被框架吞掉，表现为「数据永远出不来」）
- **事件用裸名**：`onclick="fn"`；`{{}}` 只能绑定 data 字段（不能绑方法名）
- **一律 flex 布局**：不支持 `position`；`left/top` 只在 `stack` 子节点上生效
- **禁用 CSS 伪类 / 子选择器 / 属性选择器**（会导致构建失败）
- **同族元素差异用独立 class**：`class="{{x}}"` 数据绑定不被 ace-loader 支持
- **容器必须有固定尺寸**：lite 里没有固定高度的容器可能整块不渲染
- **尺寸只留一处来源**：HML 里注入了 `{{screenW}}/{{screenH}}` 的容器，CSS 里**绝不能再写死**另一套尺寸。
  本工程 `.root`(stack) 与 `.page` 都靠注入（方表 408 / 圆表 466）；
  lite 的 stack 子节点默认落 `(0,0)` 且**不会自动居中**，所以要居中的内容必须自己包一层
  「注入全屏尺寸 + `flex-direction:column` + `justify/align:center`」的 div（即 `.page`），
  并显式给 `top:0;left:0`。曾因 `.page` 写死 `466×466` 导致方表上内容偏右 ≈29px（见 §8.9）
- **`list-item` 只能有 1 个子节点**（见 §4.2 ④）
- **读 `rawfile` 有三条经验，前两条是硬约束**（详见 §8.10）：
  1. **URI 必须带 `/app`**：`internal://app/rawfile/<name>`。写成 `internal://rawfile/<name>`
     会**读不到**（不报错）。
  2. **`@system.file.readText` 单次至多读 4KB**（官方 `length` 默认 4096，超出报错误码 302
     「要读取的文件内容超过 4KB」）。**大文件必须分块循环读**（`position` 每轮 +4096），
     否则只拿到前 4KB，还以为读成功了。
  3. **但「分块读全」只是下策**：119KB 要 30 次 I/O，真机上一两秒才就绪
     （表现为「第一次查词没结果、过一会才出来」）。大文件应像本工程 `dict.txt` 那样
     **「建小索引 + 按需读命中的那一段」**（见 §4.5），查一次只要 2 次 I/O ——
     螃蟹键盘读 3.9MB 拼音词典也是这个套路。
- **页面首屏不等回调**：先把界面渲染出来，再异步取数据

### 4.4 网络取数

- 统一封装 `getJson`，**带 10 秒超时**，保证只回调一次
- 失败时把原因透出到界面：`超时未响应` / `网络失败 code=N` / `返回内容不是 JSON`
- 联网翻译链路：**有道词典（多义项）→ 失败则 MyMemory 整句翻译**；本地模式走内置词库
- 并发 fetch 在 lite 真机会卡死 → 必须串行

### 4.5 离线词典的数据组织与检索（稀疏索引 + 按需读）

> ⚠️ 核心约束：`readText` 单次至多 4KB。词库扩到 5000 词后 `dict.txt` 有 295953 B，**整表读要 73 次 I/O**，
> 真机上要一两秒才就绪 —— 表现就是「第一次查词查不到、过一会才又出结果」。
> 所以本工程**不整表读**，改成「索引 + 按需读」。

- `dict.txt`：一行一条 `单词|音标|释义`，**按单词 ASCII 升序**；释义用**双空格**分隔多个义项
- `dict.idx`（2782 B）与 `dict_cn.idx`（1443 B）：**稀疏行偏移索引**，由
  `python tools/gen_dict_idx.py` **贪心按字节分段**生成（每段 ≈1.5KB，自动调优保证
  「两段 ≤ 4KB」，不受个别超长词条影响）。格式：
  - 第 1 行头：`<dict.txt 总字节数>|<总行数>|<采样点数>`（供运行时**完整性自校验**，
    对不上就拒绝使用、退回极小兜底，绝不拿残缺索引静默查错）
  - 之后每行：`<该行字节偏移>|<该行首单词>`
- **查词只要 2 次 I/O**：
  1. **启动时**读 `dict.idx` / `dict_cn.idx`（各 1 块，几乎瞬间就绪）
  2. **每次查询**：在采样点上二分 → 只读命中那**两段**（≈1.9KB / 最大 2.2KB，1 块）→ 段内线性找
  - 读「两段」而不是一段，是为了覆盖 `w` 正好落在段边界、其前缀命中候选在下一段首行的情况
- **内存占用**：从「整表常驻 119KB」降到「索引 ≈2KB + 当前段 ≈2KB」，对 512KB RAM 友好得多
- 采样点**一律落在行首**（行首必是 ASCII 字母），所以 `position` 永远不会切在多字节 UTF-8 字符中间
- 未命中时的**前缀回退**：词库升序，所以「第一个 > w 的行」才是前缀命中候选
  （如输入 `abando` → 命中 `abandon`），与旧整表二分的行为完全一致
- `phrase.txt`：`中文|英文|全拼|首字母;` 分隔，查中文短句用（150 条 / 8134 B，一次性建表后复用）
- **中译英（dict_cn.txt + dict_cn.idx）**：由 `tools/gen_dict_cn.py` 从释义中抽取中文词
  （去词性标记、按标点切分、过滤噪声与全角引号），生成 `中文词|英文1,英文2`（9799 词 / 183KB），
  与英汉词库**共用同一套 `lookupIn`**（泛化后传索引/总量/URI 即可）。
  查询顺序：整句先查短语表 → 没命中再查反查表（单词）
- **加载入口仍统一走 `readRawfile(name, minLen, cb)`**，它同时解决两件事：
  ① **候选 URI 依次尝试**（`internal://app/rawfile/…` → `internal://rawfile/…`）；
  ② **分块循环读**（每块 4096 B、`position` 逐块推进、块间 `setTimeout(…, 0)` 让出 runtime）。
  成功后会把实测可用的前缀记进 `RAWFILE_PREFIX`，供 `dictLookup` 按需读 `dict.txt` 复用同一套 URI
- **回归验证**：`node tools/test_dict_idx.js` —— 用 Buffer 切片模拟 `readText` 的字节语义，
  把 2000 个词 + 全部前缀 + 随机串（共 6000+ 探针）与「整表线性」结果逐条比对
- 改词库后记得重建索引：`python tools/gen_dict.py 5000`（末尾自动重建 `dict.idx`）；
  中文反查表用 `python tools/gen_dict_cn.py`（从释义抽中文词，末尾自动重建 `dict_cn.idx`）；
  **或** 只重建索引：`python tools/gen_dict_idx.py dict.txt dict_cn.txt`

---

## 五、数据来源

| 内容 | 来源 | 说明 |
|---|---|---|
| 英→中 词条（多义项） | 有道词典 `dict.youdao.com/jsonapi` | 只取英汉词典，控制响应体积 |
| 中→英 词条 | 有道词典（汉英词典） | 同上 |
| 整句翻译兜底 | MyMemory `api.mymemory.translated.net` | 免密钥、GET |
| **离线 5000 词（音标 + 多义项）** | 词频序取 COCA 前 6500 候选、成功取 5000，词条抓自有道 ec 词典 | 由 `tools/gen_dict.py 5000` 生成，可重跑 |
| 拼音词典（3.9MB） | CrabKeyboard 上游 `pinyinDictV5_20260416` | 未改动 |
| 中文短语 | 本地 `rawfile/phrase.txt`（150 条）| 离线可用 |
| 壁纸 | 必应每日一图（构建期下载转 PNG 打包）| `python tools/fetch_bing_wall.py` 换图 |
| 菜单图标 | Weardict 原包还原（`*.png.bin` = 8B 头 + RGBA 原始像素）| `python tools/reverse/bin_to_png.py` |
| 历史 / 详情 / 笔记 | 应用内 `nx_history.txt`、`nx_last.txt`、`nx_fav.txt` | 各 ≤2KB，一次读写 |

> 所有在线内容仅用于展示，不存储；版权归各平台所有。

---

## 六、构建与安装

**环境**：DevEco Studio 6.1.1（`hwsdk.dir` 指向 `…/DevEco Studio/sdk`），`compatibleSdkVersion: 4.0.0(10)`。

```bash
# 方式一：DevEco Studio 打开工程 → 配置签名 → Run

# 方式二：命令行（用 DevEco 自带 node；注意要清掉 NODE_OPTIONS，否则会被外部 shim 干扰）
export DEVECO_SDK_HOME="D:/Devceo Studio 6.1.1/DevEco Studio/sdk"
unset NODE_OPTIONS
"D:/Devceo Studio 6.1.1/DevEco Studio/tools/node/node.exe" \
  "D:/Devceo Studio 6.1.1/DevEco Studio/tools/hvigor/bin/hvigorw.js" \
  --mode module -p product=default -p buildMode=debug assembleHap --no-daemon
```

产物都落在 `entry/build/default/outputs/default/`：

| 文件 | 内容 | 说明 |
|---|---|---|
| **`entry-default-unsigned.hap`** | 内含 `entry-default-signed.bin` | **lite 真机装这个** —— `tools/build.sh` 安装的就是它 |
| `entry-default-signed.hap` | 同上 + 外层签名 | 需要带外签名的包时用 |
| `bin/entry-default-*.bin` | Lite 运行时镜像本体 | 上面两个 hap 只是给它套壳（`unzip -l` 各只有 1 个条目，属正常） |
| `app/entry-default.hap` | 完整 `config.json` + 资源 + js | 非 Lite 壳，DevEco 直接 Run 时用 |

> ⚠️ 若在同目录看到 `entry-default-lite-unsigned.hap`，那是**更早某次构建**留下的旧包
> （当前 DevEco 6.1.1 + hvigor 的 `assembleHap` 不再产出这个文件名，也不会刷新它）——
> 拿产物时**看时间戳**，别装到旧包。
> 包均为**未签名**，需用你自己的开发者证书签名后再安装。
>
> ⚠️ **2026-10-01：调试证书丢失** —— `build-profile.json5` 原引用的
> `15151Debug.p7b` 与 `2 (1).cer` 已不在（下载目录被别的应用的证书覆盖）。
> 现已把原配置备份为 **`build-profile.json5.bak`**，并**临时清空 `signingConfigs`**
> （所以当前产出 unsigned 包 —— 本工程真机装的本来就是这个）。
> **恢复签名**：用 `G:/p12和cer/LiteTranslate/maodou.csr` 去 AGC 重新申请 Debug profile + 证书，
> 再把 `.bak` 里的 `signingConfigs` 段恢复、路径指向新文件即可。

重跑数据：
```bash
python tools/gen_dict.py 5000     # 英汉词库（复用 .dict_cache.json 缓存，只补缺失词条）
python tools/gen_dict_cn.py       # 中→英反查表（自动重建 dict_cn.idx）
node tools/test_dict_idx.js       # 离线回归：两套索引与整表线性逐条比对
```

---

## 七、已知限制

| 限制 | 说明 |
|---|---|
| **模拟器 ≠ 真机** | 本平台只有 wearable 模拟器（没有 Lite 模拟器）。下表能力在**真机可用、模拟器不可用**，不要据此判断功能是否可用：`$app`（读写 app.js 导出）、`@system.file`（文件/rawfile 读写）、表冠旋转事件、运行时取图后渲染 |
| **键盘必须真机验证** | CrabKeyboard 是 Lite 专用组件：布局依赖 lite 的 stack 语义，键位底图 570px 宽于屏幕 466px、靠 `left` 平移才能看到全部按键。非 Lite 模拟器下会渲染错乱且平移无效（见 §4.2）——**键盘相关功能一律真机验** |
| **键盘页编译产物 ~53KB** | 圆表 52.9KB / 方表 53.0KB（源码 37.2KB / 37.1KB，均低于 46.6KB 建议线）；Babel 降级后与历史自研键盘页（54.5KB）同一水位 |
| **表冠交互** | 模拟器没有注入手段，只能真机验证 |
| **键盘按屏形分两页** | 圆表 `keyboard_circle`（466）/ 方表 `keyboard_rect`（408），**两页均为上游原生**，主页按 `@system.device` 的 `screenShape` 自动二选一（见 §4.2）。**翻译主页也已适配方表 408×480**（尺寸全部注入、不写死） |
| **离线词典覆盖面** | 只收 COCA 高频 5000 词 / 9799 个中文词，**整句或生僻词**查不到属正常，切「联网」即可 |

---

## 八、开发笔记（踩坑集）

1. **单页体积是硬闸门**：超限的表现不是编译报错，而是**页面打不开**（点进去黑屏/无反应）。
   排查顺序：先跑快照自测 → 再看页面注册 → 再查首屏时序 → 最后才怀疑路由。
2. **`deviceType` 不要乱加**：CrabKeyboard 官方 `config.json` 只声明 `liteWearable`。
   一旦本工程也声明 `wearable`，同一份 HML 会被标准 ArkUI 工具链按另一套规则校验，
   直接 `ERROR ... The 'list-item' tag can have only one child node`（上游候选弹窗一个 `list-item`
   挂了 4 个 `<text>`，lite 下合法）→ **BUILD FAILED**。保持 `["liteWearable"]` 后，
   **原版组件一次编译通过，零改动**。
3. **不要在非 Lite 运行时上「修」Lite 组件**：lite 靠隐式 stack 语义吃 `left/top`；标准运行时需显式 `position`，
   而且「比父容器宽的子节点」会丢掉 `left`（键位底图 570px > 屏 466px 正属此类）。
   模拟器上看到的错乱由此而来 —— 结论是**键盘功能只认真机**，不要为模拟器改组件。
4. **`fileApi` 要在渲染前初始化**：否则用到它的方法一执行就 `TypeError`，整页崩。
5. **删代码后必做「死调用」自检**：按块删除容易连带吞掉紧邻的方法，编译器不会报，运行时才炸。
6. **不要按机型字符串硬判设备能力**：型号格式不可控，容易误判；优先按「能拿到什么结果」设计兜底。
7. **hvigor 命令行构建要先 `unset NODE_OPTIONS`**：本机 CLI 注入的 `node-language-shim`
   会劫持 `fs.rm` 走回收站，hvigor 清目录时会 `ETIMEDOUT` 失败。
   另外**绝不能把 hvigor 输出接 `head`**：SIGPIPE 会在构建中途掐死它，
   于是「看起来构建跑完、其实装的是旧包」，白折腾好几轮 —— 先落日志再 grep。
8. **诊断靠 `console.info` + hilog**：`hdc shell hilog -x | grep <标记>`。
   `hdc shell uinput -T -c/-d/-m/-u` 可做触摸注入，但**实测时灵时不灵**，别拿它下结论；
   起点也别贴屏幕右缘（会触发系统返回手势把应用滑回桌面）。
9. **方表（408×480）上主页内容偏右的根因 = 尺寸注入不对称**：
   `.root`(stack) 用了 `{{screenW}}/{{screenH}}` 注入（方表 408），但 `.page` 在 CSS 里写死 `466×466`。
   lite 的 stack 子节点默认落 `(0,0)`、**不会自动居中**，于是 466 宽的 `.page` 在 408 屏上右侧溢出 58px，
   内部内容按 466 居中 → 内容中心 233px，而屏中心只有 204px → **视觉偏右 ≈29px**。
   修法：`.page` 改为注入尺寸 + 显式 `top:0;left:0`，CSS 里删掉所有写死宽高；
   toast 同理（CSS 固定 `width:300px`，JS 算 `(w-300)/2` 注入 `left`）。
   **教训：只要页面上有一处写了 `{{screenW}}`，整条链路上的容器就都不能写死尺寸。**
10. **「本地词库用不了」有**两个**根因，必须同时修（只修一个仍然用不了）**：
    - **根因 A：`readText` 单次最多读 4KB。**
      官方 `@system.file.readText`：`length` 参数「默认值为 **4096**」，fail 错误码
      **302 = 要读取的文件内容超过 4KB**。所以**不传 `length` 只拿到前 4KB**
      （甚至直接 fail）。本工程 `dict.txt` 有 **119460 B**，旧实现只读到前 4KB ≈ 65 个词，
      而且 4096 > 旧 `minLen`(1000) 被**误判成「读成功」**——所以界面看起来正常，
      但查啥都没有（只剩词库开头 a/b/c 那几个词）。
    - **根因 B：URI 少写 `/app`。** `internal://rawfile/dict.txt` 这种写法下
      `readText` **读不到**。（⚠️ 这条**未单独验证**——当时读不到，也可能是根因 A 的
      4KB 截断所致，二者无法区分。但两个真机跑通的实证都写的是带 `/app` 的
      `internal://app/rawfile/…`，故以它为首选、另一种作兜底候选。）
    - **正解 = 带 `/app` 的 URI + 分块循环读**：
      `internal://app/rawfile/dict.txt`，每块 4096 B，`position` 逐块 +4096，
      块间 `setTimeout(step, 5)` 让 runtime 喘口气（Lite 一次性吞几十 KB 会卡死 UI，
      甚至被看门狗重启设备）。`dict.txt` 119KB ≈ 30 块；`phrase.txt` 8KB ≈ 2 块。
    - **第三方实证**：① 参考 app「腕上词典 6.4.0」的 `readNormalText` 先 `file.get()` 取长度、
      再循环 `readText({position, length:4096})`；② 螃蟹键盘 `lookupDictV5.js` 读 `key*.dat` /
      `value*.dat` 也是显式传 `position`/`length` 分段读。两者都能在 Lite 真机上正常出词。
    - **坑中坑**：EOF 在部分固件上走 `fail` 而不是 `success` —— `fail` 要按「读毕」处理
      （返回已累积内容），不能当失败丢掉；`position` 要按**请求量**推进而不是返回文本长度
      （部分固件返回值不可靠）。
    - **教训：`readText` 读失败/读不全都不会有任何报错，只能靠「读到的长度」自检。**
      所以 `minLen` 要设成接近文件真实大小，用来把「只读到 4KB」和「真读全」区分开。
11. **方表要接上游的 `keyboard_rect`，不要硬改 `keyboard_circle`**：
    上游本就带两套键盘页，`keyboard_rect` 是 408 专用（`maxLimit −162/−333`、进度条基准 136、
    取消键 `35+94` / 确认键 `293+80` 两侧各留 35…… 408 内全部落位）。两页 JS 只差 4 处常量。
    硬改圆表页要动十几个绝对坐标、还得自己重推平移数学，**风险远大于直接接入方表页**；
    主页按 `screenShape === 'rect'` 二选一即可。
    唯一对上游的改动：方表页 pyShadow 的 `466px → 408px`（上游漏改，理由见 §4.2）。
    另注意：`screenShape` 与「型号字符串」不同，是运行时能力探测，不属 §8.6 的机型硬判。
12. **「分块读全」能救可用性，但救不了速度 —— 大文件要走「索引 + 按需读」**：
    4KB 上限修好之后，`dict.txt`(119460 B) 确实能读全了，但代价是 **30 次 readText**
    （加块间 `setTimeout`），真机上的表现变成「第一次查词查不到、过一会才又出结果」，体验很差。
    改成：**构建期生成稀疏行偏移索引 `dict.idx`（1666 B / 125 个采样点，每 16 行一个）→
    运行时先读这 1 块索引 → 在采样点上二分 → 只读命中的那两段（≈1.9KB，1 块）→ 段内线性找**，
    查一次词只要 **2 次 I/O**（30 次 → 2 次）。附带好处：内存从「整表常驻 119KB」
    降到「索引 ≈2KB + 当前段 ≈2KB」，对 512KB RAM 友好得多。
    三个必须注意的点：
    - `position/length` 单位是**字节**；采样点必须落在**行首**，否则会切坏多字节 UTF-8 汉字。
    - 「未精确命中时做前缀回退」（输入 `abando` → 命中 `abandon`）在段内扫描里要按
      「**第一个 > w 的行**」判断，而不是「最后一个 < w 的行」—— 用后者会丢掉前缀命中。
    - 要一次读**两段**而不是一段：否则 `w` 正好落在段边界时，它的前缀候选在下一段首行会漏掉。
    另：索引头带「总字节数 / 总行数 / 采样点数」，运行时三项自校验，
    对不上就拒绝使用（宁可退回几十条兜底，也不拿残缺索引静默查错）。
    离线回归：`node tools/test_dict_idx.js`（与整表线性结果零差异）。
13. **词库扩到 5000 + 中译英反查（dict_cn）**：
    - 扩容：`gen_dict.py` 本就支持传参，`python tools/gen_dict.py 5000`（缓存复用后
      实际只新抓 ≈1900 词，37 秒）。词库 295953 B / 5000 行，`goose` 这类词就进了。
    - **索引分段从「固定行数」改成「贪心按字节」**：固定 16 行采样在 5000 词下有两个隐患 ——
      索引本身膨胀到超 1 块；个别超长词条（148 B）把某段撑爆，「读两段」会撞 4KB 被截断。
      改成每段累积 ≈1.5KB 就切一刀，并**自动调优**（超了就收小阈值重切），
      任何文件都能保证「两段 ≤ 4KB」。
    - **中译英**：`gen_dict_cn.py` 从释义抽中文词（去词性、按标点切分、过滤噪声），
      生成 `dict_cn.txt`（9799 词 / 183KB，按中文升序）+ `dict_cn.idx`；运行时与英汉词库
      **共用同一个 `lookupIn`**（泛化后传 samp/total/uri）。查询顺序：整句先短语表 → 单词反查。
    - **坑**：中文抽取时全角引号会混进词条（`“或非”|nor`）—— BAD_CHARS 必须含全角标点。
    - **坑**：`gen_dict.py` 里调 `gen_dict_idx.main()` 时会把自己的 `sys.argv`（含 "5000"）
      泄漏过去被当成文件名 → 调用前要重置 argv。
    - 回归：`test_dict_idx.js` 泛化成对两份数据各跑「全量 + 前缀比对」，27873 探针 0 差异。

---

## 九、许可与反馈

本工程为个人项目，代码可自由参考。
键盘部分来自 **CrabKeyboard**（作者 crabKun，`https://github.com/crabPangXie/crabKeyboard`，**MIT License**），
**本工程对其未做任何源码改动**，严格按官方《接入步骤》原样接入。
上游副本保留在 `tools/vendor/crabKeyboard/`，可随时校验：

```bash
cmp tools/vendor/crabKeyboard/keyboard.js.orig entry/src/main/js/MainAbility/pages/keyboard_circle/keyboard.js
cmp tools/vendor/crabKeyboard/keyboard.hml.orig entry/src/main/js/MainAbility/pages/keyboard_circle/keyboard.hml
cmp tools/vendor/crabKeyboard/keyboard.css.orig entry/src/main/js/MainAbility/pages/keyboard_circle/keyboard.css
```
若使用到第三方接口，请遵守对应平台的使用条款。
