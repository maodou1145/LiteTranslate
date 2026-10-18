#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
取「必应每日一图」→ 转成 Lite Wearable 能用的 PNG 壁纸
输出：entry/src/main/js/MainAbility/common/wall/bg.png

【为什么要转】
Lite Wearable 运行时只认 **PNG**（JPEG 不支持运行时显示），而必应给的是 JPEG。
所以在构建期下载 + 用 Pillow 居中裁成正方形 + 存成 PNG。

【用法】
  python tools/fetch_bing_wall.py          # 取今天的
  python tools/fetch_bing_wall.py 3        # 取 3 天前的（idx=3，可回看最近 7 天左右）
  python tools/fetch_bing_wall.py 0 640    # 顺便指定输出边长（默认 480）

换完图记得重新构建安装包：
  bash tools/build.sh debug
"""
import io
import json
import os
import sys
import urllib.request

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(ROOT, "entry", "src", "main", "js", "MainAbility", "common", "wall")
OUT_PNG = os.path.join(OUT_DIR, "bg.png")

API = "https://www.bing.com/HPImageArchive.aspx?format=js&idx=%d&n=1&mkt=zh-CN"
BASE = "https://www.bing.com"
UA = {"User-Agent": "Mozilla/5.0 (LiteTranslate wallpaper fetcher)"}


def get(url, timeout=30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def main():
    idx = int(sys.argv[1]) if len(sys.argv) > 1 else 0
    size = int(sys.argv[2]) if len(sys.argv) > 2 else 480

    raw = get(API % idx)
    data = json.loads(raw.decode("utf-8", "replace"))
    imgs = data.get("images") or []
    if not imgs:
        print("必应接口没返回图片")
        return 1
    info = imgs[0]
    path = info.get("urlbase") or info.get("url")
    if not path:
        print("必应接口没给出图片地址")
        return 1
    url = BASE + path + "_1920x1080.jpg"
    print("日期 : %s" % info.get("enddate") or info.get("startdate"))
    print("标题 : %s" % info.get("title", ""))
    print("版权 : %s" % info.get("copyright", ""))
    print("地址 : %s" % url)

    jpg = get(url, timeout=60)
    print("下载 : %d B" % len(jpg))

    im = Image.open(io.BytesIO(jpg)).convert("RGB")
    w, h = im.size
    s = min(w, h)
    left = (w - s) // 2
    top = (h - s) // 3          # 略偏上，风景构图通常重心在上三分
    im = im.crop((left, top, left + s, top + s)).resize((size, size), Image.LANCZOS)

    if not os.path.isdir(OUT_DIR):
        os.makedirs(OUT_DIR)
    im.save(OUT_PNG, "PNG", optimize=True)
    print("写出 : %s  (%d×%d, %d B)" % (OUT_PNG, size, size, os.path.getsize(OUT_PNG)))
    print("下一步：bash tools/build.sh debug")
    return 0


if __name__ == "__main__":
    sys.exit(main())
