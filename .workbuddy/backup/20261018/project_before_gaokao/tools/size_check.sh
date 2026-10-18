#!/usr/bin/env bash
# 单页 JS 产物体积检测（48KB = 49152B 编译期硬上限）
# 用法: bash size_check.sh [debug|release]
# 原理：把 js 根目录复制到临时目录 → 生成 manifest.json → 直接调 ace-loader 的 webpack
set -u
MODE="${1:-debug}"

BR="D:/Devceo Studio 6.1.1/DevEco Studio"
ACE="$BR/sdk/default/openharmony/js/build-tools/ace-loader"
NODE="$BR/tools/node/node.exe"
LIMIT=49152
JSROOT="H:/LiteTranslate/entry/src/main/js/MainAbility"

[ -d "$ACE" ] || { echo "!! 找不到 ace-loader: $ACE"; exit 1; }
[ -f "$NODE" ] || { echo "!! 找不到 node: $NODE"; exit 1; }

TS=$(date +%s)
TMP="H:/LiteTranslate/.tmp_br_${TS}"
mkdir -p "$TMP/MainAbility"
cp -r "$JSROOT/." "$TMP/MainAbility/" || { echo "!! 复制失败"; exit 1; }

cat > "$TMP/MainAbility/manifest.json" <<'JSON'
{
  "appID": "com.example.litecheck",
  "appName": "LiteCheck",
  "versionName": "1.0.0",
  "versionCode": 1,
  "minPlatformVersion": "zsdk 1.0.0",
  "pages": ["pages/index/index","pages/lookup/lookup","pages/keyboard_circle/keyboard","pages/keyboard_rect/keyboard","pages/history/history","pages/detail/detail","pages/fav/fav","pages/setting/setting","pages/about/about"]
}
JSON

cd "$ACE" || exit 1
unset NODE_OPTIONS
echo "=== ace-loader 编译（$MODE）==="
aceManifestPath="$TMP/MainAbility/manifest.json" "$NODE" --openssl-legacy-provider \
  node_modules/webpack/bin/webpack.js --config webpack.lite.config.js \
  --env aceModuleRoot="$TMP/MainAbility" --env aceModuleBuild="$TMP/out" \
  --env cachePath="$TMP/cache" --env deviceType=liteWearable --env buildMode="$MODE" 2>&1 \
  | grep -E "COMPILE RESULT|ERROR|bigger|Failed" | tail -5

echo ""
echo "=== 单页 JS 产物（上限 ${LIMIT} B）==="
OVER=0
for p in pages/index/index pages/lookup/lookup pages/keyboard_circle/keyboard pages/keyboard_rect/keyboard pages/history/history pages/detail/detail pages/fav/fav pages/setting/setting pages/about/about; do
  F="$TMP/out/$p.js"
  if [ -f "$F" ]; then
    SZ=$(stat -c %s "$F")
    FLAG=""
    if [ "$SZ" -gt "$LIMIT" ]; then FLAG="  <== 超限!"; OVER=1; fi
    awk -v p="$p" -v s="$SZ" -v l="$LIMIT" -v f="$FLAG" \
      'BEGIN{printf "%-42s %7d B  %5.1f%%%s\n", p, s, s*100/l, f}'
  else
    printf "%-42s   MISSING\n" "$p"
  fi
done
[ "$OVER" -eq 1 ] && echo "!!! 有超限页面" || echo "全部 <= ${LIMIT} B"
echo "临时目录: $TMP"
