#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把 .app 重新打包成「压缩版」（确定性步骤）

【为什么需要】
hvigor 打 `.app` 时对内部 hap 的压缩**不稳定**：同一套命令，有时产出
DEFLATED（8.8MB → 3.4MB），有时是 STORED（还是 8.8MB）。实测 2026-10-03：
12:33 那次是压缩的、12:51/12:52 两次都是没压缩的，无法用命令参数控制。

【为什么能这么干】
`.app` 就是普通 zip（条目：`entry-default.hap` + `pack.info` + `pac.json`）。
它本身**不签名**（签名由【应用调测助手】完成），所以重打包不会破坏任何东西。
同理保留条目名与顺序、只把压缩方式改成 DEFLATE 即可。

用法：python tools/repack_app.py [.app 路径]
"""
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_APP = os.path.join(ROOT, 'build', 'outputs', 'default',
                           'LiteTranslate-default-unsigned.app')


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_APP
    if not os.path.isfile(path):
        print('[repack_app] 找不到 %s' % path)
        return 1

    before = os.path.getsize(path)
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        if all(i.compress_type == zipfile.ZIP_DEFLATED for i in infos):
            print('[repack_app] 已经是压缩版（%.2f MB），跳过' % (before / 1048576.0))
            return 0
        blobs = [(i.filename, z.read(i.filename)) for i in infos]

    tmp = path + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as w:
        for name, data in blobs:
            w.writestr(name, data)
    os.replace(tmp, path)

    after = os.path.getsize(path)
    print('[repack_app] %d B → %d B（%.2f MB，压缩比 %.2fx）'
          % (before, after, after / 1048576.0, before / float(after or 1)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
