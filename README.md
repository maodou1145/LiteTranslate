# 腕上词典 · LiteTranslate

> 鸿蒙 Lite Wearable（轻量穿戴，JS FA / API 10）上的**离线英汉词典**。
> 完全离线、不联网、不收集任何个人信息。

为 466×466 圆屏与 408×480 方屏手表设计：11 个页面，含中英互查、常用词、词形联想、
单词笔记、搜索历史、自定义键盘与原生 `<list>` 主页。

---

## 分支说明

| 分支 | 适用设备 | 说明 |
|---|---|---|
| `master` | 408×480 方屏 / 466×466 圆屏 | 主线版本，本文档描述的功能集（含常用词、词形联想、自定义收藏夹等） |
| `tiny-v3.0.1` | **HUAWEI WATCH GT 4 / HUAWEI WATCH FIT 3（GT4 / FIT3）专用** | 专门为 GT4 / FIT3 适配的精简分支：移除词形联想（forms）与常用词，词典裁剪至 top-20k + 考纲标签 |

---

## 功能

| 功能 | 说明 |
|---|---|
| 英文查词 | 词典树索引（base94 偏移）+ 词形还原（lemma）+ 词形联想（复数/三单/过去式/过去分词/现在分词/比较级/最高级/形容词/名词派生） |
| 中文反查 | 拼音/中文首字前缀索引 → 英文候选 → 查完整词条，候选带释义预览 |
| 常用词 | 职业 / 月份 / 节日 / 星期 / 季节 / 身体部位 / 家庭成员 / 学科 / 颜色 / 数字 / 国家 11 类共 191 条常用词汇 |
| 单词笔记 | 自定义收藏夹：新建/重命名/删除收藏夹，长按移除单词，点击进词条详情 |
| 搜索历史 | 英文/中文搜索记录，可设上限、一键清空 |
| 词典设置 | 搜索偏好、扩展词库（约 2.7 万条词/短语）、历史/中文上限、屏幕常亮、息屏保活、清除历史等 |
| 表冠 | 列表页支持旋转表冠滚动（crown slider 补焦） |
| 离线键盘 | CrabKeyboard v2.0.0-patch03 圆屏/方屏两套自绘键盘：中文拼音、小写、大写、符号四面板，按键震动/上滑输入/点击放大提示，flash 轻量拼音词库 |
| 关于 | NexusBox 风格卡片：开发人员、鸣谢、更新日志、开源许可（二维码）、隐私政策 |

### 页面清单（11 页）

`index`（原生 `<list>` 主页，7 入口） / `search_word`（一体候选搜索） / `show_word`（词条详情） /
`forms`（词形联想列表） / `common_words`（常用词分类） / `wordbook`（笔记） / `history`（历史） / `settings`（设置） / `about`（关于） /
`keyboard_rect` / `keyboard_circle`（方/圆屏键盘）

---

## 数据与词库

词库全部位于 `entry/src/main/resources/rawfile/`，随包离线分发：

| 目录 | 内容 | 规模 |
|---|---|---|
| `dictv5/en` | 高考 A 库（带出处例句） | 10,961 条（含 3,611 短语） |
| `dictv5/en_b` | ECDICT 常用词 + 短语（补词性/音标/例句，已去冷门词） | 27,439 条（19,439 词 + 8,000 短语） |
| `dictv5/cn` | 中文反查前缀索引 | 约 9.1 万前缀键 |
| `lemma/b0..b255.txt` | 词形还原桶（变形 → 原形） | 约 2.8 万条 |
| `word_forms/b0..b1023.txt` | 词形联想桶（保留单词 1:1，原形 → 词形变化 + 形容词/名词派生） | 26,789 条 |
| `common_words/<id>.txt` | 常用词分类词汇（word\|中文，11 类） | 191 条 |
| `pinyinDictV5_flash1001` | 键盘拼音词典（CrabKeyboard flash 轻量版，单字+双字） | 25 文件 / 约 1.14 MB |

### 词典格式（V5）

- 索引树 `key<d>.dat / value<d>.dat`，base94 编码偏移与长度，`\x1f` 分隔条目、`\x1e` 分块；
- 值格式：`A|词|词性|音标|释义|例句|例句翻译`，多条例句以 `\n` 分行；
- 单次 `@system.file` `readText` 上限 4096 字节，统一采用「首块显式 4096 → 降级 1024 → 裸读」策略。

