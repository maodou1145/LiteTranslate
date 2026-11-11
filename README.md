# 腕上词典 · 高考版（Weardict 高考版）

在华为 GT4 / FIT3 等轻智能手表（**HarmonyOS Lite Wearable**）上离线使用的英语词典。
词库为「维克多英语 · 高考词汇」11070 词，附带短语库、生词本、历史记录与联网翻译。

> 目录名 `LiteTranslate` 是历史遗留；2026-10-18 起工程已被「腕上词典 · 高考版」整体覆盖。
> 基于开源社区「腕上词典（Weardict）」二次开发，使用/分发请遵守 LICENSE 并保留 CREDITS 来源标注。

## 功能

| 模块 | 说明 |
|---|---|
| 离线查词 | 英→中：词、词性、音标、释义、例句、例句翻译；中→英：中文反查候选词 |
| 高考词库 | 维克多英语 · 高考词汇 11070 词 + 短语库，运行时**零网络** |
| 查词引擎 | 英→中 **lookupDictV5（devdemo）**：`key<d>.dat` / `value<d>.dat` 前缀树 + 字节级区间索引；中→英走 `cnidx/bNNN.bin` 反查桶 |
| 生词本 | 按词性分组（名词→动词→形容词…），组内 A–Z 排序，两级交互 |
| 短语检索 | `due to`、`look after` 等短语；命中词下方展示关联短语 |
| 变体匹配 | 大小写 / 连字符归一化（`xray` ↔ `X-ray` ↔ `x-ray`） |
| 历史记录 | 最近查词可回溯，条数可设 |
| 联网翻译 | 独立入口，MyMemory 免 key 接口，中英自动判向，手写 UTF-8 百分号编码 + 总超时 |
| 自研键盘 | 圆屏 / 方屏两套，中文拼音（V5 拼音词库 41 个 `.dat`）、英文大小写、符号、震动反馈 |
| 屏幕适配 | 466×466 圆屏 / 408×480 方屏，启动图标读屏动态居中 |

## 工程结构

```
LiteTranslate/
├── build-profile.json5 / hvigorfile.ts / oh-package.json5   # hvigor 工程骨架
├── entry/src/main/
│   ├── config.json                # bundleName / 12 个页面 / API / 权限
│   ├── js/default/
│   │   ├── app.js                 # 全局生命周期、常亮、页面状态保存
│   │   ├── pages/                 # 12 个页面（见下）
│   │   └── common/                # 路由、参数、词典读取器、键盘、图片
│   └── resources/rawfile/
│       ├── dictv5/en/             # ★ V5 英汉索引树（key/value dat，33 层）
│       ├── cnidx/                 # 中文反查桶（128 个 bNNN.bin）
│       ├── pinyinDictV5_20260416/ # 键盘拼音词库（41 个 dat）
│       └── inputMethod/           # 中文候选词
├── tools/
│   ├── gen_dict_v5.py             # ★ 高考词库 → V5 索引树 + 中文反查桶
│   ├── test_dict_v5.py            # 离线复现 V5 算法，验证查词命中
│   ├── dictsrc_gaokao/            # 旧 dic_a/dic_b + 52 个 map（仅作生成源，不打包）
│   └── convert_weici_to_watchdict.py  # 原始维克多 md → 旧 dic_a/dic_b 转换器
└── _packages/                     # 历次 .app 交付包（不纳入版本控制）
```

### 页面（`config.json` 注册 12 个）

| 页面 | 作用 |
|---|---|
| `index` | 启动页（读屏居中 + 建目录） |
| `home` | 首页菜单（查词 / 生词本 / 历史 / 联网翻译 / 设置 / 关于） |
| `search_keyboard/english/english` | 英文/中文输入键盘入口 |
| `search_word` | 查词执行页（V5 检索、结果组装、写历史） |
| `show_word` | 结果页（释义 / 例句 / 关联短语 / 加入生词本） |
| `wordbook` | 生词本（词性分组） |
| `history` | 历史记录 |
| `settings` | 设置（常亮、历史条数、自动搜索等） |
| `about` | 关于（版本、团队、引擎、开源二维码） |
| `keyboard_circle` / `keyboard_rect` | 圆屏 / 方屏螃蟹键盘 |
| `net_translate` | 联网翻译结果页 |

## 词库：V5 格式（对齐 devdemo 的 `lookupDictV5.js`）

- 来源实现：`kqakqakqa/hmlitewearable_devdemo` → `lookupDictV5.js`；本工程读取器为 `common/dictv5.js`。
- 目录：`entry/src/main/resources/rawfile/dictv5/en/`（英→中主词库，A/B 两库生成时合并）。
- 文件：`key<d>.dat` = 深度 d 各节点的子条目块，`value<d>.dat` = 深度 d 各节点的取值，均为 UTF-8。
- 条目：`<子字符><base94(偏移)>\x1f<base94(长度)>`；叶子为 `_<偏移>\x1f<长度>`；块间 `\x1e`。
- 值：`A|词|词性|音标|释义|例句|例句翻译|关联短语…` 或 `B|词|释义|关联短语…`；查询键统一归一化（去连字符/撇号/空格）。
- 检索：`depth=0` 分块读全 `key0.dat` → 逐字符下钻 → `readText(position, length)` 精确取块 → `value<d>.dat` 取值。
- 设备路径：`internal://app/rawfile/dictv5/en/...`（**源码在 `resources/rawfile`，不要写 `assets/...`**）。
- 中文反查：不是 V5 树，是 `rawfile/cnidx/bNNN.bin` 桶（首字码点 % 128），行格式 `中文词|英文|词性|释义摘要`；旧版代码引用了它但**文件从未生成**，本次一并补齐。
- 生成器 / 自测：`python tools/gen_dict_v5.py` → `python tools/test_dict_v5.py`（37 项命中检查）。
- ⚠️ 词库数据版权归原始权利人（维克多英语等），**不在 MIT 许可内**，仅供学习研究。

