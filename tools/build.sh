#!/bin/bash
# 构建 + 安装到模拟器
# 用法：bash tools/build.sh [debug|release] [clean]
#   clean —— 先清空 entry/build 再构建。
#   ⚠️ 删过任何资源（图片/数据文件）后**必须用 clean**：lite 打包出的 bin 只增不减，
#      增量构建不会清理废弃资源，包不会瘦下来（实测删 357KB 壁纸后 HAP 毫不知变，
#      清 build 全量重建才从 8.38MB 掉到 7.15MB）。
#
# ⚠️ 另外两个坑：
#   1) 必须 unset NODE_OPTIONS —— 本机 CLI 的 node shim 会劫持 fs.rm，hvigor 清目录时 ETIMEDOUT
#   2) 绝不能把 hvigor 的输出直接接 `head` —— SIGPIPE 会在构建中途掐死它，
#      结果就是「构建看似跑完、其实装的是旧包」。所以先落日志、再 grep。
# ★★★ 默认必须是 **release**！2026-10-03 查明：
#   debug 模式下 `entry:default@LegacyCompileLiteJS` **不产出 .bc(snapshot) 字节码**，
#   日志里还会打 `Failed to convert the lookup.js file to a snapshot`，
#   而**构建照样 BUILD SUCCESSFUL** ⇒ 交付的包在真机上那些页**没有字节码、行为异常/跑不起来**。
#   实测对比（同一份源码）：
#     debug  : .bc = 0 个     keyboard_rect 54601 B (96%) 页面体积虚高近一倍
#     release: .bc = 10 个    keyboard_rect 32982 B (58%)
#   ⇒ **真机交付一律 release**（要 debug 包时显式传 debug）。
MODE="${1:-release}"
CLEAN="$2"
# ⚠️ 这里必须写 Windows 风格路径（D:/...），不能写 /d/...：
#    脚本里设了 MSYS_NO_PATHCONV=1，/d/... 会原样传给 node，被当成相对路径 → MODULE_NOT_FOUND
NODE="D:/Devceo Studio 6.1.1/DevEco Studio/tools/node/node.exe"
HVIGOR="D:/Devceo Studio 6.1.1/DevEco Studio/tools/hvigor/bin/hvigorw.js"
HDC="/d/Devceo Studio 6.1.1/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe"
LOG=/tmp/hvigor_lt_$MODE.log
export MSYS_NO_PATHCONV=1
export DEVECO_SDK_HOME="D:/Devceo Studio 6.1.1/DevEco Studio/sdk"
unset NODE_OPTIONS

cd /h/LiteTranslate || exit 1
if [ "$CLEAN" = "clean" ]; then
  echo "=== clean：清空 entry/build（删过资源后必须这么做）==="
  rm -rf /h/LiteTranslate/entry/build
fi
echo "=== 构建 HAP ($MODE) → $LOG ==="
"$NODE" "$HVIGOR" --mode module -p product=default -p buildMode="$MODE" assembleHap --no-daemon > "$LOG" 2>&1
rc=$?
grep -E "BUILD SUCCESSFUL|BUILD FAILED|ERROR File|error:" "$LOG" | head -8
if [ $rc -ne 0 ]; then echo "构建失败（rc=$rc），日志见 $LOG"; exit $rc; fi

# ★★★ 必须同时产出 .app —— **真机安装走的是它，不是 HAP**！
#   用户的实际安装途径：**.app → 手机中转 → 应用调测助手（签名 .app 得到可安装的 HAP）**。
#   技能 §1.1③ 官方原文：Lite Wearable **不能直连 DevEco**、不能用自动签名，
#   安装必须手机中转（HAP/app 拷到手机 → 运动健康配对手表 → 应用调测助手选包安装）。
#   ⇒ 只跑 assembleHap 的话，用户拿不到能签名安装的产物 ✗（2026-10-03 踩过：
#     一整轮改动都没进表，因为交付的是 unsigned .hap）
echo "=== 构建 APP 包 → 供应用调测助手签名安装 ==="
APP_LOG=/tmp/hvigor_lt_app_$MODE.log
# ⚠️ 必须是 `--mode project`！app 级任务不在 module 模式下注册 ——
#    用 `--mode module` 会报 `00306054 Task ['assembleApp'] was not found`
"$NODE" "$HVIGOR" --mode project -p product=default -p buildMode="$MODE" assembleApp --no-daemon > "$APP_LOG" 2>&1
rc=$?
grep -E "BUILD SUCCESSFUL|BUILD FAILED|ERROR File|error:" "$APP_LOG" | head -6
if [ $rc -ne 0 ]; then echo "⚠️ APP 包构建失败（rc=$rc），日志见 $APP_LOG（HAP 已产出）"; fi

# ⚠️ 必须在 app 任务结束后**稍等再读大小**：打包是「先写未压缩的 .app → 再压缩收尾」，
#    立刻 ls 会读到中途的 8.8MB 版本，误以为包大了（实测最终 3.44MB / 压缩比 ≈2.4x）。
sleep 2
# ★★★ 再自己压一遍（确定性）：实测 hvigor 对 .app 内 hap 的压缩**不稳定** ——
#   12:33 那次是 DEFLATED（3.4MB），12:51/12:52 两次都是 STORED（8.8MB），参数无法控制。
#   `.app` 本身不签名（签名由应用调测助手做），重打包安全；见 tools/repack_app.py。
PY="C:/Users/maodou/.workbuddy/binaries/python/versions/3.13.12/python.exe"
"$PY" tools/repack_app.py 2>&1 | tail -2

ls -l --time-style=+%H:%M:%S entry/build/default/outputs/default/entry-default-unsigned.hap \
  build/outputs/default/*.app \
  entry/build/default/intermediates/lite_source/default/assets/js/MainAbility/pages/keyboard_circle/keyboard.js \
  | awk '{print "  ", $6, $5, $7}'

echo
echo "=== 交付说明（Lite 真机）==="
echo "  ✗ 不要用 hdc install（官方：Lite Wearable 不能直连 DevEco，未签名包装不上）"
echo "  ✓ 拿 build/outputs/default/LiteTranslate-default-unsigned.app："
echo "      → 传到手机 /sdcard/haps/ 或直接选文件 → 运动健康配对手表"
echo "      → 用【应用调测助手】对 .app 签名并安装"
echo
echo "  ⚠️ 包体提示（技能 §1.1④）：Lite RAM 只有几十 MB，HAP > ~2MB 有安装期 OOM 风险"
echo "      （表压垮 → watchdog → 重启断连）。当前 HAP 见上方大小。"