### 生成工具（`tools/`）

| 脚本 | 作用 |
|---|---|
| `gen_dict_v5.py` | 生成 `dictv5/en`（A 库，含例句） |
| `gen_dict_b.py` | 生成 `dictv5/en_b`（ECDICT 5 万词 + 2 万短语） |
| `gen_exam_vocab.py` | en_b 扩充（只加不减）、补词性/音标/例句、lemma |
| `gen_dict_cn.py` | 生成中文反查库 `dictv5/cn` |
| `gen_examples.py` | 三源例句抽取（open-learner-dict / KyleBing / BNC_COCA） |
| `gen_word_forms.py` | 生成词形联想库 `word_forms` |
| `optimize_dict.py` | 词库瘦身：en_b 去冷门词/技术短语 + 同步重建 word_forms / lemma / cn |
| `test_dict_v5.py` | 词典树读写自检 |

---

## 构建

需要 DevEco Studio（HarmonyOS SDK，API 10+）与 hvigor。**必须 release 构建**（debug 不产 `.bc`）。

```bash
# 1. 配置 local.properties 的 hwsdk.dir 指向本机 SDK
# 2. hvigor-config.json5 / oh-package.json5 需 modelVersion "6.1.1"
# 3. 命令行 release 构建（示例为 Windows）
export DEVECO_SDK_HOME="D:/DevEco Studio .../sdk"
export PATH="$DEVECO_SDK_HOME/../jbr/bin:$DEVECO_SDK_HOME/../tools/node:$PATH"
unset NODE_OPTIONS OHOS_BASE_SDK_HOME
node "$DEVECO_SDK_HOME/../hvigor/hvigorw.js" --mode project -p product=default -p buildMode=release assembleApp --no-daemon
```

产物为 `.app`（外层 zip，内含 hap + pack.info），再用签名工具签名后安装到手表。

### 签名

```bash
node <hap-sign-utils>/sign-app-to-hap.js <in.app> <debug.p7b> <out.hap>
```

> 签名证书（`.p7b` / `.p12` / `.jks` 等）已在 `.gitignore` 中排除，**不会**进入仓库。

---

## 工程结构

```
entry/src/main/
├── config.json                 # 应用配置（11 页面、权限仅 VIBRATE）
├── resources/
│   ├── base/media/             # 应用图标 icon.png / icon_small.png
│   └── rawfile/                # 离线词库（见上表）
└── js/default/
    ├── app.js
    ├── common/                 # 公共模块（按页面内联）
    │   ├── dictv5.js           # 词典树读取 / 查找 / lemma / 词形联想
    │   ├── router.js           # 页面栈与参数通道
    │   ├── crown.js            # 表冠滚动
    │   ├── devui.js            # 设备尺寸 uiSizes
    │   ├── textlayout.js       # 中英混排测宽
    │   └── keyboard/           # 键盘词典查找
    └── pages/                  # 11 个页面（hml / css / js）
```

### Lite Wearable 开发注意点（本项目踩过的坑）

- **禁用正则字面量**：jerry-snapshot 不支持，会导致不产 `.bc`（构建仍显示 SUCCESSFUL）；字符判断一律手写。
- **大段中文别放 JS**：会撑爆 64KB 快照堆；放 `rawfile`。
- **common 模块按页面各打一份**：不是全局单例，跨页状态靠 `router` 参数传。
- **`<input>` 不要写 `type="button"`**：会变原生按钮控件（无视 CSS 尺寸）；用无 type `<input>` + 1:1 烘焙 PNG 背景。
- **圆屏适配**：容器用百分比 + flex 居中，或 `uiSizes` 显式 px；圆屏顶部需额外留白（本项目 `topPad = topMargin + 24`）。
- **页面间路由**：统一走 `common/router.js`，不要直接 `@system.router`（否则页面栈不同步）。

---

## 数据来源与许可

- 词典数据基于 **ECDICT**（MIT）、高考 A 库（维克多）整理；
- 例句来源：**open-learner-dict** v1.1.0（CC BY-SA 4.0）、**KyleBing/english-vocabulary**、
  **BNC_COCA_EN2CN**、**Tatoeba**、**Akiyama-sama/english-phrases**；
- 界面与词典引擎参考：**devdemo** 与 **lookupDictV5**；
- 本工程代码以 **MIT License** 开源（见 `LICENSE`）。

## 致谢

- 铁头耄耋 — 开发
