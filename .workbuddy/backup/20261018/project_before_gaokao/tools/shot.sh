#!/bin/bash
# 模拟器联调辅助：启动 → 进键盘 → 截图 / 滑动
# 用法：
#   bash tools/shot.sh launch        # 启动应用并截桌面后的首页
#   bash tools/shot.sh kb            # 进键盘页并截图
#   bash tools/shot.sh swipe         # 在键盘上左滑并截图
#   bash tools/shot.sh tap X Y NAME  # 点击并截图
#   bash tools/shot.sh get NAME      # 只拉当前截图
HDC="/d/Devceo Studio 6.1.1/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe"
export MSYS_NO_PATHCONV=1
DIR="/h/LiteTranslate/.workbuddy/shot"
BUNDLE="com.example.litetranslate"
ABILITY="com.example.myapplication.MainAbility"
mkdir -p "$DIR"; cd "$DIR" || exit 1

shot() {  # shot <name>
  "$HDC" shell "snapshot_display -f /data/local/tmp/$1.jpeg" >/dev/null 2>&1
  "$HDC" file recv "/data/local/tmp/$1.jpeg" "$1.jpeg" >/dev/null 2>&1
  ls -l "$1.jpeg" 2>/dev/null | awk '{print "  ->", $9, $5, "B"}'
}
launch() {
  "$HDC" shell "aa force-stop $BUNDLE" >/dev/null 2>&1
  sleep 1
  "$HDC" shell "aa start -b $BUNDLE -a $ABILITY" 2>&1 | grep -i success
  sleep 4
}

case "$1" in
  launch) launch; shot "${2:-home}";;
  kb)     launch; "$HDC" shell "uinput -T -c 233 275" >/dev/null 2>&1; sleep 4; shot "${2:-kb}";;
  swipe)  # 注意：起点别贴屏幕边（右侧边缘会被系统当成返回手势，直接把应用滑回桌面）
          "$HDC" shell "uinput -T -d 300 330" >/dev/null 2>&1
          sleep 0.1
          "$HDC" shell "uinput -T -m 300 330 260 330" >/dev/null 2>&1
          "$HDC" shell "uinput -T -m 260 330 210 330" >/dev/null 2>&1
          "$HDC" shell "uinput -T -m 210 330 160 330" >/dev/null 2>&1
          "$HDC" shell "uinput -T -u 160 330" >/dev/null 2>&1
          sleep 2; shot "${2:-swipe}";;
  tap)    "$HDC" shell "uinput -T -c $2 $3" >/dev/null 2>&1; sleep 2; shot "${4:-tap}";;
  get)    shot "${2:-cur}";;
  *)      sed -n '2,9p' "$0";;
esac
