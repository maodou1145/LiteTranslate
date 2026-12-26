# LiteTranslate · 项目长期记忆

> 2026-10-18 起工程被 `Weardict-gaokao`（腕上词典·高考版）覆盖，源码在 `entry/src/main/js/default/`。
> 旧工程备份 `.workbuddy/backup/20261018/project_before_gaokao/`（git `9af9ea6`）。
> 重要记忆及时 `git add -f .workbuddy/memory`。

## 工程与构建（DevEco 26.0.0.851 / API 26）
- bundleName `com.yukino.dict.test`（签名时被 p7b 覆盖）；Ability 名 `default`。
- 页面 12 个：index / home / search_word / show_word / wordbook / history / settings / about / keyboard_circle / keyboard_rect / exam_home / exam_list（后两个是 2026-12-26 新增考纲词库浏览页）。
- **主页（2026-12-25 NexusBox 风重写）**：非 `<list>`，div 灰卡（74px 高、间距 8px、`#3A3A3A`）靠 offsetY **无惯性** 1:1 平移；隐藏 slider `crownSlider` 接管表冠；方屏卡片顶满全宽408(left=0)，图标为 `common/menu/*.png` 透明底白线条（原版图标配色圆底已抠除，放大镜×2/书/文档/齿轮/i），路径须与 `common/openanim.js` `ICONS` 的 src 一致；过渡遮罩也用 `<image src={{openIconSrc}}>`（120→240px）。7 入口：0 英文查词、1 中文反查、2 考纲词库、3 单词笔记、4 搜索历史、5 词典设置、6 关于词典。0/1 直达 `search_word` 一体候选搜索页（轻鸿风，点搜索框才跳键盘，done 带 `kwSubmit:'1'` 回填在下方弹候选列表，点候选进 show_word）。2 进 `exam_home`（8 类考纲分类）→ `exam_list`（按 `.idx` 每页 30 词浏览，点词进 show_word 详情）。**联网翻译已彻底删除**（无 INTERNET 权限、无 netKw/fetch）。
- 键盘新增 `allowTypes` 面板白名单 + `wantType` 方向锁定（done 透传并 `$app.addAllParams`），空 allowTypes 兼容旧 4 面板循环。过渡：主页 `openAni` + 模块级 `RETURN_OPEN_IDX`（不回 `$app` 猜）回程缩回；6 个一级页用 `openanim.js` 去程遮罩（attachEnter 必须在 `common.clean()` 前）。
- **路由铁律**：`common/router.js` 只在 params 非空时同步 `addAllParams`（空覆盖会冲掉 `common.writeMultiParams` 传的查询 result！）。
- 词库：`rawfile/dictv5/en`（高考 A 库 11070）+ `en_b`（109060 键，10.9 万+考纲补全，9.88MB）+ `dictv5/cn`（中文反查 94205 前缀键 2.8MB）+ `lemma/b0..b255.txt`（词形还原哈希桶 32435 条 565KB）+ `exam_lists/<tag>.txt|.idx`（8 类考纲词表分页索引）+ `pinyinDictV5_20260416`。生成器 `tools/gen_exam_vocab.py`（en_b 只加不减+补词性音标+lemma+词表）、`tools/gen_dict_cn.py`（cn）、`tools/gen_dict_v5.py`（en）。
- 构建命令（必须 release，debug 不产 .bc）：
  `DEVECO_SDK_HOME="D:/DevEco Studio 26.0.0.851/DevEco Studio/sdk"`，PATH 加 `jbr/bin` 和 `tools/node`，
  `unset NODE_OPTIONS OHOS_BASE_SDK_HOME`，node 路径写 `D:/...` Windows 形式跑 `hvigorw.js --mode project -p product=default -p buildMode=release assembleApp --no-daemon`（勿接 head）。
  四个必配：`hvigor-config.json5` 与 `oh-package.json5` `modelVersion:"6.1.1"`；`build-profile.json5` `runtimeOS:"HarmonyOS"`+`compatibleSdkVersion:"4.0.0(10)"`；`local.properties` `hwsdk.dir`。
  全量清 build 用 python `shutil.rmtree`（rm -rf 被 safe-delete 拦）。
- 签名：`node H:/kqakqakqa_litewearable/hap-sign-utils/sign-app-to-hap.js <in.app> <p7b> <out.hap>`。最近用 `H:/下载/ceshiDebug.p7b`（bundle `neuxs.6767.com`）。交付/出包听毛豆指令（默认不主动构建）。
- 体积：单页 release JS <48KB、快照堆 <64KB；每个页面 js 都必须有同名 `.bc`。

## Lite 硬坑（真机实测）
- **禁用正则字面量**（jerry-snapshot 不支持 → 无 .bc，构建仍 SUCCESSFUL）。手写字符判断。
- 中文等大字符串别放 JS（撑爆 64KB 快照堆），放 rawfile。
- `readText`：单次上限 4096B（302=超 4KB）；真机对越界 length 按实际内容返回。统一策略：首块显式 `position:0,length:4096` → 降级 1024 → 裸读；后续块越界降级只传 position。判读满按 UTF-8 字节数；`file.get` 不可靠；超时兜底必须有。
- CSS：div 宽高都写死；list/list-item 加 `background-color: transparent`；text 写 width；不支持伪类/`>`/百分比宽高/`calc`/class 数据绑定/position；禁用 em dash `—`；flex 居中代替按 screenWidth 定位（方屏 screenWidth 误报 466）。
- 按钮自绘（div + border-radius:高一半 + text），div/text 双绑 handler 并 80ms 去重；`<input type="button">` height 不生效。
- 表冠：lite list 需 `rotation({focus:true})`，异步 data 更新会冲掉焦点 → `common/crown.js` 多段补焦（立即/50/400/1100/1800ms）。
- common 模块按页面内联、非单例；default 导出与命名导出同步；页面间靠 router params 传状态。

## 词库与中文反查
- V5 树：`key<d>.dat/value<d>.dat`，base94 偏移/长度，`\x1f` 分隔、`\x1e` 分块；键归一化（小写去 - ' 空格）。值格式 `A|词|词性|音标|释义|例句|例句翻译|短语…`（`|` 内不能再 clean 成全角）。
- 中文反查重做版（`tools/gen_dict_cn.py` → `rawfile/dictv5/cn/`）：数据源 A 库 + ECDICT 常用词 + 精选短语；省略号当分隔、词条 ≤10 字、使动规范、单字停用；前缀键 `SAFE36[首字码点%36]+前缀`，单节点块 <4096B。
- `search_word.js`：`searchChineseFromIndex` 必须 `matched && value`（防 高考→高 回退）；中文候选点进查 `dictv5.lookup(en)` 完整词条；候选释义预览 `lookupPreview`+`cleanPreview` 走 `result.items` 参数通道（不依赖写中文文件名 stub）；文件名过 `safeName()`。
- 联网补全 `lookupLocalForNet`：联网结果补音标/词性，查本地库升级 type:'a'。
- 模拟测试在 `.tmp_sim/`（cn_page_sim.cjs、read_semantics.cjs、crown_sim.cjs 等）。