### 旧格式（历史，已不再由运行时读取）

`dic_a.bin`（5 字段 `词|词性|释义|例句|例句翻译`）、`dic_b.bin`（2 字段 `词|释义`）
+ 52 个 `dic_<a/b>_<首字母>_map.bin` 二级索引。已从 `js/default/common/dict/` 移到
`tools/dictsrc_gaokao/`（只作生成源，不进包），另在 `.workbuddy/backup/20261108/dict_bin/` 留有备份。

## 构建与安装

> **构建由毛豆本人手动执行**；AI 只改源码并提交，不跑 hvigor / 不打包 / 不签名。

### 命令行（已验证可跑）

```bash
export MSYS_NO_PATHCONV=1 DEVECO_SDK_HOME="D:/Devceo Studio 6.1.1/DevEco Studio/sdk"
unset NODE_OPTIONS CODEBUDDY_SAFE_DELETE_ENABLED CODEBUDDY_SAFE_DELETE_SANDBOX OHOS_BASE_SDK_HOME
export PATH="/d/Devceo Studio 6.1.1/DevEco Studio/jbr/bin:/d/Devceo Studio 6.1.1/DevEco Studio/tools/node:/usr/bin:/mingw64/bin:/c/Windows/system32:/c/Windows"
"D:/Devceo Studio 6.1.1/DevEco Studio/tools/node/node.exe" \
  "D:/Devceo Studio 6.1.1/DevEco Studio/tools/hvigor/bin/hvigorw.js" \
  --mode project -p product=default -p buildMode=release assembleApp --no-daemon
```

四个必配项：`hvigor/hvigor-config.json5` 与 `oh-package.json5` 的 `modelVersion: "6.1.1"`、
`build-profile.json5` 的 `runtimeOS: "HarmonyOS"` + `compatibleSdkVersion: "4.0.0(10)"`、
`local.properties` 的 `hwsdk.dir`。

- ⚠️ PATH 必须带 `jbr/bin`（否则 `LegacyPackageHap` 报 `spawn java ENOENT`）。
- ⚠️ 必须 `unset NODE_OPTIONS`（safe-delete shim 会让 `fs-extra.remove` 超时，假报 00308018）。
- ⚠️ 不要把 hvigor 输出接 `head`（SIGPIPE 掐死构建）。
- ⚠️ 用 **release** + `assembleApp`；debug 不产 `.bc`，不可用于交付。

### 交付与安装

- 交付物是 **`.app`**（外层 zip，内含精简 hap + pack.info），不是 `.hap`。
- `signingConfigs` 为空 ⇒ 产出未签名包；安装需 `node <hap-sign-utils>/sign-app-to-hap.js <in.app> <p7b> <out.hap>`（输入必须是 `.app`），或经应用调测助手签名安装。Lite 不能直连 DevEco 安装。
- 产物位置 `build/outputs/default/*.app` → 拷到 `_packages/`。

### Lite Wearable 硬约束

| 约束 | 说明 |
|---|---|
| **禁止正则字面量** | jerry-snapshot 不支持 Regexp ⇒ 该页不产 `.bc` ⇒ 真机黑屏，构建仍显示 SUCCESSFUL |
| `readText` 单次 ≤4096 B | 大文件按 `position` + `length` 分段；`length` 必须夹到剩余字节数 |
| rawfile 路径带 `/app` | `internal://app/rawfile/<name>` |
| 单页 JS / 快照堆 | 编译产物 48KB（api10 以下）、快照堆 ≈64KB；超限编译失败或黑屏 |
| 网络 / 震动 / 传感器 | 函数内惰性 `require()`，顶层 import 会静默失效 |
| CSS | 不支持伪类 / 子代选择器 / `class="{{x}}"` / `%` 宽高；div 容器宽高要写死 |
| 模块级状态 | `onInit` 必须重置；用代际计数而非布尔存活标记；关键读链挂超时兜底 |

## 来源与许可

- **来源**：详细致谢见 [CREDITS.md](CREDITS.md)（原版 Weardict / 作者 LaoShui、维克多词库、devdemo / crabKeyboard、开发 Skill 等）。
- **许可**：本仓库是原版 **Weardict**（LaoShui）的衍生作品，整体按 **Wrist Dictionary Non-Commercial License v1.0** 授权，**仅限非商业用途**。详见 [LICENSE](LICENSE)。
- **词库**：版权归维克多英语等原始权利人，不在任何开源许可内，仅供个人学习研究。
- **免责声明**：个人学习研究作品，与原作者/版权方无隶属关系；如侵权请提交 Issue，确认后立即删除。
