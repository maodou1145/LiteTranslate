#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
交叉验证：skill 里引用的官方事实，是否与 SDK 的 d.ts 一致。

原则：**skill 里凡是标「官方/since X」的说法，都必须能在 SDK 里找到出处**，
      否则就是我的推测，必须删掉或标明「实测」（非官方）。

用法：python tools/verify_skill_facts.py
"""
import io
import os
import re

SDK = r'D:/Devceo Studio 6.1.1/DevEco Studio/sdk/default/openharmony/js/api'
SKILL = 'C:/Users/maodou/.workbuddy/skills/litewearable-api10-dev/SKILL.md'
PROJ = 'H:/LiteTranslate/entry/src/main/js/MainAbility'

sdk_lite = os.path.join(SDK, '@internal', 'lite')


def read(p):
    try:
        return io.open(p, encoding='utf-8', errors='replace').read()
    except OSError:
        return ''


# ── 从 SDK 抽取「事实」 ──
facts = {}
for f in ['global.d.ts', 'viewmodel.d.ts', 'index.d.ts']:
    txt = read(os.path.join(sdk_lite, f))
    facts[f] = txt

sdksrc = '\n'.join(facts.values())
sys_storage = read(os.path.join(SDK, '@system.storage.d.ts'))
sys_file = read(os.path.join(SDK, '@system.file.d.ts'))
sys_device = read(os.path.join(SDK, '@system.device.d.ts'))

print('════════ skill 官方事实交叉验证 ════════')

CHECKS = [
    # (描述, skill 里应出现的关键词, SDK 出处（用于确认事实存在）)
    ('表冠 rotation（API 4）',
     'ListElement.rotation',
     'rotation(obj?: FocusParamObj): void' in sdksrc),
    ('表冠 setMonitorForCrownEvents（API 24）',
     'setMonitorForCrownEvents',
     'setMonitorForCrownEvents' in sdksrc),
    ('FocusParamObj 定义',
     'FocusParamObj',
     'interface FocusParamObj' in sdksrc),
    ('scrollTo（API 4）',
     'scrollTo',
     'scrollTo(position: ListScrollToOptions): void' in sdksrc),
    ('onSaveData / onRestoreData（API 10）',
     'onRestoreData',
     'onRestoreData?(data: Object): void' in sdksrc),
    ('getApp()（API 10）',
     'getApp(): object',
     'getApp(): object' in sdksrc),
    ('canIUse / LITE / STANDARD',
     'canIUse',
     'export declare function canIUse' in sdksrc),
    ('$refs / $t',
     '$refs',
     '$refs: ElementReferences' in sdksrc),
]

skill = read(SKILL)
bad = 0
for desc, kw, sdk_has in CHECKS:
    in_skill = kw in skill
    ok = in_skill and sdk_has
    if not ok:
        bad += 1
    print('  %s %-34s skill:%s  官方:%s' % (
        '✓' if ok else '✗', desc,
        '✓' if in_skill else '✗', '✓' if sdk_has else '✗'))

print()
print('── 官方许可（liteWearable）核对 ──')
LICENSED = [
    ('@system.file',   sys_file,    '系统文件'),
    ('@system.storage', sys_storage, '轻量存储'),
    ('@system.device', sys_device,  '设备信息'),
]
for name, txt, d in LICENSED:
    print('  %s %-18s %s' % ('✓ liteWearable' if 'liteWearable' in txt else '✗ 无许可', name, d))

print()
print('── skill 里是否误标「官方」但 SDK 查不到？──')
# ⚠️ 已知的「非官方/需打补丁」API —— 这些是**有意的**，不算错误
KNOWN_UNOFFICIAL = {
    'audio',        # @system.audio：半官方，SDK 无声明，需自打 d.ts 补丁
}
# lite 官方许可的 @system.* 清单（本机 SDK 实测存在）
KNOWN_SYS = {'file', 'storage', 'device', 'router', 'app', 'vibrator',
             'brightness', 'battery', 'sensor', 'geolocation', 'screenLock', 'fetch'}
suspicious = []
for m in re.finditer(r'@system\.([a-zA-Z]+)', skill):
    name = m.group(1)
    if name in KNOWN_UNOFFICIAL:
        continue
    if name not in KNOWN_SYS:
        suspicious.append(m.group(0))
for api in sorted(set(suspicious)):
    print('  ⚠️ %s —— 不在已知 lite 许可清单内，请核实' % api)
if not suspicious:
    print('  ✓ 未发现虚构的 @system.* API')
print('  （已知非官方、有意保留：%s）' % '、'.join('@system.' + k for k in KNOWN_UNOFFICIAL))

print()
print('结论：', '✅ skill 的官方事实与 SDK 一致' if bad == 0 else '⚠️ %d 处需复核' % bad)
