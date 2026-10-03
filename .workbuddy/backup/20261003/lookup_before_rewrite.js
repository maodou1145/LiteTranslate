import file from '@system.file';
/* ★★★ 直接复用上游螃蟹键盘的词典实现（**一个字都没改**）。
 *   它查的是 rawfile 下的 key{N}.dat / value{N}.dat 两层格式，
 *   由 tools/gen_keyboard_dict.py 从 ltdict/en.dat、ltdict/cn.dat 生成。
 *   读取逻辑（一次 readText + 精确 position/length）由它内部负责 ——
 *   本页因此**不再有任何自定义的索引加载 / 分块 / 重试 / 超时**。*/
import lookupDict from '../../common/keyboard/lookupDictV5';
import device from '@system.device';
import router from '@system.router';
import vibrator from '@system.vibrator';
import appSys from '@system.app';
import fetchSys from '@system.fetch';

/*
 * 腕上词典-耄耋特供 · 主页面
 *   输入：螃蟹键盘 pages/keyboard_circle/keyboard（crabKeyboard，MIT）→ 中文拼音 + 英文/符号
 *   翻译：联网（有道词典多义项 → MyMemory 整句兜底）/ 本地（rawfile 词库与短语表，离线可用）
 * ⚠️ 铁律：零正则 / 裸名 onclick / 回调内用闭包 that
 */

/* 有道词典（多义项）：默认响应 158KB（手表 512KB RAM 吃不消）→ 用 dicts 参数只取指定词典，
 * ec（英→中）≈1.6KB、ce（中→英）≈3.6KB，多义项完整保留（已实测） */
var YD = 'https://dict.youdao.com/jsonapi?q=';
var YD_EC = '&dicts=%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ec%22%5D%5D%7D';
var YD_CE = '&dicts=%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ce%22%5D%5D%7D';

/* 整句翻译兜底（免密钥、GET） */
var MYMEM = 'https://api.mymemory.translated.net/get?q=';

/* 键盘回填：按 CrabKeyboard 官方文档《从业务页面打开键盘》——
 * 打开时传 targetPage / targetKey，键盘完成或取消后用 Router.replace 把结果写回该字段。
 * 本工程 targetPage = /pages/index/index，targetKey = trInput。 */
/* 翻译「联网 / 本地」选择的存档（本工程自己的功能，与键盘无关） */
var FILE_TRMODE = 'internal://app/nx_trmode.txt';
/* ★★★ 上游螃蟹键盘会读它（剪贴/候选暂存），**全新安装时并不存在**。
 *  实测：对不存在的路径发 readText 会**卡住文件通道** → 之后所有文件读都拿不到内容
 *  （症状：点「开始翻译」卡死 + 启动链 B1 I-1 D0 C0 + 一直「词库加载中」）。
 *  键盘文件必须与上游逐字节一致（不能在那里加守卫）⇒ 由本页**启动时先把文件建好**。*/
var FILE_SHEAR = 'internal://app/shear.json';

/* 本地词典（离线）：rawfile/dict.txt，一行一条「单词|音标|释义」，**按单词升序**
 *
 * ⚠️ 为什么不「整表读」：lite 的 readText 单次至多 4KB，dict.txt 有 119460 B，
 *    整表分块读全要 **30 次 I/O**，真机上要一两秒才就绪 —— 表现就是
 *    「第一次查词查不到，过了一会才又出结果」。
 *    （readText 的 length 默认就是 4096；文件内容超 4KB 会报错误码 302）
 *
 * ✅ 改成「稀疏索引 + 按需读」后，查一次词只要 **2 次 I/O**：
 *    ① 读 rawfile/dict.idx（1657 B，1 块）→ 内存里拿到采样点（行字节偏移 + 行首单词）
 *    ② 在采样点上二分定位 → 只读目标那一段（16 行 ≈ 900 B，1 块）→ 段内线性查
 *    dict.idx 由 `python tools/gen_dict_idx.py` 生成，采样步长必须与这里一致。
 *    内存占用也从「整表常驻 119KB」降到「索引 1.7KB + 当前段 1KB」。
 *
 * ⚠️ readText 的 position/length 单位都是**字节**；采样点一律落在行首（ASCII），
 *    所以 position 永远不会切在多字节 UTF-8 字符中间。 */
var DICT_SAMP = [];       /* ★ trie 格式无需预加载索引：恒为「就绪」 */                                   /* [{off, word}, …] 采样点 */
var DICT_TOTAL = 0;                                     /* dict.txt 总字节数 */
var DICT_ROWS = 0;                                      /* 总行数（仅用于界面显示） */
var DICT_URI = 'internal://app/rawfile/ltdict/en.dat';
var RAWFILE_PREFIX = 'internal://app/rawfile/';
/* ★ 两套词典的目录（格式 = 上游 key/value 两层 trie，由 gen_keyboard_dict.py 生成）*/
var DICT_BASE_DIR = 'internal://app/rawfile/enst';   /* 英→中 */
var CN_BASE_DIR = 'internal://app/rawfile/cnst';     /* 中→英 */
/* ★★★ 各分片的**精确字节长度** —— 等价于键盘索引里存的 vLen（它的 length 从来都是精确值）。
 *   由 tools/split_dict_parts.py 生成（源：ltdict/PARTS.txt）。
 *   ⚠️⚠️ 绝不能图省事硬编码 length: 1024！分片是 1020/1012/…/558 字节，
 *        请求 1024 = **越过文件末尾** —— 部分 Lite 固件对越界区间**既不 success 也不 fail**
 *        → 读链直接吊死（实测指纹：B1 + I-1，两种模式都卡在这）。*/
var PART_LEN = {
  eni: [1020,1012,1022,1019,1024,1021,1017,1016,1016,1017,1021,1016,1020,558],
  ph:  [1003,961,974,968,1009,971,1022,959,267],
  cni: [1017,426]
};         /* readRawfile 实测成功的前缀 */
/* ★★★ 三个 rawfile 的**精确字节数**（2026-10-03）——
 *   分块读拿它当「已知长度」，这样**即使 file.get 不可用也绝不发越界请求**。
 *   ⚠️ 越界请求在部分 Lite 固件上会**既不 success 也不 fail → 永久吊住 → 占死文件通道**
 *      → 之后所有文件读（含键盘的 3.9MB 拼音词典）一起吊死 = 「点开始翻译卡死」。
 *   ⚠️⚠️ 用 tools/gen_dict_idx.py 重新生成词库后**必须同步更新**这两个数！*/
var SZ_PHRASE = 8134;
/* ★ 诊断用：索引**实际读回来的字符数**（-1 = 都没读到，0 = 读到空）。
 *   dict.idx 应为 13799；dict_cn.idx 应为 1443。对不上就是读被截断了。*/
var IDX_LEN = -1;
/* ★ 对照实验：读「键盘自己那个 .dat」的结果 —— -2=未跑, -1=读不到, >=0=读到的字符数 */
var KB_PROBE = -2;
var DICT_TRIED = false;

/* 中文反查表（dict_cn.txt：中文词|英文1,英文2）—— 让「本地模式」支持中译英 */
var CN_SAMP = [];         /* ★ 同上 */
var CN_TOTAL = 0;
var CN_ROWS = 0;
var CN_URI = 'internal://app/rawfile/ltdict/cn.dat';
var CN_TRIED = false;

/* rawfile 分块读的参数（readRawfile 用） */
var READ_CHUNK = 1024;          /* ★ 照键盘 lookupDictV5：它读 rawfile 用 length 1024
                                 *   （键盘在真机上确实能读 rawfile 的 .dat，这是本机唯一
                                 *     已验证可用的读法；4096 在我们的词库上全部读不回来）*/
var READ_TICK = 10;             /* 块间让出 runtime 的毫秒数 —— **不要用 0**：
                                 * 0 在部分 Lite 固件上等于「不让出」，会把 UI 与
                                 * 系统事件（含表冠）一起饿死 */
var MAX_CHUNKS = 24;            /* 块数兜底上限（24 × 1KB = 24KB）
                                 * ⚠️ 原来是 64：索引读不到时会连发几十个请求，真机砸到系统级异常。*/
var BOOT_TRIES = 0;             /* ★★ 启动链**自动重跑**次数上限（2026-10-03，防设备重启）
                                 *   索引一直读不到时，onShow / waitForDict 会反复重跑整条链，
                                 *   每次几十个文件请求 → 真机上把文件系统砸到系统级异常，
                                 *   **整块表都会重启**。所以自动重跑封顶 3 次，之后只在显式查询时再试。*/
var PAGE_ALIVE = true;          /* 页面销毁后置 false：所有读链立即停手，不再回调 */
/* ★★★ 页面「代际」令牌：onInit 自增。
 *
 * 为什么 PAGE_ALIVE 布尔量不够（本项目反复踩的并发死穴）：
 *   旧实例发起读链 → 进键盘页 → onDestroy 置 PAGE_ALIVE=false 掐断
 *   → 键盘返回 → **新实例 onInit 又把 PAGE_ALIVE 置回 true**
 *   → 旧链那条在飞的 readText 回调此刻醒来，看到 PAGE_ALIVE=true 就**继续跑**
 *   → 新旧两条读链并发抢 file I/O → 互相干扰、双双吊死 → 索引永远不就绪。
 * ⇒ 读链在**发起时**记下自己的代际，回调时比对；代际不符 = 属于旧页面，立即停手。
 *   这样旧链即使回调醒来也绝不会复活，新链永远是唯一在跑的。*/
var PAGE_GEN = 0;
var LOOKUP_BUSY = false;        /* 同一时刻只允许一个「按需读词库」在飞：
                                 * onShow 回填翻译 与 索引就绪重翻 可能同时发起，
                                 * Lite 上并发文件 I/O 容易把主线程卡住 */
var BOOT_CHAIN = false;         /* 启动串行加载链是否在跑：onShow 的补漏重试要等它跑完 */
var BOOT_T0 = 0;
/* ★★ 前置 I/O（补建 shear.json）是否在飞：在飞期间**绝不允许启动链开跑**，
 *   否则前置 I/O 与链上的读并发 → 链卡死（B1 + I-1）。详见 startBoot。*/
var KB_PREP = false;   /* 保留变量（兼容旧构建），当前实现已不需要 */
/* ★ 卡住的分片（诊断用）：形如 'eni3'，= 这一片的 readText 既没 success 也没 fail。
 *   有了它，下次报告就能直接告诉我们**哪一片**不回调，而不是只看到 B1 + I-1。*/
var PART_HUNG = '';                /* ★ 上链起点时刻：给 replayPending 的兜底解锁用 */         /* 启动串行加载链是否在跑：onShow 的补漏重试要等它跑完 */

/* ── 翻译历史 / 最近一次结果 / 单词笔记（都在应用内文件）── */
var FILE_HISTORY = 'internal://app/nx_history.txt';
var FILE_LAST = 'internal://app/nx_last.txt';       /* 最近一次翻译结果 → 详情页读它 */
var FILE_FAV = 'internal://app/nx_fav.txt';         /* 单词笔记（收藏） */
var HISTORY_MAX = 10;   /* 搜索历史上限（用户指定 10 条）*/
var HISTORY = null;             /* [{s,d}] 最新在前；null = 尚未从盘上读 */
var HIST_READY = false;         /* ★ 盘上历史状态是否**已知**（读成功 / 确认文件不存在）。
                                 *   未知时**绝不允许写回** —— 写回会把已有历史清成一条 ✗ */

/* 本次翻译的起始时刻（算「查询耗时」用；lite 上 Date 可用）*/
var TR_T0 = 0;

/* 翻译成功后是否自动进详情页（只有「键盘输入」这条路径要跳；
 * 主页切模式重译时不跳，否则用户会被莫名甩走）*/
var JUMP_AFTER = false;

/* ★ 加载界面：最短显示时长（ms）与起点 —— 本地查询太快会一闪而过，撑住这段时间让用户看见 */
var LOADING_MIN = 500;
var LOADING_T0 = 0;
var LOAD_SEQ = 0;
var TR_INPUT_FILE = 'internal://app/nx_tr_input.txt';   /* 键盘回填的兜底文件 */
/* ★ 键盘通道标记：只有「刚从键盘返回」时才允许走文件兜底。
 *   为什么需要：lite 上频繁 file I/O 会**卡死页面**（本项目反复踩过），
 *   而「从详情页/历史页返回主页」根本不需要碰文件（params 已够）→ 必须严格限制。*/
var KB_RETURN = false;
var TR_FILE_READ = false;    /* 每次查询自增：防止上一次的兜底定时器误关这一次的加载界面 */

/* ★★★ 翻译模式的跨页共享（**多重通道**，全部不依赖文件 I/O）
 *
 * 背景：lite 上**文件持久化不可靠（真机也会写失败）** —— 只靠文件存模式会导致
 *       「设置页选了本地、回主页仍是联网」→ 关网就查不了。
 *
 * 通道（写时全写、读时逐个试，任一命中即可）：
 *   ① **`$app`** —— Lite Wearable 特有的「应用级导入容器」，官方就是给跨页共享用的；
 *      上游 Weardict 正是用它（`$app.addAllParams/getAllParams` 各 6 处）
 *   ② `getApp()` —— FA 标准应用实例
 *   ③ 模块外闭包变量 —— 本页本次运行内一定有效（零成本兜底）
 *
 * ⚠️ `getApp()` 在部分 lite 固件上不可用，**`$app` 才是 Lite 主力** → 两者都写都读。
 */
var MEM_MODE = '';             /* 模块级闭包兜底（同一进程内有效）*/

/* ★ 翻译模式是否已确定。
 * ⚠️ 「未知」绝对不能当成 'net' —— 那正是「选了本地仍自动调有道词典」的根因：
 *    真机冷启动时 app 全局是空串、文件恢复还在启动链末尾排队，
 *    此时若默认走联网，就等于用户的「本地」选择被静默忽略。*/
var MODE_KNOWN = false;
var MODE_READING = false;      /* 模式文件读在飞（防止闸门重复发起，破坏启动链串行语义）*/
var MODE_PENDING = false;     /* 正在等模式恢复（挂起了一次查询）*/
var PENDING_TEXT = '';        /* 挂起的那次查询文本 */
var REPLAYING = false;        /* 正在重放挂起查询：抑制 applyTrMode 里的递归重译 */
var MODE_WAITERS = [];        /* 等模式恢复的回调队列（bootLoad 链首环可能晚于 modeGate 发起）*/
/* ★★ 延迟查询槽：启动链在跑时，任何「想立刻重翻一次」的请求都进这里排队，
 *   等链跑完（bootLoad 尾部）再统一执行。
 *   为什么必须这样：链中途发起查询会走 translate → localTranslate → waitForDict
 *   → loadDictIdx，与链上的 rawfile 读**并发**，Lite 上会互相干扰导致两条读链一起吊死
 *   → 索引永远不就绪 → 「等几秒后回主菜单、无结果」。
 *   ⚠️ 只用一个槽（后写覆盖）：避免同一文本被重翻两次 ——
 *     两次并发 local lookup 会被 LOOKUP_BUSY 挡掉后一次，其 cb(null) 会误报「未收录」。*/
var DEFER_TEXT = '';

function appModeGet() {
  try {
    var b = $app;
    if (b && isMode(b.trMode)) { return b.trMode; }
  } catch (e) {}
  try {
    var a = getApp();
    if (a && isMode(a.trMode)) { return a.trMode; }
  } catch (e) {}
  if (isMode(MEM_MODE)) { return MEM_MODE; }
  return '';
}

/* ★ 模式值白名单：只有 'local' / 'net' 才算「已设置」。
 *   app.js 里 trMode 初始是空串（= 未知），这里再兜一层，
 *   防止任何脏值（如 'Local'、'local\n'、undefined 被当字符串）被当成有效模式。*/
function isMode(v) {
  return (v === 'local' || v === 'net');
}

function appModeSet(m) {
  if (!isMode(m)) { return; }
  MEM_MODE = m;
  try { if ($app) { $app.trMode = m; } } catch (e) {}
  try { var a = getApp(); if (a) { a.trMode = m; } } catch (e) {}
}

function nowMs() {
  try { return new Date().getTime(); } catch (e) { return 0; }
}

/* 清掉会破坏「一行一条 / 竖线分隔」格式的字符 */
function oneLine(s, max) {
  var t = String(s || '').split('|').join(' ').split('\n').join(' ').split('\r').join(' ');
  return trimStr(t).substring(0, max);
}

/* 本地短语表（离线，中→英）：中文|英文|全拼|首字母;…
 * 整表在 rawfile/phrase.txt（约 150 条），读成功后整表替换，失败保持内置 20 条兜底 */
var PHRASE_TABLE_MINI = '你好|Hello|nihao|nh;早上好|Good morning|zaoshanghao|zsh;晚上好|Good evening|wanshanghao|wsh;谢谢|Thank you|xiexie|xx;非常感谢|Thank you very much|feichangganxie|fcgx;不客气|You\'re welcome|bukeqi|bkq;对不起|Sorry|duibuqi|dbq;没关系|It\'s all right|meiguanxi|mgx;再见|Goodbye|zaijian|zj;请稍等|Please wait a moment|qingshaodeng|qsd;请问|Excuse me|qingwen|qw;好的|OK|haode|hd;我明白了|I see|womingbaile|wmbl;我听不懂|I don\'t understand|wotingbudong|wtbd;你会说中文吗|Do you speak Chinese?|nihuishuozhongwenma|nhszwm;请说慢一点|Please speak more slowly|qingshuomanyidian|qsmyd;很高兴认识你|Nice to meet you|hengaoxingrenshini|hgxrsn;麻烦你了|Thanks for your help|mafannile|mfnl;没问题|No problem|meiwenti|mwt;保重|Take care|baozhong|bz;';
var PHRASE_TABLE = PHRASE_TABLE_MINI;
var PHRASE_LIST = null;

/* 模拟器/读不到 rawfile 时的极小兜底（真机走 rawfile 全量 2000 词） */

/* ───────── 纯工具（lite 无正则，全部手写）───────── */

function trimStr(s) {
  var t = String(s || '');
  var a = 0;
  var b = t.length;
  while (a < b) {
    var c = t.charCodeAt(a);
    if (c === 32 || c === 9 || c === 10 || c === 13) { a = a + 1; } else { break; }
  }
  while (b > a) {
    var c2 = t.charCodeAt(b - 1);
    if (c2 === 32 || c2 === 9 || c2 === 10 || c2 === 13) { b = b - 1; } else { break; }
  }
  return t.substring(a, b);
}

function trimTail(s) {
  var n = s.length;
  while (n > 0) {
    var c = s.charCodeAt(n - 1);
    if (c === 32 || c === 9 || c === 10 || c === 13) { n = n - 1; } else { break; }
  }
  return s.substring(0, n);
}

function cutAt(s, n) {
  if (s.length <= n) { return s; }
  return s.substring(0, n) + '…';
}

/* 编号铺开：「① a  ② b」 */
function numList(arr) {
  var marks = ['①', '②', '③', '④', '⑤'];
  var out = '';
  for (var i = 0; i < arr.length; i++) {
    if (i) { out += '  '; }
    out += marks[i] + arr[i];
  }
  return out;
}

/* 本地释义「n. 报告  解释  估价」按**双空格**铺成多义项；
 * ⚠️ 不能回退单空格切分：「n. 俱乐部」这种「词性 + 单空格 + 释义」会被误拆成两义项 */
function joinSenses(str) {
  var s = trimTail(String(str || ''));
  var parts = s.split('  ');
  var out = [];
  for (var i = 0; i < parts.length && out.length < 5; i++) {
    var p = trimTail(parts[i]);
    var st = 0;
    while (st < p.length && p.charCodeAt(st) === 32) { st = st + 1; }
    p = p.substring(st);
    if (p) { out.push(p); }
  }
  if (out.length < 2) { return s; }
  return numList(out);
}

/* 有道 ec（英→中）：trs[*].tr[0].l.i[0] 形如「n. 报告，汇报；新闻报道；…」
 * → 每条义项取前 2 个「；」段并截断，最多 3 条 */
function parseYoudaoEc(d) {
  var w = (d && d.ec && d.ec.word) ? d.ec.word : null;
  if (!w || !w.length) { return ''; }
  var trs = w[0].trs || [];
  var out = [];
  for (var i = 0; i < trs.length && out.length < 3; i++) {
    var tr = trs[i].tr || [];
    var l = (tr.length && tr[0].l) ? tr[0].l : null;
    var li = (l && l.i) ? l.i : [];
    var s = li.length ? String(li[0]) : '';
    if (!s || s.indexOf('人名') >= 0) { continue; }
    var segs = s.split('；');
    var keep = [];
    for (var j = 0; j < segs.length && keep.length < 2; j++) {
      var p = trimTail(segs[j]);
      if (p) { keep.push(p); }
    }
    if (keep.length) { out.push(cutAt(keep.join('；'), 24)); }
  }
  return numList(out);
}

/* 有道 ce（中→英）：trs[*].tr[0].l.i 的元素混「纯字符串」与「{#text: 词}对象」 */
function parseYoudaoCe(d) {
  var w = (d && d.ce && d.ce.word) ? d.ce.word : null;
  if (!w || !w.length) { return ''; }
  var trs = w[0].trs || [];
  var out = [];
  for (var i = 0; i < trs.length && out.length < 6; i++) {
    var tr = trs[i].tr || [];
    var l = (tr.length && tr[0].l) ? tr[0].l : null;
    var li = (l && l.i) ? l.i : [];
    var s = '';
    for (var j = 0; j < li.length; j++) {
      var el = li[j];
      if (typeof el === 'string') { s = s + el; }
      else if (el && typeof el === 'object' && el['#text']) { s = s + String(el['#text']); }
    }
    s = trimTail(s);
    if (s && out.indexOf(s) < 0) { out.push(s); }
  }
  return out.join(' / ');
}

/* 百分号编码（lite 无 encodeURIComponent → 手写）。
 * ⚠️ 必须做 **UTF-8 多字节**：只输出 1 字节/字符时中文会编成 %EA%21 这种垃圾（实测中文必挂） */
function utf8pct(b) {
  var hex = '0123456789ABCDEF';
  return '%' + hex[(b >> 4) & 0xF] + hex[b & 0xF];
}

function encodeURL(str) {
  var out = '';
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
        c === 45 || c === 46 || c === 95 || c === 126) {
      out += str.charAt(i);
    } else if (c < 0x80) {
      out += utf8pct(c);
    } else if (c < 0x800) {
      out += utf8pct(0xC0 | (c >> 6));
      out += utf8pct(0x80 | (c & 0x3F));
    } else if (c < 0xD800 || c >= 0xE000) {
      out += utf8pct(0xE0 | (c >> 12));
      out += utf8pct(0x80 | ((c >> 6) & 0x3F));
      out += utf8pct(0x80 | (c & 0x3F));
    } else if (i + 1 < str.length) {
      /* 代理对 → 4 字节（emoji 等，CJK 用不到，兜个底） */
      var cp = 0x10000 + ((c - 0xD800) << 10) + (str.charCodeAt(i + 1) - 0xDC00);
      i++;
      out += utf8pct(0xF0 | (cp >> 18));
      out += utf8pct(0x80 | ((cp >> 12) & 0x3F));
      out += utf8pct(0x80 | ((cp >> 6) & 0x3F));
      out += utf8pct(0x80 | (cp & 0x3F));
    }
  }
  return out;
}

/* ───────── 本地词库：稀疏索引 + 按需分段读 ───────── */

/* 手写十进制解析（lite 上不依赖 parseInt） */
function strToInt(s) {
  var v = 0;
  var i;
  for (i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 48 || c > 57) { break; }
    v = v * 10 + (c - 48);
  }
  return v;
}

/* 解析 xxx.idx：首行头「总字节数|总行数|采样点数」，之后每行「<字节偏移>|<行首关键词>」。
 * 头里三项全部参与自校验 —— 索引条目数与头声明对不上（说明读到残缺）一律拒绝，
 * 宁可退回极小兜底，也不拿残缺索引静默查错。
 * 返回 { samp, total, rows } 或 null（英汉词库 / 中文反查表共用）。 */
function dictParseIdx(txt) {
  if (!txt) { return null; }
  var lines = txt.split('\n');
  if (lines.length < 4) { return null; }
  var hdr = lines[0].split('|');
  if (hdr.length < 3) { return null; }
  var total = strToInt(hdr[0]);
  var rows = strToInt(hdr[1]);
  var cnt = strToInt(hdr[2]);
  if (total <= 0 || rows <= 0 || cnt < 2) { return null; }
  var samp = [];
  var i;
  for (i = 1; i < lines.length; i++) {
    var ln = lines[i];
    if (!ln) { continue; }
    var p = ln.indexOf('|');
    if (p <= 0) { continue; }
    var word = ln.substring(p + 1);
    if (!word) { continue; }
    samp.push({ off: strToInt(ln.substring(0, p)), word: word });
  }
  if (samp.length !== cnt) { return null; }   /* 索引不完整 → 拒用 */
  return { samp: samp, total: total, rows: rows };
}

/* 在采样点上二分：返回「最后一个 word <= w」的下标（-1 = 比首个采样点还小） */
function dictSegIndex(samp, w) {
  var lo = 0;
  var hi = samp.length - 1;
  var hit = -1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (samp[mid].word <= w) { hit = mid; lo = mid + 1; } else { hi = mid - 1; }
  }
  return hit;
}

/* 段内线性查（每段只有 ≈1.5KB / 十几行，线性足够快）。
 * 词库按单词升序，所以「第一个 > w 的行」才是前缀命中的候选：
 *   精确命中 → 返回该行；第一个 > w 的行若以 w 为前缀 → 返回它；否则 null。
 *（与旧的整表二分行为一致：未精确命中时取「前缀命中」那一条。） */
function dictFindInSeg(seg, w) {
  if (!seg) { return null; }
  var n = seg.length;
  var pos = 0;
  while (pos < n) {
    var nl = seg.indexOf('\n', pos);
    var end = (nl < 0) ? n : nl;
    var line = seg.substring(pos, end);
    var L = line.length;
    if (L && line.charCodeAt(L - 1) === 13) { line = line.substring(0, L - 1); }
    var p = line.indexOf('|');
    var key = (p < 0) ? line : line.substring(0, p);
    /* ⚠️ 必须小写比较：索引采样点与词库排序都按小写口径，
     *   这里若用原样比较（AIDS vs aids）会与二分定位错位 → 查不到 */
    var kl = key.toLowerCase();
    if (kl === w) { return line; }
    if (kl > w) {
      return (kl.length > w.length && kl.indexOf(w) === 0) ? line : null;
    }
    pos = end + 1;
  }
  return null;
}

/* 「单词|音标|释义」→ [单词, 音标, 释义] */
/* 词库行 → 对象。字段：单词|音标|词性|释义|例句|例句翻译
 * （2026-10 起词库由 COCA+高考合并而来，字段从 3 个扩到 6 个；
 *   改成对象是为了防止以后再加字段时下标错位）*/
function dictSplit(line) {
  if (!line) { return null; }
  var p = line.split('|');
  if (p.length < 4) { return null; }
  return {
    w: p[0] || '',
    ph: p[1] || '',
    pos: p[2] || '',
    mean: p[3] || '',
    ex: p[4] || '',
    tr: p[5] || ''
  };
}

/* 本地短语表解析（150 条，一次性建表后复用） */
function phraseList() {
  if (PHRASE_LIST) { return PHRASE_LIST; }
  PHRASE_LIST = [];
  var seg = String(PHRASE_TABLE || '').split(';');
  for (var i = 0; i < seg.length; i++) {
    var it = seg[i].split('|');
    if (it.length >= 4 && it[0]) { PHRASE_LIST.push([it[0], it[1], it[2], it[3]]); }
  }
  return PHRASE_LIST;
}

/* 本地短语查找（中文精确 → 全拼/首字母精确 → 全拼前缀） */
function phraseFind(zh) {
  var t = trimStr(zh);
  var list = phraseList();
  var low = t.toLowerCase();
  var i;
  for (i = 0; i < list.length; i++) { if (list[i][0] === t) { return list[i]; } }
  for (i = 0; i < list.length; i++) {
    if (list[i][2] === low || list[i][3] === low) { return list[i]; }
  }
  for (i = 0; i < list.length; i++) { if (list[i][2].indexOf(low) === 0) { return list[i]; } }
  return null;
}

/* ★★ 读全文本文件 —— 数据驱动的**两段式**，专为防止真机死循环。
 *
 * 背景：lite 的 readText 单次至多 4KB；而 nx_fav.txt（笔记，最多 20 条 ≈ 6KB）、
 *       nx_history.txt（历史，最多 10 条 ≈ 3KB）**个别情况下会超 4KB**，
 *       不分块会漏内容（读不全 + 写回 = 后面的条目被覆盖）。
 *
 * ⚠️ 但**绝不能无条件循环读**：真机对「越界 position」的返回不可控
 *    （可能回容错内容，既不空、也不等于上一块），旧实现因此**死循环卡死**。
 *
 * 策略：
 *   ① 先读第一块（length 4096）—— **返回长度 < 4096 就说明读完了，立即收工**，
 *      一个多余的 I/O 都不发（这是绝大多数情况的路径）
 *   ② 只有恰好读满 4096 才进入分块；分块阶段有**三重硬上限**：
 *      累计 24KB / 6 块 / 每块 400ms 超时，任何一个触发就立即结束
 *   ③ 块间隔 60ms 让出 runtime（太小会饿死 UI）
 */
var READ_CHUNK = 4096;
var READ_MAX_BYTES = 24576;   /* 累计硬上限 24KB（预期最大 15KB，留足余量）*/
var READ_MAX_CHUNKS = 6;      /* 块数硬上限 */

function readTextAll(api, uri, cb) {
  var acc = '';
  var pos = 0;
  var prev = '';
  var chunks = 0;
  var finished = false;

  function finish(ok) {
    if (finished) { return; }
    finished = true;
    /* ★ ok = 「这次读真的拿到了内容」——调用方据此决定要不要写回 */
    cb(acc, !!ok);
  }

  function pickText(res) {
    if (!res) { return ''; }
    if (typeof res.text === 'string') { return res.text; }
    if (typeof res === 'string') { return res; }
    return '';
  }

  function step() {
    if (finished) { return; }
    if (chunks >= READ_MAX_CHUNKS || acc.length >= READ_MAX_BYTES) { finish(); return; }
    chunks = chunks + 1;

    var settled = false;
    /* 超时兜底：本块 400ms 没回应 → 收工（拿已读内容），绝不卡住 */
    try {
      /* ⚠️ 400ms 太紧（实测：紧接翻译 I/O 后发起的读经常来不及→空串→写回时清空历史）。改 1500ms。*/
      setTimeout(function () { if (!settled) { settled = true; finish(false); } }, 1500);
    } catch (e) {}

    try {
      api.readText({
        uri: uri,
        position: pos,
        length: READ_CHUNK,
        success: function (res) {
          if (settled || finished) { return; }
          var t = pickText(res);
          /* 空块 或 与上一块完全相同 → 到文件尾 */
          if (!t || t === prev) { settled = true; finish(true); return; }
          prev = t;
          acc = acc + t;
          pos = pos + READ_CHUNK;
          settled = true;
          /* ★ 关键：这一块没读满 ⇒ 文件读完了，**立即收工**，不再发下一块 */
          if (t.length < READ_CHUNK) { finish(true); return; }
          try { setTimeout(step, 60); } catch (e) { finish(); }
        },
        fail: function () { if (!settled) { settled = true; finish(false); } }
      });
    } catch (e) { if (!settled) { settled = true; finish(false); } }
  }

  step();
}

export default {
  data: {
    trSrc: '', trDst: '', trInfo: '点「输入文字」开始翻译',
    trMode: 'net', trModeLabel: '联网',
    trInput: '',            /* 键盘回填字段：crabKeyboard 的 targetKey 必须与此同名 */
    trFrom: '', trText: '',
    toastText: '', toastShow: false, toastTop: '402px', toastLeft: '83px',
    loading: false,          /* ★ 加载界面开关：翻译期间显示 */
    loadingText: '正在查询…', /* 加载界面上的文案（查不到时换成提示）*/
    screenW: '466px', screenH: '466px',
    /* 键盘页：圆表 keyboard_circle（466）/ 方表 keyboard_rect（408），由 screenShape 决定 */
    screenShape: 'circle',
    kbPage: '/pages/keyboard_circle/keyboard'
  },

  onInit: function () {
    /* ★ 本页是被主页带参跳进来的 → **一进来就亮加载界面**（否则会先黑一会儿）*/
    this.loading = true;
    this.loadingText = '词库加载中…';
    PAGE_ALIVE = true;          /* 页面重进时恢复读链（onDestroy 会置 false） */
    /* ★★ 代际自增：让**旧实例的在飞读链**永久失效（见 PAGE_GEN 注释）。
     *   只置 PAGE_ALIVE=true 不够 —— 那会把旧链「唤醒」成并发第二条链。*/
    PAGE_GEN = PAGE_GEN + 1;
    BOOT_CHAIN = false;         /* ★ 页面重建：清掉旧链的「在跑」标记。
                                 *   旧链随页面销毁而中断（readAll 见 PAGE_ALIVE=false 就停手），
                                 *   若不清，bootLoad 会以为「已在跑」而永不启动 → 索引永远加载不了。*/
    /* ★ 页面重建：模式状态一并重置为「未知」。
     *   data.trMode 的初值是 'net'，若 MODE_KNOWN 残留着上一页的 true，
     *   新实例会**跳过闸门**直接按 data 初值 'net' 发有道请求 —— 正是本 bug 的形态。
     *   必须让 modeGate 重新走一遍「查全局 → 读文件」。*/
    MODE_KNOWN = false;
    MODE_READING = false;
    MODE_PENDING = false;
    MODE_WAITERS = [];
    PENDING_TEXT = '';
    REPLAYING = false;
    DEFER_TEXT = '';
    /* ★★★ 索引 TRIED 锁必须跟着页面重建一起放开 ——
     *   这是「进键盘/详情页回来就查不了、停在加载几秒后回主菜单」的真凶。
     *
     *   DICT_TRIED / CN_TRIED 是**模块级**变量，跨页面实例残留。
     *   上一实例的读链若被 onDestroy 掐断（readRawfile 见 PAGE_ALIVE=false 直接 return，
     *   **既不回调也不收尾**），TRIED 却停在 true → 新实例以为「已试过」而永不重读
     *   → DICT_SAMP 永远 null → 本地查询走 waitForDict → 超时 → failLoading → 回主菜单。
     *
     *   ⚠️ 为什么「没改界面时都行」：不中途离开，读链就跑完了，索引正常。
     *      一旦进键盘页（主页被 replace 销毁）再回来，就永久废掉。
     *   ⚠️ 旁证：loadPhraseTable 没有 TRIED 锁 → 每次重读 → 短语查询一直正常，
     *      只有带锁的两个词库索引会坏 —— 这个「不对称」就是本 bug 的指纹。
     *
     *   ⚠️ 只在不持有数据时放开：已成功加载的索引保留（避免白读一次 13KB）。*/
    if (!DICT_SAMP) { DICT_TRIED = false; }
    if (!CN_SAMP) { CN_TRIED = false; }
    /* ★ 同类坑：LOOKUP_BUSY 也是「在飞锁」。上一实例的按需读若被 onDestroy 掐断，
     *   锁停在 true → 新实例的**首次本地查询**会被挡掉、直接 cb(null) → 误报「未收录」。
     *   （自带 3 秒兜底，但那是定时器，页面销毁后不一定跑得到。）*/
    LOOKUP_BUSY = false;
    /* ⚠️⚠️ KB_RETURN **绝不能在这里复位**！
     *   它是「本次是去键盘」的标记，由 openTrInput() 置 true。
     *   而 openTrInput 是 Router.replace —— 主页被销毁、回来是**新实例**，
     *   模块级 KB_RETURN 必须跨实例存活，readTrInput() 才能走「读待查文件」兜底
     *   （params 注入失效的设备上，这是唯一的回填通道）。
     *   复位它 = 键盘里输完点确定，回到主页什么都没发生。*/
    /* ★ 同类坑：JUMP_AFTER 是「出结果后跳详情页」的标记。
     *   上一实例没走完就被销毁 → 残留 true → 新实例任何一次翻译成功都会**莫名跳走**。*/
    JUMP_AFTER = false;
    this.fetchApi = null;
    this.fileApi = null;
    this.vibratorApi = null;
    this.toastTimer = null;
    this.trFrom = '';
    this.trText = '';
    var that = this;
    this.applyMetrics();
    /* ★★ 先补建键盘需要的 shear.json —— 并且**等它做完再起启动链**：
     *   它内部是异步 I/O（file.list / writeText），不串起来就与链并发（见 ensureKbFile 注释）。
     *   ensureKbFile 自带 800ms 兜底，回调不触发也会放行。*/
    this.startBoot();
  },

  /* ★★ 启动链的**唯一入口**（2026-10-03）：
   *   问题：onInit 与 onShow 都会想起链，而前置 I/O（ensureKbFile 的 file.list/writeText）
   *        是异步的 —— 只要链在它回来之前开跑，两者就并发，链会卡死（B1 + I-1）。
   *   做法：把「前置 I/O → 起链」封成一步，用 KB_PREP 保证同一时刻只有一次；
   *        onInit / onShow 都只调 startBoot()，重复调用自动忽略。*/
  startBoot: function () {
    /* ★★★ 这里**不再做任何文件 I/O**，直接起链。
     *   教训（连踩三次）：任何「链之前」的 I/O——哪怕带超时的 file.list / writeText——
     *   超时返回时它**仍在飞**，链一起跑就是并发，链必被卡死（B1 + I-1）。
     *   ⇒ **启动路径必须零前置 I/O**；纯前置准备一律挪到别的页面/时机
     *     （shear.json 已挪到主页「打开键盘前」去建）。*/
    if (BOOT_CHAIN) { return; }
    if (DICT_SAMP && CN_SAMP) { this.restoreTrMode(); return; }   /* 索引已齐：只需同步模式 */
    this.bootLoad();
  },

  /* ★ 启动加载链（串行）。**只应由 startBoot 调用**（见其注释）。
   *   幂等：各 loadXxx 内部有 TRIED 锁，重复调用会立即返回。
   *   ⚠️ 用 BOOT_CHAIN 做「正在跑」标记：期间 onShow 不得发起任何文件读。
   *
   * ★★ 2026-10-02 调整：**模式恢复成为链首第一环**。
   *   原来它排在链尾（phrase → dict.idx → dict_cn.idx → history 之后），
   *   而用户在键盘点「确认」后 onShow 立刻 readTrInput → translate()，
   *   那时模式还没恢复 → data 初值 'net' 生效 → 发了有道请求。
   *   模式只读一个 32 字节小文件，放链首代价可忽略，却能保证
   *   「任何查询发出前模式必然已确定」。
   * ⚠️⚠️ 但它**必须作为串行链的一环**（等回调再进下一环），
   *    绝不能 fire-and-forget —— 那会与 loadPhraseTable 并发抢 file I/O，
   *    把词库索引链拖死（= 本地词库用不了的成因，本项目反复踩过）。*/
  bootLoad: function (done) {
    var that = this;
    /* ★ 前置 I/O 在飞 → 不起链（startBoot 会在前置做完后回调启动）*/
    if (KB_PREP) { if (done) { done(); } return; }
    if (BOOT_CHAIN) { if (done) { done(); } return; }
    /* ★ 自动重跑封顶：超过就不再重跑（否则反复砸文件系统 → 设备重启）*/
    if (BOOT_TRIES >= 3) { if (done) { done(); } return; }
    BOOT_TRIES = BOOT_TRIES + 1;
    BOOT_CHAIN = true;
    BOOT_T0 = nowMs();          /* ★ 记链起点，供兜底解锁判断 */
    /* ★★★ 环节顺序（2026-10-03 依据实测重排）：**词典索引优先**。
     *   原来模式恢复在链首，而它要读 internal://app/nx_trmode.txt ——
     *   该文件在**全新安装 / 写入失败时并不存在**，而实测已证明：
     *   **对不存在的路径发 readText 会卡住文件通道** → 启动链**从第一环就吊死**
     *   → 索引永远读不到（实测指纹：B1 + D0 C0 + I-1 + 一直「词库加载中」）。
     *   模式只是偏好、且 modeGate 已能异步兜住查询，**不该卡住词典**；
     *   历史（nx_history.txt）同理也可能不存在 → 一起排到词典之后。*/
    /* ★★ 链里**不再加载索引**：词典是上游那种 trie，按需读区间即可（实测 B1+I-1 的根源）。*/
    this.loadPhraseTable(function () {
      that.restoreTrMode(function () {
            that.loadHistory(function () {
              BOOT_CHAIN = false;
              /* ★★ 链跑完才放行「被模式闸门挂起的查询」——
               *   保证索引全部就绪、且没有在读的 rawfile 请求。*/
              that.replayPending();
              /* ★★ 再放行「链中途想重翻、被压进延迟槽」的查询（同理：此刻索引已齐）。*/
              that.runDeferred();
              if (done) { done(); }
            });
          });
    });
  },

  /* 页面销毁（2026-10-03 改）：**不再把 PAGE_ALIVE 置假**。
   * 为什么：lite 上 replace 的生命周期是「新页 onInit/onShow → 旧页 onDestroy」，
   *   旧实例的 onDestroy 会把**新实例**刚置上的 true 冲成 false ——
   *   于是当前活着的页被当成已销毁（见 onShow 里的长注释）。
   * 存活/失效判定改由 **PAGE_GEN 代际**负责（已在 dead() 与 lookupIn 里）：
   *   旧实例的读链因 myGen !== PAGE_GEN 自然停手，与生命周期先后顺序无关。
   * 这里只标记**本实例**已走，用于拦住「旧实例还去跳详情页」这一种副作用。*/
  onDestroy: function () {
    this._gone = true;
  },

  /* 进页：读键盘回填的输入并翻译；顺带补漏 —— 启动链里哪条索引失败了
   *（TRIED 已被放开），回页面时再给一次机会（BOOT_CHAIN 在跑时不能插队）*/
  /* 离开页面：释放表冠焦点 */
  onHide: function () {
    this.crown(false);
  },

  onShow: function () {
    /* ★★★ 存活标记必须在**可靠的 onShow** 里也置真（2026-10-03，真凶）！
     *   原来只有 onInit 置真，而 lite 的 onInit **本来就不靠谱**（它不可靠这件事，
     *   我们已经给它加了 onShow 兜底 —— 见 bootLoad / loadRows 等）。
     *   一旦 onInit 没跑、而旧实例的 onDestroy 跑过，PAGE_ALIVE 就**永远是假**：
     *     · hideLoading / 8 秒兜底 / failLoading 全部提前 return → **加载界面永不收起**
     *     · readRawfile 的 dead() 立刻为真 → 读链不收尾 → 索引永不就绪
     *   ⇒ 表现就是**本地联网都一直停在「正在查询中」**（结果其实已经拿到了）。*/
    PAGE_ALIVE = true;
    /* ★ 表冠焦点交给列表（不然滚不动）*/
    this.crown(true);
    /* ⚠️⚠️ 启动串行链（BOOT_CHAIN）在跑时，**绝不能发起任何文件读**！
     *   lite 的 file I/O 是串行的，并发会互相干扰（get/readText 失败甚至不回调），
     *   被干扰的那条索引就永远不就绪 —— 表现就是「本地词库用不了、联网正常」。
     *   曾经踩过：在 onShow 里无条件调 restoreTrMode() + readTrInputFile()，
     *   把 onInit 的「短语表 → 英汉索引 → 反查索引」串行链打断，词库全废。*/
    /* ★ 起链/补漏都交给 startBoot（唯一入口）——
     *   它内部保证「前置 I/O 做完才起链」，且重复调用自动忽略。*/
    this.startBoot();
    this.readTrInput();
  },

  /* ★★ 对照实验（2026-10-03）：用**完全相同的 API**去读**键盘自己那个 .dat**
   *   —— 那个文件在同台设备上被上游键盘成功读过（键盘功能正常即证据）。
   *   读到内容 ⇒ 问题出在我们这些文件；读不到 ⇒ 问题在 API/通道本身。*/
/* ★★★★ 判文件是否存在 —— **只能用 file.list 列目录**（2026-10-03，本工程实测）：
   *   ⚠️⚠️ 任何 file API 调用打在「可能不存在」的路径上（**包括 access / get 这种探测**）
   *      都会**卡死文件通道**，之后所有读都拿不到内容。
   *      （实测：把不存在的绝对路径放候选首位后连 dict_cn.idx 都变 -1；
   *        上一版用 access 探 shear.json，反而在启动链之前就把通道毒死，症状一模一样。）
   *   参考实现之所以安全：先**写**探针文件（写不存在的路径是安全的），
   *      再 get **那个已存在**的文件 —— 从不碰可能不存在的路径。
   *   ⇒ **file.list 列目录（目录一定存在）**是唯一安全的判存在手段。
   *   cb(ok)；list 失败/不回调（1.2s）按「不存在」处理。*/
  hasFile: function (name, cb) {
    if (!this.ensureFile()) { cb(false); return; }
    if (!this.fileApi.list) { cb(true); return; }   /* 无 list 能力 → 交回调用方（旧行为）*/
    var settled = false;
    var fin = function (ok) { if (settled) { return; } settled = true; cb(ok); };
    try {
      this.fileApi.list({ uri: 'internal://app',
        success: function (d) {
          var found = false;
          try {
            var fl = (d && d.fileList) ? d.fileList : [];
            for (var i = 0; i < fl.length; i++) {
              var nm = String((fl[i] && fl[i].uri) ? fl[i].uri : fl[i]);
              if (nm === name || nm.indexOf(name) >= 0) { found = true; break; }
            }
          } catch (e) {}
          fin(found);
        },
        fail: function () { fin(false); }
      });
      try { setTimeout(function () { fin(false); }, 1200); } catch (e) {}
    } catch (e) { fin(false); }
  },

  /* ★★★ 预防性创建键盘的 shear.json（2026-10-03 定位到的根因）：
   *   上游 crabKeyboard 的 onInit 直接读 internal://app/shear.json，而该文件
   *   **全新安装时不存在** → 触发「对不存在的路径发读请求 → 卡死文件通道」
   *   → 之后**所有**文件读都拿不到内容。本页先把文件建好，键盘那次读就必然成功。
   *   ⚠️ 只在确认不存在时才写（避免每次启动都多一次写请求）。*/
  /* ★ 补建键盘的 shear.json。
   *   ⚠️ 必须带 done 回调 —— 它内部也是**异步 I/O**（file.list + 可能的 writeText），
   *      如果「发起后不等」就让启动链开跑，两者又变成**并发文件 I/O** ✗
   *      （lite 串行 I/O：并发会让链上的读不回调 → B1 + I-1）。
   *   ⚠️ 800ms 兜底：list 万一不回调，也必须放行启动链，否则整页卡死。*/
  ensureKbFile: function (done) {
    var that = this;
    var fin = function () {
      var f = done;
      done = null;
      if (f) { try { f(); } catch (e) {} }
    };
    if (!this.ensureFile()) { fin(); return; }
    try { setTimeout(fin, 800); } catch (e) {}
    /* ⚠️ 只能用 hasFile（file.list）判断——绝不能用 access/get 探不存在的路径 */
    this.hasFile('shear.json', function (ok) {
      if (!ok) {
        try {
          that.fileApi.writeText({ uri: FILE_SHEAR, text: '[]',
            success: function () { fin(); }, fail: function () { fin(); } });
          return;
        } catch (e) {}
      }
      fin();
    });
  },

  ensureFile: function () {
    if (this.fileApi) { return true; }
    this.fileApi = file;
    return !!this.fileApi;
  },

  vibrate: function () {
    if (!this.vibratorApi) {
      this.vibratorApi = vibrator;
    }
    if (!this.vibratorApi) { return; }
    try { this.vibratorApi.vibrate({ mode: 'short' }); } catch (e) {}
  },

  toast: function (msg) {
    var that = this;
    this.toastText = String(msg || '').substring(0, 24);
    this.toastShow = true;
    try { if (this.toastTimer) { clearTimeout(this.toastTimer); } } catch (e) {}
    try { this.toastTimer = setTimeout(function () { that.toastShow = false; }, 2500); } catch (e) {}
  },

  applyMetrics: function () {
    var that = this;
    var dev = null;
    dev = device;
    if (!dev || !dev.getInfo) { return; }
    try {
      dev.getInfo({
        success: function (d) {
          var w = (d && d.windowWidth) ? d.windowWidth : 466;
          var h = (d && d.windowHeight) ? d.windowHeight : 466;
          that.screenW = w + 'px';
          that.screenH = h + 'px';
          that.toastTop = (h - 64) + 'px';
          that.toastLeft = ((w - 300) / 2) + 'px';   /* toast 宽 300，按屏宽居中 */
          /* ── 形态判定：方表 / 圆表 ──
           * ★ 只用**几何事实**（宽高比），**不信 `screenShape`**：
           *   实测预览器在这台**圆形**设备上返回了 `screenShape='rect'`（错的）——
           *   若是 `shape==='rect' || 高>宽` 这种 OR 判定，宽高比兜底永远轮不到，直接误判成方表。
           * 判据：方表 **408×480**（高明显大于宽）；圆表 **466×466 / 454×454**（宽高相等）。*/
          var isRect = (h > w + 10);
          that.screenShape = isRect ? 'rect' : 'circle';
          that.kbPage = isRect
            ? '/pages/keyboard_rect/keyboard'
            : '/pages/keyboard_circle/keyboard';
        },
        fail: function () {}
      });
    } catch (e) {}
  },

  /* ── 串行 GET（lite 真机并发 fetch 会卡死，必须一次一个）；10 秒超时、只回调一次 ── */
  ensureApi: function () {
    if (this.fetchApi) { return true; }
    this.fetchApi = fetchSys;
    return !!this.fetchApi;
  },

  getJson: function (url, cb) {
    if (!this.ensureApi()) { cb(false, '联网模块不可用'); return; }
    var done = false;
    var timer = null;
    var once = function (ok, d) {
      if (done) { return; }
      done = true;
      try { if (timer) { clearTimeout(timer); } } catch (e) {}
      cb(ok, d);
    };
    try { timer = setTimeout(function () { once(false, '超时未响应'); }, 10000); } catch (e) {}
    try {
      this.fetchApi.fetch({
        url: url,
        method: 'GET',
        header: { Accept: 'application/json' },
        success: function (res) {
          var raw = res ? res.data : null;
          var obj = null;
          if (raw && typeof raw === 'object') { obj = raw; }
          else { try { obj = JSON.parse(String(raw)); } catch (e) { obj = null; } }
          if (obj) { once(true, obj); } else { once(false, 'HTTP ' + (res ? res.code : 0)); }
        },
        fail: function (res, code) { once(false, '网络失败 ' + code); }
      });
    } catch (e) {
      once(false, '网络模块异常');
    }
  },

  /* ── 打开螃蟹键盘（CrabKeyboard）──
   * 圆表 → pages/keyboard_circle/keyboard（466）；方表 → pages/keyboard_rect/keyboard（408）
   * 完全按官方文档的参数契约传参，不做任何额外约定 */
/* 键盘返回后：取回填的输入并翻译（targetKey = trInput）*/
  readTrInput: function () {
    var t = '';
    try { t = trimStr(String(this.trInput || '')); } catch (e) { t = ''; }
    this.trInput = '';
    if (t) {
      /* ★★ 关键：params 通道成功时，也要把「待查文件」清掉。
       *   否则键盘写进去的内容会一直留着 —— 之后**任何一次回到主页**
       *   （比如从详情页点「返回」）都会读到它、又触发一次翻译，
       *   表现就是「返回后进入加载中、退不出去」。*/
      this.clearTrInputFile();
      this.applyTrText(t);
      return;
    }

    /* ★ 兜底通道：params 取不到时（部分设备/仿真器上 Router 的 params 注入会失效），
     *   读「来源页写下的待查文本」文件。
     *   ⚠️ 必须**延迟 + 重试**：来源页是「异步写文件 → 立刻跳转」，
     *      主页 onShow 立刻读会读到空（同一个异步时序坑）。
     *   ⚠️⚠️ 但**启动串行链在跑时不能读**（BOOT_CHAIN）—— 会与词库索引抢 file I/O，
     *      把索引拖死导致「本地词库用不了」。首次进入本来也不可能有待查文本
     *      （params 为空且没有来源页），所以直接跳过完全安全。*/
    if (BOOT_CHAIN) { return; }
    /* ⚠️ 只有「刚从键盘返回」才走文件兜底 —— 其它来源（详情页/历史页/笔记页返回）
     *   参数足够、不需要碰文件；无条件读会因频繁 I/O 卡死页面。*/
    if (KB_RETURN) { KB_RETURN = false; this.readTrInputFile(0); }
  },

  /* 清空「待查文本」文件（防止残留导致后续误触发翻译）。
   * ⚠️ 必须**清两次**：来源页是「异步写文件 → 立刻跳转」，
   *    若它的写入晚于本页第一次清空落地，文件会被写回内容 ——
   *    那样下次回到主页（详情页返回/右滑）又会误触发翻译、又跳详情页。
   *    间隔 600ms 再清一次，稳稳盖过那个竞态。*/
  clearTrInputFile: function () {
    var that = this;
    var wipe = function () {
      try {
        var f = file;
        if (f && f.writeText) {
          f.writeText({ uri: TR_INPUT_FILE, text: '', success: function () {}, fail: function () {} });
        }
      } catch (e) {}
    };
    wipe();
    try { setTimeout(wipe, 600); } catch (e) {}
  },

  /* 读待查文本文件；读不到就重试（最多 4 次 × 140ms ≈ 560ms）*/
  /* ★ 读「待查文本」文件（**仅键盘回填通道需要**）。
   * 调用条件（见 readTrInput）：params 为空 **且** 本次是键盘返回（KB_RETURN 标记）。
   * ⚠️ 不能无条件读：lite 上频繁 file I/O 会让页面卡死（本项目反复踩过），
   *    而「从详情页/历史页返回」等场景 params 已足够，无需碰文件。*/
  readTrInputFile: function (attempt) {
    var that = this;
    if (attempt > 3) { return; }
    try {
      var f = file;
      if (!f || !f.readText) { return; }
      f.readText({
        uri: TR_INPUT_FILE,
        length: 256,
        success: function (res) {
          var v = '';
          if (res) {
            if (typeof res.text === 'string') { v = res.text; }
            else if (typeof res === 'string') { v = res; }
          }
          v = trimStr(v);
          if (!v) {
            /* 文件还是空的 → 可能来源页刚写完还没落盘，隔一会儿再试 */
            try { setTimeout(function () { that.readTrInputFile(attempt + 1); }, 140); } catch (e) {}
            return;
          }
          /* 取到 → 立刻清空，避免下次 onShow 又读到、重复翻译 */
          try { f.writeText({ uri: TR_INPUT_FILE, text: '', success: function () {}, fail: function () {} }); } catch (e) {}
          that.applyTrText(v);
        },
        fail: function () {
          try { setTimeout(function () { that.readTrInputFile(attempt + 1); }, 140); } catch (e) {}
        }
      });
    } catch (e) {}
  },

  /* 展示待翻译文本并翻译 */
  applyTrText: function (t) {
    this.trText = t;
    this.trSrc = t;
    JUMP_AFTER = true;          /* 键盘输入触发的翻译：出结果后自动进详情页 */
    this.translate(t);
  },

  /* 联网 / 本地 切换（选择落盘，进出键盘页不丢）*/
  /* 打开「词典设置」独立页（联网 / 本地在那切换）*/
/* 打开「关于词典」独立页 */
/* 恢复上次选择的「联网 / 本地」 */
  /* 应用模式的落地：写进 data（界面）+ 同步回全局
   * persist = 是否把该值**写回全局**。
   *   ⚠️ 只有「确实读到用户的选择」才该写回。超时兜底的 'net' 是**猜测**，
   *      若也写回全局，就会把用户的真实选择（本地）永久覆盖掉 ——
   *      下次冷启动 appModeGet() 直接拿到这个假的 'net'，再也读不到文件里的 'local'。*/
  applyTrMode: function (t, persist) {
    if (!isMode(t)) { return; }
    MODE_KNOWN = true;
    var changed = (t !== this.trMode);
    /* ★ 只在**真的变了**才写 data（2026-10-03）：
     *   每次写 data 都会让 <list> 重渲染，而重渲染会**丢掉表冠焦点**。
     *   onShow 每次都会调 restoreTrMode → applyTrMode，若无脑赋值，
     *   表冠焦点就在每次进页面时被冲掉一次 —— 表现为「表冠滑不动」。*/
    if (changed) {
      this.trMode = t;
      this.trModeLabel = (t === 'net') ? '联网' : '本地';
    }
    /* ★ 把恢复到的值写回全局，否则「文件读到了」但全局仍为空，
     *   下一轮 appModeGet() 还是空 → 每次都要重新读文件。*/
    if (persist !== false && (changed || !appModeGet())) { appModeSet(t); }
    /* 模式真的变了且有正在查的文本 → 用新模式重翻一次。
     * ⚠️ REPLAYING 期间不重翻：那正是「挂起查询被重放」的时刻，
     *    重放路径会自己调 applyTrText → translate，再翻一次就成了递归。
     * ⚠️ 启动链在跑时不立刻翻（会与链上的 rawfile 读并发）→ 进延迟槽。*/
    if (changed && this.trText && !REPLAYING) {
      if (BOOT_CHAIN) { DEFER_TEXT = this.trText; }
      else { this.translate(this.trText); }
    }
  },

  /* ★★ 执行延迟槽里的查询（bootLoad 尾部调用：此时链已跑完、索引已就绪）*/
  runDeferred: function () {
    var t = DEFER_TEXT;
    DEFER_TEXT = '';
    if (!t) { return; }
    if (this.trText !== t) { this.trText = t; this.trSrc = t; }
    this.translate(t);
  },

  /* ★★★ 模式闸门：translate() 的第一道关卡。
   *
   * 根因（2026-10-02 修复「选了本地仍自动调有道词典」）：
   *   之前 translate() 直接 `if (this.trMode === 'local')`，而 data.trMode
   *   的初值是 'net'。真机冷启动时 app 全局是**空串**（app.js 初始即空），
   *   文件恢复又排在启动串行链的**最末尾**（phrase→dict.idx→dict_cn.idx→history 之后），
   *   而 onShow 的 readTrInput() 拿到键盘回填后**立刻**就调 translate() ——
   *   此时 this.trMode 仍是初值 'net' → 直接发有道请求，本地模式形同虚设。
   *
   * 现在：
   *   ① MODE_KNOWN 之前**不发任何网络请求**，把文本挂起；
   *   ② 同步再查一次全局（可能设置页刚写过）；
   *   ③ 仍未知 → 主动发起一次 restoreTrMode()（提前读文件，不等启动链）；
   *   ④ 恢复完成后自动重放挂起的查询。
   * 返回 true = 模式已确定，可以按 trMode 分流。*/
  modeGate: function (text) {
    if (MODE_KNOWN) { return true; }
    /* ① 同步再查一次全局：设置页可能刚写完（跨页 replace 后本页是全新实例）*/
    var g = appModeGet();
    if (isMode(g)) { this.applyTrMode(g); return true; }
    /* ② 本页 data 里可能已经有值（同一实例内切过模式）*/
    if (isMode(this.trMode) && this.trMode !== 'net') { MODE_KNOWN = true; return true; }
    /* ③ 未知 → 挂起本次查询，等模式恢复后重放 */
    PENDING_TEXT = text;
    if (!MODE_PENDING) { MODE_PENDING = true; }
    /* ★★★ 启动链正在跑 → **绝对不能再并发发一次文件读**（2026-10-03 真凶！）
     *   本页的启动链第 4 环就是 restoreTrMode（链自己会读模式文件）。
     *   而 modeGate 是「查询」路径 —— 它由 onShow→readTrInput→translate 触发，
     *   **时机正好落在链还在跑的时候**，原来这里会 `if (!MODE_READING) restoreTrMode()`
     *   → 在链中途插进一次无关的文件读 ✗
     *   lite 的文件 I/O 是串行的：并发读会互相干扰（不回调/失败），
     *   链被卡住 → **BOOT_CHAIN 永远 true** → replayPending 的 `if (BOOT_CHAIN) return`
     *   永远挡住重放 → 这次查询永远停在 gate，索引也永远读不到。
     *   实测指纹：`gate ... B1 ... I-1`（B1 = 链卡着、I-1 = 索引没加载）✓
     *   ⇒ 链在跑就**什么都不做**：链跑完（尾部）会自己调 replayPending() 接上这次挂起。*/
    if (BOOT_CHAIN) { return false; }
    /* 发起恢复。⚠️ MODE_READING 守卫：启动链可能正在读模式文件，
     *   绝不能再并发发一次（会破坏串行语义、把词库链拖死）。
     *   已在飞的那次完成后会调 replayPending()，自然接上这次挂起。*/
    if (!MODE_READING) { this.restoreTrMode(); }
    return false;
  },

  /* 模式恢复完成后：重放被闸门挂起的查询 */
  replayPending: function () {
    if (!MODE_PENDING) { return; }
    /* ⚠️⚠️ 启动串行链还在跑 → **绝不能现在重放**！
     *   重放会走 translate → localTranslate → waitForDict → loadDictIdx，
     *   与链上的 loadPhraseTable / loadDictIdx 并发抢 rawfile I/O ——
     *   Lite 上并发文件读会互相干扰（readText 失败甚至不回调），
     *   两条读链一起吊死 → 索引永远不就绪 → 查询 6 秒超时 → 回主菜单、无结果。
     *   ⇒ 挂起不动，等 bootLoad 收尾时（BOOT_CHAIN 置 false 后）再调一次本函数。*/
    if (BOOT_CHAIN) {
      /* ★ 兜底解锁（2026-10-03）：lite 的文件 I/O 不可靠 —— 万一链上某次读
       *   既不 success 也不 fail，链会**永远**停在 BOOT_CHAIN=true，
       *   被模式闸门挂起的查询就永远不重放（实测指纹 `gate ... B1 ... I-1`）。
       *   超过 12 秒仍未收尾 ⇒ 认定该链已失效，强制放行这次查询。
       *   （词库本次可能用不上，但**绝不能**让整个查询/界面永久卡死。）*/
      if (BOOT_T0 && (nowMs() - BOOT_T0) > 12000) { BOOT_CHAIN = false; }
      else { return; }
    }
    MODE_PENDING = false;
    var t = PENDING_TEXT;
    PENDING_TEXT = '';
    if (!t) { return; }
    if (!isMode(this.trMode)) { this.applyTrMode('net', false); }
    REPLAYING = true;
    this.applyTrText(t);
    REPLAYING = false;
  },

  /* 恢复上次选择的「联网 / 本地」
   * done = 本环结束回调（启动串行链用）。**全局命中时同步调用**（零 I/O）。*/
  restoreTrMode: function (done) {
    var that = this;
    var finished = false;
    var finish = function () {
      /* ★ 幂等：超时兜底与 readText 回调可能**都**触发，只能放行一次。
       *   否则 bootLoad 的 done 会被调两次、启动链逻辑错乱。*/
      if (finished) { return; }
      finished = true;
      MODE_READING = false;
      if (that.replayPending) { that.replayPending(); }
      /* ★ 排干等待队列：bootLoad 链首环若是被 modeGate 抢先发起的读挡住，
       *   它的 done 挂在这里，读完必须补上 —— 否则启动链永远停在第 0 环，
       *   BOOT_CHAIN 卡在 true，词库索引再也不会加载。*/
      var list = MODE_WAITERS;
      MODE_WAITERS = [];
      for (var i = 0; i < list.length; i++) {
        try { list[i](); } catch (e) {}
      }
      if (done) { done(); }
    };
    /* ★ 主通道：应用级全局（设置页写的就是它）—— 文件不可靠，不能只靠文件。
     *   同一进程内设置页写过后这里必然命中，**不产生任何文件 I/O**。*/
    var g = appModeGet();
    if (isMode(g)) { this.applyTrMode(g); finish(); return; }
    /* ⚠️ 已有一次模式文件读在飞（多半是 modeGate 抢先发起的）：
     *   不能再并发发一次（会破坏启动链串行语义、把词库链拖死），
     *   但要把 done 挂到队列里，等那次读完补上。*/
    if (MODE_READING) { if (done) { MODE_WAITERS.push(done); } return; }
    MODE_READING = true;
    /* 降级：读文件（冷启动恢复）*/
    if (!this.ensureFile()) { this.applyTrMode('net', false); finish(); return; }
    var got = false;
    /* ★★ 超时兜底（**必须**，这是「本地查询等几秒后失败回主菜单」的真凶）：
     *   lite 的文件 API 回调不可靠 —— `nx_trmode.txt` 在**首次运行时根本不存在**，
     *   部分固件对不存在的文件**既不 success 也不 fail**。
     *   而 restoreTrMode 是启动串行链的**首环**，一旦吊住：
     *     BOOT_CHAIN 永远 true → loadPhraseTable/loadDictIdx/loadDictCnIdx 全不执行
     *     → 索引永远 null → waitForDict 超时 → failLoading → 回主菜单、无结果。
     *   ⇒ 800ms 内无论如何必须放行。
     *   ⚠️ 但落回的 'net' 是**猜测**，必须 persist=false：只用于本次运行分流，
     *      绝不写回全局（否则会把用户真实的「本地」选择永久覆盖掉）。*/
    try {
      setTimeout(function () {
        if (got || finished) { return; }
        that.applyTrMode('net', false);
        finish();
      }, 800);
    } catch (e) {}
    /* ★★★ 读前先探存在性（2026-10-03 实测依据）：对**不存在的路径**发 readText
     *   会卡住文件通道 → 之后所有读都拿不到内容（实测：把未验证路径放候选首位后，
     *   连原本好用的 dict_cn.idx 都变成 -1）。
     *   nx_trmode.txt 在全新安装时不存在 → 原来直接读会**把启动链吊死在这一环**。
     *   参考实现（get_bundle_name.js）也是先探针确认再读。*/
    var readMode = function () {
      try {
        that.fileApi.readText({
        uri: FILE_TRMODE,
        length: 32,                      /* ⚠️ 必须给 length（不给=读全部，超 4KB 会失败）*/
        success: function (res) {
          got = true;
          var t = '';
          if (res) {
            if (typeof res.text === 'string') { t = res.text; }
            else if (typeof res === 'string') { t = res; }
          }
          t = trimStr(t);
          /* ⚠️ 读到空 / 非法值 = 「用户从没选过」→ 落回默认「联网」，
           *   而不是当作「未知」一直挂着（否则第一次查询会永远卡在加载界面）。
           * ⚠️⚠️ 但此时落回的 'net' 是**猜测**（文件是空的/没这个文件），
           *   必须 persist=false —— 否则会把全局里用户真实的选择覆盖掉。*/
          if (isMode(t)) { that.applyTrMode(t); }
          else { that.applyTrMode('net', false); }
          finish();
        },
        fail: function () {
          /* 读失败（首次运行 / 真机偶发）：落回默认「联网」，别把查询卡死。
           * ⚠️ persist=false：这是猜测，不能覆盖全局里用户真实的选择。*/
          if (!got) { that.applyTrMode('net', false); }
          finish();
        }
        });
      } catch (e) { that.applyTrMode('net', false); finish(); }
    };
    this.hasFile('nx_trmode.txt', function (ok) {
      if (!ok) { that.applyTrMode('net', false); finish(); return; }
      readMode();
    });
  },

  /* ── 读 rawfile（本地词库/短语表的入口）──
   * lite 上有三处硬约束，**缺一不可**（这是「本地词库用不了 / 卡死」的完整根因）：
   *
   *  ① URI 必须带 /app：internal://app/rawfile/<name>
   *     这正是螃蟹键盘 lookupDictV5 读拼音词典的写法（实测可用）。
   *     少写 /app（写成 internal://rawfile/...）会**静默失败**：不报错、也读不到。
   *
   *  ② **@system.file.readText 单次至多读 4KB** —— 官方文档（js-apis-system-file）：
   *     length 参数「默认值为 4096」；fail 错误码 302 = "要读取的文件内容超过 4KB"。
   *     ⇒ 不传 length 只拿到**前 4KB**（甚至直接 fail）！
   *     正解 = 分块循环读：position 每轮推进 4096。
   *     参考实现同样如此：第三方 app 的 readNormalText 先 get() 取长度、再循环读；
   *     螃蟹键盘 lookupDictV5 也是显式传 position/length 分段读 dat。
   *
   *  ③ ⚠️ **绝不能让 position 越过文件末尾**（本次卡死的真凶）。
   *     旧实现「读到空块才停」，必然多发一次越界请求：
   *     dict.idx 只有 1666 B，块 1 就读完了，却还会发 position=4096 的块 2；
   *     phrase.txt 8134 B 也会发 position=8192 的块 3。
   *     部分 Lite 固件遇到越界 position 时 readText **既不 success 也不 fail**，
   *     主线程就永远吊在那儿 → 应用卡在前台，连表冠都退出不了。
   *     ⇒ 正解：**先用 file.get 取到文件字节数，算准块数，读到尾就停**，
   *       一次越界请求都不发（参考 app 的 readNormalText 就是这么做的）。
   *
   * 另：块间 setTimeout 用 READ_TICK（10ms）让出 runtime，**不要用 0**
   *（0 在部分 Lite 固件上等于不让出，会把 UI 与系统事件一起饿死）。
   *
   * 读到 minLen 以上即回调；两个候选 URI 都不足时，回调其中**最长**的（不丢数据）。
   * ⚠️ EOF 在部分固件上走 fail 而不是 success —— fail 一律按「读毕」处理。 */
  readRawfile: function (name, minLen, size, cb) {
    var that = this;
    /* 候选 URI（依据 hmlwskill §真机文件系统：数据放 resources/rawfile，
     * 运行时用 internal://app/rawfile/... 读 —— 技能规定做法，不再自己发明路径）。*/
    var uris = ['internal://app/rawfile/' + name,
                'internal://rawfile/' + name];
    var ui = 0;                 /* 当前候选 URI 下标 */
    var tries = 0;              /* 当前 URI 已试次数（分块读偶发失败 → 重读）*/
    var RETRY_MAX = 1;          /* ★ 不重试（原来 2）：重试会成倍放大文件请求量 */
    var done = false;
    var best = '';
    /* size = 该文件的精确字节数（0/undefined = 未知，退回原来的行为）*/
    var bytes = (typeof size === 'number' && size > 0) ? size : 0;
    /* ★★ 本文件是否为「纯 ASCII」资源（字符数 == 字节数）。
     *   索引族全是 ASCII → 可以用「返回长度 < 请求长度」判 EOF，**与 size 常量无关**；
     *   phrase.txt 含中文（字符数 < 字节数）→ 不能用这个判据，只能靠 size 夹长。*/
    /* ★ size 未给（0）的都是**纯 ASCII 索引**（字符数==字节数）→ 可用「返回长度<请求长度」判 EOF；
     *   给了 size 的（ph.dat 含中文）字符数≠字节数 → 只能靠 size 夹长。*/
    var ascii = (bytes === 0);
    /* ★ 记下本次读链属于哪一代页面：旧实例的链绝不复活（见 PAGE_GEN 注释）*/
    var myGen = PAGE_GEN;
    /* ★ 每条链都挂一个「保底收尾」：万一某条 readText 既不 success 也不 fail
     *   （Lite 固件真实存在），链会吊死 → bootLoad 的 done 永不触发 → 索引永不加载。
     *   到点无论如何都回调一次（拿已读内容），保证串行链一定往下走。
     *   ⚠️ 放宽到 6s：现在每个 URI 允许重试 1 次，最坏 2 URI × 2 次 × 4 块 ≈ 更久。*/
    var settledOnce = false;
    var settle = function (txt) {
      if (settledOnce) { return; }
      settledOnce = true;
      finish(txt);
    };
    try {
      setTimeout(function () {
        /* ⚠️ 代际校验：旧页面的兜底定时器绝不能触发新页面的链 */
        if (myGen !== PAGE_GEN) { return; }
        if (settledOnce) { return; }
        settle(best);              /* 拿已读内容收尾，绝不让链吊死 */
      }, 3000);
    } catch (e) {}

    function finish(txt) {
      if (done) { return; }
      done = true;
      cb(txt || '');
    }

    /* 代际 + 存活双重校验：任一不符 → 本链属于旧页面，立即停手 */
    function dead() {
      return done || !PAGE_ALIVE || myGen !== PAGE_GEN;
    }

    /* 从 uri 分块读全。先 file.get 拿长度 → 算准块数 → 读到尾就停，绝不越界。
     * file.get 不可用时退回「读到空块/重复块为止」+ 块数兜底上限。 */
    function readAll(uri, onDone) {
      var acc = '';
      var pos = 0;
      var guard = 0;
      var total = (bytes > 0) ? bytes : -1;   /* ★ 先用常量给的精确长度兜底，不依赖 file.get */
      var maxChunks = MAX_CHUNKS;
      var prev = '';

      /* 收尾出口：ok = 是否「读满已知长度」。
       * ⚠️ 拿不到长度（file.get 不可用）时才退回 minLen 粗判（旧行为）。
       * ⚠️⚠️ **必须单次**：部分 Lite 固件会对同一个 readText 同时走 success 和 fail，
       *   双回调 → onDone 调两次 → 上层重试链**指数级翻倍** → 文件 API 被灌爆 → 卡死。*/
      var doneOnce = false;
      function done(ok) {
        if (doneOnce) { return; }
        doneOnce = true;
        onDone(acc, !!ok || (total < 0 && acc.length >= minLen));
      }

      function loop() {
        if (dead()) { return; }
        /* 已知长度 → 读完最后一块就停，**一次越界请求都不发** */
        if (total >= 0 && pos >= total) { done(true); return; }
        guard = guard + 1;
        if (guard > maxChunks) { done(false); return; }
        /* ★★★ 关键修正（2026-10-03）：`length` 必须**夹到剩余字节数** ——
         *   绝不能请求越过文件末尾的区间！
         *   旧写法恒传 READ_CHUNK(4096)，最后一块必然越界：
         *     dict.idx 13799 B → 第 4 块请求 position=12288 + 4096 = 16384 > 13799。
         *   部分 Lite 固件对「越界区间」直接 fail → 拿到**残缺内容** →
         *   dictParseIdx 行数自校验不过 → DICT_SAMP 永远为 null →
         *   本地查询**全部**报「未收录」（= 用户反馈的「本地词库无法搜索」）。
         *   ⚠️ 只在「需要分块、且最后一块不满」时暴露 ——
         *      词库从 5000 词（dict.idx 2782 B，单块）扩到 11335 词（13799 B，4 块）
         *      后**必然**命中，所以表现为「扩容/大改之前能用」。*/
        var ask = READ_CHUNK;
        if (total >= 0) {
          var rem = total - pos;
          if (rem <= 0) { done(true); return; }
          if (rem < ask) { ask = rem; }
        }
        try {
          that.fileApi.readText({
            uri: uri,
            position: pos,
            length: ask,
            success: function (res) {
              if (dead()) { return; }
              var t = '';
              if (res) {
                if (typeof res.text === 'string') { t = res.text; }
                else if (typeof res === 'string') { t = res; }
              }
              if (!t) { done(false); return; }          /* 空块 → 已到文件尾 */
              if (t === prev) { done(false); return; }  /* 同一块重复返回 → 固件异常，停 */
              prev = t;
              acc = acc + t;
              /* 按「请求量」推进（= 夹过的 ask），不按返回长度（部分固件返回值不可靠） */
              pos = pos + ask;
              /* ★★★ ASCII 资源：**返回长度 < 请求长度 ⇒ 已到文件尾**。
               *   这是**不依赖 size 常量**的 EOF 判据，且从此**绝不**再发越界探测请求
               *   （原来靠 size 判，size 一旦与实际不符就会一直往后探测 → 猛砸文件系统）。*/
              if (ascii && t.length < ask) { done(true); return; }
              try { setTimeout(loop, READ_TICK); } catch (e) { done(false); }
            },
            fail: function () { done(false); }          /* EOF/越界走 fail 的固件 */
          });
        } catch (e) { done(false); }
      }

      /* 先取文件长度（拿得到就精确控制块数，拿不到也不影响读，只是少了越界保护）。
       * ⚠️ 但 get 本身也不能完全信任 —— 万一它不回调，读链就永远不启动，
       *    所以同时挂一个 500ms 兜底：到点无论如何都开始读（用保守块数）。*/
      var started = false;
      function start() {
        if (started || dead()) { return; }
        started = true;
        loop();
      }
      try { setTimeout(start, 500); } catch (e) { start(); }
      try {
        if (that.fileApi.get) {
          that.fileApi.get({
            uri: uri,
            success: function (res) {
              if (dead()) { return; }
              var n = 0;
              if (res) {
                if (typeof res.length === 'number') { n = res.length; }
                else if (typeof res === 'number') { n = res; }
              }
              /* ⚠️ 只允许**收小**，绝不放大小：固件若报出比实际更大的长度，
               *   会让后续请求越界 → 永久吊住。常量给的已知长度是可信上限。*/
              if (n > 0 && (total <= 0 || n < total)) { total = n; }
              if (total > 0) { maxChunks = Math.ceil(total / READ_CHUNK) + 1; }
              start();
            },
            fail: function () { start(); }
          });
        } else {
          start();
        }
      } catch (e) { start(); }
    }

    /* ★ 读完一个候选 URI 后的判定 + 重试。
     *   ⚠️⚠️ 旧逻辑用 `best.length >= minLen` 判成功 —— 而 minLen 只是**粗估**
     *      （dict.idx 给 400，实际 13799）→ **残缺内容被当成功接受** →
     *      索引静默解析失败 → 本地查询全废。这是「本地词库无法搜索」的根因之一。
     *   现在：只有 readAll 报 complete（读满 file.get 给出的长度）才算成功；
     *      否则同一 URI 重试（分块读偶发失败），试满再换下一个候选 URI。*/
    /* ★ 重入守卫：同一时刻只允许一条读链在飞。
     *   否则重试定时器重入会让两条链并行，且每轮翻倍 → 灌爆文件 API → 卡死。*/
    var inFlight = false;
    function attempt() {
      if (dead() || inFlight) { return; }
      if (ui >= uris.length) { settle(best); return; }
      if (!that.ensureFile()) { settle(best); return; }
      var uri = uris[ui];
      inFlight = true;
      readAll(uri, function (txt, complete) {
        inFlight = false;
        if (dead()) { return; }
        if (txt.length > best.length) { best = txt; }
        if (complete) {
          /* ★ 只在**真正读全**时才记住前缀 —— 否则 lookupIn 会拿错误前缀去读 dict.txt */
          RAWFILE_PREFIX = uri.substring(0, uri.length - name.length);
          settle(best);
          return;
        }
        tries = tries + 1;
        if (tries >= RETRY_MAX) { ui = ui + 1; tries = 0; }
        try { setTimeout(attempt, READ_TICK); } catch (e) { settle(best); }
      });
    }

    attempt();
  },

  /* 载入索引 → 内存里拿到采样点。
   * done = 本条读链结束（无论成败），供启动串行链接力。*/
  /* ★★★ 完全照搬 crabKeyboard（lookupDictV5.js）的读法 —— 真机唯一验证可用的形态：
   *     File.readText({ uri, position, length, success: d => d.text, fail: ... })
   *   —— 一次读、精确长度、**不重试、不分块、不加超时**。
   *   它成立的前提是：**索引被物理切成 ≤1KB 的小片**（key0/key1/… 那样）。
   *   本工程的 ltdict 也已照此切好：eni0..13 / ph0..8 / cni0..1（tools/split_dict_parts.py）。
   *   ⚠️ 之前那套「单文件 + 分块 + 重试 + 500ms/60ms 延时 + 全局超时」的机器，
   *      本身就是所有疑难杂症（B1/I-1、读超时清空数据）的来源 ⇒ 全部弃用。*/
  readPart: function (prefix, idx, done) {
    if (!this.ensureFile()) { done(null); return; }
    var lens = PART_LEN[prefix] || [];
    if (idx >= lens.length) { done(null); return; }      /* 表里没有这一片 = 读到头 */
    var len = lens[idx];                                 /* ★ 精确长度（照键盘的 vLen）*/
    var uri = RAWFILE_PREFIX + 'ltdict/' + prefix + idx + '.dat';
    /* ★ 超时兜底（可观测）：1800ms 内既不 success 也不 fail ⇒ 记下是哪一片并**继续下一片**。
    *   lite 的读回调不可靠；但至少**不能让它把整条启动链吊死**（那是 B1 + I-1 的由来）。*/
    var settled = false;
    try {
      try { setTimeout(function () {
        if (settled) { return; }
        settled = true;
        if (!PART_HUNG) { PART_HUNG = prefix + idx; }
        done('');
      }, 1800); } catch (e) {}
      this.fileApi.readText({
        uri: uri, position: 0, length: len,
        success: function (d) {
          if (settled) { return; }
          settled = true;
          done((d && typeof d.text === 'string') ? d.text : '');
        },
        fail: function () {
          if (settled) { return; }
          settled = true;
          if (!PART_HUNG) { PART_HUNG = prefix + idx + '!'; }   /* fail 也是异常信号 */
          done(null);      /* null = 没有这一片（读到头了）*/
        }
      });
    } catch (e) { done(null); }
  },

  /* 按顺序把 prefix0.dat / prefix1.dat / … 读完（每片一次简单读）。
   * max 只是防呆上限（真实片数见 ltdict/PARTS.txt）。*/
  readAllParts: function (prefix, max, done) {
    var that = this;
    var acc = '';
    function step(i) {
      var n = (PART_LEN[prefix] || []).length;
      if (i >= n || i >= max) { done(acc); return; }
      that.readPart(prefix, i, function (t) {
        if (t === null) { done(acc); return; }        /* 读不到 = 没有更多片 */
        acc = acc + t;
        step(i + 1);
      });
    }
    step(0);
  },

  loadDictIdx: function (done) {
    var that = this;
    if (DICT_TRIED) { if (done) { done(); } return; }
    DICT_TRIED = true;
    this.readAllParts('eni', 40, function (txt) {
      IDX_LEN = txt ? txt.length : -1;
      var p = txt ? dictParseIdx(txt) : null;
      if (!p) {
        DICT_TRIED = false;       /* 失败：放开 TRIED，允许 onShow 再试一次 */
        if (done) { done(); }
        return;
      }
      DICT_SAMP = p.samp;
      DICT_TOTAL = p.total;
      DICT_ROWS = p.rows;
      DICT_URI = RAWFILE_PREFIX + 'ltdict/en.dat';
      if (done) { done(); }
      /* 索引刚就绪：若刚才那次查询已落到降级路径，立刻重翻一遍。
       * ⚠️ 链还在跑 → 进延迟槽，等 bootLoad 收尾统一执行（避免与链上读并发）。*/
      if (that.trText && that.trMode === 'local') {
        if (BOOT_CHAIN) { DEFER_TEXT = that.trText; } else { that.translate(that.trText); }
      }
    });
  },

  /* 载入中文反查表的索引（dict_cn.idx）—— 本地模式从此支持「中文词 → 英文」。
   * done = 本条读链结束（无论成败）。*/
  loadDictCnIdx: function (done) {
    var that = this;
    if (CN_TRIED) { if (done) { done(); } return; }
    CN_TRIED = true;
    this.readAllParts('cni', 8, function (txt) {
      var p = txt ? dictParseIdx(txt) : null;
      if (!p) {
        CN_TRIED = false;         /* 失败：放开 TRIED，允许 onShow 再试一次 */
        if (done) { done(); }
        return;
      }
      CN_SAMP = p.samp;
      CN_TOTAL = p.total;
      CN_ROWS = p.rows;
      CN_URI = RAWFILE_PREFIX + 'ltdict/cn.dat';
      if (done) { done(); }
      /* ★ 之前漏了这条（英文版有、中文版没有）：中文索引就绪后也要重翻——
       * 否则首次查询落在就绪之前，界面显示「查不到」后就再也不修正，
       * 看起来就是「中译英坏了」。
       * ⚠️ 链还在跑 → 进延迟槽（避免与链上读并发）。*/
      if (that.trText && that.trMode === 'local') {
        if (BOOT_CHAIN) { DEFER_TEXT = that.trText; } else { that.translate(that.trText); }
      }
    });
  },

  /* 通用按需查：在 samp 索引上二分 → 只读命中「两段」→ 段内线性查。cb(line|null)。
   * 英汉词库（dict.txt）与中文反查表（dict_cn.txt）共用同一套逻辑。 */
  lookupIn: function (samp, total, uri, word, cb) {
    var w = trimStr(word).toLowerCase();
    if (!w) { cb(null); return; }
    if (!samp) { cb(null); return; }
    if (!this.ensureFile()) { cb(null); return; }
    /* 同一时刻只放一个按需读进门（见 LOOKUP_BUSY 注释） */
    if (LOOKUP_BUSY) { cb(null); return; }
    var gi = dictSegIndex(samp, w);
    var g = (gi < 0) ? 0 : gi;                   /* w 比首个采样点还小 → 从第 0 段找 */
    var start = samp[g].off;
    if (start >= total) { cb(null); return; }    /* 索引与数据不匹配时保护：绝不越界读 */
    /* 一次读「两段」而不是一段：w 可能正好落在段边界上，此时它的前缀命中候选
     * 是下一段的第一行 —— 多读一段即可覆盖；两段上限由 gen_dict_idx 保证 ≤ 4KB。 */
    var e2 = g + 2;
    var end = (e2 < samp.length) ? samp[e2].off : total;
    if (end > total) { end = total; }            /* 同样不许越过文件末尾 */
    var len = end - start;
    if (len <= 0) { cb(null); return; }
    if (len > 4096) { len = 4096; }              /* readText 单次上限，防御 */
    LOOKUP_BUSY = true;
    /* ★ 记下本次按需读属于哪一代页面：旧实例的读绝不复活、也不误释放新链的锁 */
    var myGen = PAGE_GEN;
    /* 兜底释放：万一 readText 不回调，别把词库永久锁死在「忙」上。
     * ⚠️ 加代际校验：旧实例的兜底定时器若在新实例已开跑后才到点，
     *    会把**新实例**的 LOOKUP_BUSY 误清掉 → 并发两条按需读。*/
    try {
      setTimeout(function () { if (myGen === PAGE_GEN) { LOOKUP_BUSY = false; } }, 3000);
    } catch (e) {}
    try {
      this.fileApi.readText({
        uri: uri,
        position: start,
        length: len,
        success: function (res) {
          if (myGen === PAGE_GEN) { LOOKUP_BUSY = false; }
          /* 代际不符 = 旧页面留下的读 → 丢弃结果（别污染新实例的界面）*/
          if (!PAGE_ALIVE || myGen !== PAGE_GEN) { return; }
          var t = '';
          if (res) {
            if (typeof res.text === 'string') { t = res.text; }
            else if (typeof res === 'string') { t = res; }
          }
          cb(dictFindInSeg(t, w));
        },
        fail: function () {
          if (myGen === PAGE_GEN) { LOOKUP_BUSY = false; }
          if (!PAGE_ALIVE || myGen !== PAGE_GEN) { return; }
          cb(null);
        }
      });
    } catch (e) {
      if (myGen === PAGE_GEN) { LOOKUP_BUSY = false; }
      if (myGen === PAGE_GEN) { cb(null); }
    }
  },

  /* 英 → 中：查英汉词库。cb(line|null)，line 形如「goose|/ɡuːs/|n. 鹅」 */
  /* ★ 英→中：交给上游实现（rawfile/enst） */
  dictLookup: function (word, cb) {
    var w = trimStr(word).toLowerCase();
    if (!w) { cb(null); return; }
    if (!this.ensureFile()) { cb(null); return; }
    try {
      lookupDict.lookupDict(DICT_BASE_DIR, w, function (k, v) {
        cb(v ? String(v) : null);
      });
    } catch (e) { cb(null); }
  },

  /* 中 → 英：查中文反查表。cb(line|null)，line 形如「鹅|goose」 */
  /* ★ 中→英：交给上游实现（rawfile/cnst） */
  dictLookupCn: function (word, cb) {
    var w = trimStr(word);
    if (!w) { cb(null); return; }
    if (!this.ensureFile()) { cb(null); return; }
    try {
      lookupDict.lookupDict(CN_BASE_DIR, w, function (k, v) {
        cb(v ? String(v) : null);
      });
    } catch (e) { cb(null); }
  },

  /* 载入 rawfile/phrase.txt（150 条常用短语）。done = 本条读链结束（无论成败）*/
  loadPhraseTable: function (done) {
    var that = this;
    /* minLen 按**字符数**给（phrase.txt 8134 字节 / 6736 字符）；
     * 这里只要「区分空与正常」即可，给 1/3 大小留足余量，避免误判成读不全 */
    this.readAllParts('ph', 12, function (t) {
      if (t) { PHRASE_TABLE = t; PHRASE_LIST = null; }
      if (done) { done(); }
      /* ⚠️ 链还在跑 → 进延迟槽（避免与链上读并发）*/
      if (t && that.trText && that.trMode === 'local') {
        if (BOOT_CHAIN) { DEFER_TEXT = that.trText; } else { that.translate(that.trText); }
      }
    });
  },

  translate: function (text) {
    var that = this;
    if (!text) { return; }
    /* ★ 先亮出加载界面：用户先看到「正在查询」，再看到结果 */
    this.setLoading(true);
    this.loadingText = '正在查询…';
    LOADING_T0 = nowMs();
    /* 兜底：万一某条失败分支没走到收尾，也要把加载界面收掉（不能卡住）。
     * ⚠️ 8 秒（不是 3 秒）：本地查询可能因「词库加载中」而多等一会儿，
     *    3 秒会把还在等待的加载界面提前关掉。*/
    LOAD_SEQ = LOAD_SEQ + 1;
    var mySeq = LOAD_SEQ;
    try {
      setTimeout(function () {
        if (!PAGE_ALIVE) { return; }                     /* 页面已销毁 → 不回调 */
        if (mySeq === LOAD_SEQ) { that.setLoading(false); }
      }, 8000);
    } catch (e) {}
    TR_T0 = nowMs();            /* 「查询耗时」起点（详情页会显示）*/
    /* ★★★ 模式闸门：模式未确定时**绝不发网络请求**（见 modeGate 注释）。
     *   恢复完成后会自动重放这次查询（replayPending → applyTrText → translate）。*/
    if (!this.modeGate(text)) { this.dbg('gate'); return; }
    if (this.trMode === 'local') { this.localTranslate(text); return; }
    /* 含中文 → 译成英文；否则译成中文 */
    var hasCjk = false;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c >= 0x4e00 && c <= 0x9fff) { hasCjk = true; break; }
    }
    var from = hasCjk ? 'zh-CN' : 'en';
    var to = hasCjk ? 'en' : 'zh-CN';
    this.trFrom = from;
    this.trDst = '翻译中…';
    this.trInfo = (hasCjk ? '中文 → English' : 'English → 中文');
    /* ⚠️⚠️ 联网前最后一道硬拦截（兜底防线）。
     *   modeGate 已在 translate() 开头把守，但那是「异步恢复模式」的窗口；
     *   这里在**同步发请求的前一毫秒**再确认一次：只要此刻 trMode 是 local，
     *   就地改走本地词库，一个网络包都不发。
     *   （覆盖未来任何新增的翻译入口忘记走 modeGate 的情况。）*/
    if (this.trMode === 'local') { this.localTranslate(text); return; }
    /* 词典模式（多义项）：英→中取 ec、中→英取 ce；查不到词条再走整句翻译兜底 */
    this.getJson(YD + encodeURL(text) + (hasCjk ? YD_CE : YD_EC), function (ok, d) {
      var out = hasCjk ? parseYoudaoCe(d) : parseYoudaoEc(d);
      if (ok && out) {
        that.trDst = out;
        that.recordTr(that.trSrc, out, '', '有道词典');
        that.trInfo = (hasCjk ? '中文 → English' : 'English → 中文') + ' · 有道词典';
        return;
      }
      that.getJson(MYMEM + encodeURL(text) + '&langpair=' + from + '%7C' + to, function (ok2, d2) {
        var t2 = '';
        if (ok2 && d2 && d2.responseData) { t2 = String(d2.responseData.translatedText || ''); }
        if (!t2) {
          that.failLoading('翻译失败，请重试');
          return;
        }
        that.trDst = t2;
        that.recordTr(that.trSrc, t2, '', '整句翻译');
        that.trInfo = (hasCjk ? '中文 → English' : 'English → 中文') + ' · 整句翻译';
      });
    });
  },

  /* 本地（离线）翻译：中→英查短语表，英→中查词库（二分） */
  localTranslate: function (text) {
    var t = trimStr(text);
    if (!t) { return; }
    var hasCjk = false;
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i);
      if (c >= 0x4e00 && c <= 0x9fff) { hasCjk = true; break; }
    }
    if (hasCjk) {
      var that = this;
      var ph = phraseFind(t);
      if (ph) {
        that.trDst = ph[1];
        that.recordTr(t, ph[1], '', '本地短语');
        that.trInfo = '本地短语 · 中文→English';
        return;
      }
      /* 整句没命中 → 查中文反查表（dict_cn：释义里的中文词 → 英文）。
       * 回调里不能用 this（lite 约束），统一用闭包 that */
      /* ★ 反查索引尚未就绪 → 显示「词库加载中…」并等它（不能直接报「未收录」，
       *   那是误报：索引加载完 loadDictCnIdx 尾部会自动重翻一次）。*/
      if (!CN_SAMP) { this.waitForDict('cn'); return; }
      this.dictLookupCn(t, function (line) {
        if (line) {
          var p2 = line.indexOf('|');
          var dst = (p2 < 0) ? '' : line.substring(p2 + 1);
          that.trDst = dst.split(',').join(' / ');
          that.recordTr(t, that.trDst, '', '本地词库');
          that.trInfo = '本地词库 · 中文→English（' + CN_ROWS + ' 词）';
          return;
        }
        that.failLoading('未收录，试试联网模式');
      });
      return;
    }
    var that = this;
    /* ★ 英汉索引尚未就绪 → 显示「词库加载中…」并等它（同理，避免误报未收录）*/
    if (!DICT_SAMP) { this.waitForDict('en'); return; }
    /* 查词库要读文件（按需读那一段），所以是异步的 */
    this.dictLookup(t, function (line) {
      var e = line ? dictSplit(line) : null;
      if (e) {
        that.trDst = joinSenses(e.mean);
        that.recordTr(t, that.trDst, e.ph, '本地词库', e.ex, e.tr);
        that.trInfo = '本地词库 · ' + (e.pos ? e.pos + ' ' : '') + e.ph + '（' + DICT_ROWS + ' 词）';
        return;
      }
      that.failLoading('未收录，试试联网模式');
    });
  },

  /* 翻译成功的统一出口：算耗时 + 写「最近结果」（详情页读）+ 记历史 + 必要时跳详情页。
   * phone = 音标（本地词库有、联网/反查没有就传空串），srcName = 来源简称。*/
  recordTr: function (src, dst, phone, srcName, ex, tr) {
    var that = this;
    var ms = 0;
    if (TR_T0) { ms = nowMs() - TR_T0; }
    if (ms < 0) { ms = 0; }
    var jump = JUMP_AFTER;
    JUMP_AFTER = false;
    this.hideLoading();          /* ★ 结果已出 → 收起加载界面（切模式重译时也会正确收起）*/
    this.addHistory(src, dst);
    /* ★ 必须等「最近结果」**写完**再跳详情页：writeText 是异步的，
     *   早跳一步详情页 onInit 就会读到旧数据 —— 表现就是「搜出来没结果」。
     *   同时挂 300ms 兜底：万一 writeText 回调不触发，也不能把用户卡在主页。*/
    var moved = false;
    var go = function () {
      /* ⚠️ 本实例已销毁 → 绝不导航（否则旧实例的异步回调会把用户从当前页甩走）*/
      if (moved || !jump || that._gone) { return; }
      moved = true;
      /* ★★ 关键：「加载界面」要**至少显示 LOADING_MIN 之后**才跳详情。
       *   本地查询只要几十毫秒 —— 不等的话遮罩刚亮就跳走了，用户根本看不见
       *   （这正是「输入完没有加载界面」的真凶）。*/
      var held = LOADING_T0 ? (nowMs() - LOADING_T0) : LOADING_MIN;
      var wait = LOADING_MIN - held;
      if (wait < 0) { wait = 0; }
      try {
        setTimeout(function () {
          if (!PAGE_ALIVE) { return; }                   /* 页面已销毁 → 不跳转 */
          that.setLoading(false);
          that.openDetail();
        }, wait);
      } catch (e) {
        that.setLoading(false);
        that.openDetail();
      }
    };
    try { setTimeout(go, 300); } catch (e) {}
    this.writeLast(src, dst, phone, srcName, ms, ex, tr, go);
  },

  /* 「最近一次结果」→ 详情页读它拿全部字段：原文|译文|音标|来源|耗时ms */
  writeLast: function (src, dst, phone, srcName, ms, ex, tr, cb) {
    var done = function () { if (cb) { cb(); } };
    if (!this.ensureFile()) { done(); return; }
    var txt = oneLine(src, 60) + '|' + oneLine(dst, 120) + '|'
            + oneLine(phone, 30) + '|' + oneLine(srcName, 20) + '|' + ms + '|'
            + oneLine(ex, 100) + '|' + oneLine(tr, 70);
    try {
      this.fileApi.writeText({
        uri: FILE_LAST,
        text: txt,
        success: function () { done(); },
        fail: function () { done(); }
      });
    } catch (e) { done(); }
  },

  /* 打开单词笔记页 */
/* 打开历史页（点条目会把原文带回主页自动翻译）*/
  /* 右滑退出应用（照 Weardict 原包 home 页：direction==='right' && distance>=150 → terminate()）
   * ⚠️ 挂在 <list>/<stack> 上才可靠，div 的 onswipe 真机不触发。*/
  handleSwipe: function (e) {
    if (!e || e.direction !== 'right') { return; }
    if (e.distance !== undefined && e.distance < 150) { return; }
    var app = null;
    app = appSys;
    if (app) {
      if (app.default && typeof app.default.terminate === 'function') { app.default.terminate(); return; }
      if (typeof app.terminate === 'function') { app.terminate(); return; }
    }
    this.toast('退出失败');
  },

  /* ★ 本地查询时索引还没就绪 → 显示「词库加载中…」等待，而不是误报「未收录」。
   *   索引就绪后 loadDictIdx / loadDictCnIdx 的尾部会自动再翻一次（trText + local 模式），
   *   所以这里只要触发加载 + 挂个超时兜底即可。
   *
   * ⚠️⚠️ 2026-10-02 关键修正：**启动链在跑时绝不能自己发起 loadDictIdx**！
   *   启动链本身就在按序读 rawfile，这里再并发发一次 → 两条读链互相干扰
   *   （Lite 上 readText 可能失败甚至不回调）→ 索引永远不就绪
   *   → 6 秒超时 → failLoading → 「等几秒自动回主菜单、无结果」。
   *   正确做法：链在跑就只是「显示加载中 + 等」，链跑完会调 replayPending 重放。*/
  waitForDict: function (kind) {
    var that = this;
    this.loadingText = '词库加载中…';
    this.dbg('wait');
    /* 索引已就绪（链早就跑完了）→ 不必等，直接让调用方走重翻路径 */
    var ready = (kind === 'cn') ? CN_SAMP : DICT_SAMP;
    if (ready) { return; }
    if (BOOT_CHAIN) {
      /* 启动链在跑：**不发起任何读**，等链跑完（bootLoad 尾部会 replayPending）。
       * 这里只挂超时兜底，避免链万一卡住时用户永远停在加载界面。*/
      this.waitDictTimeout(kind);
      return;
    }
    /* 链没在跑但索引仍缺 → 说明链早就失败了（TRIED 已放开）→ 走完整串行链兜底，
     * 而不是单独发一个 loadDictIdx（那又会与链上其它读并发）。*/
    this.bootLoad();
    this.waitDictTimeout(kind);
  },

  /* waitForDict 的超时兜底：N 秒还没就绪就明确报错（避免一直卡在加载界面）。
   * ⚠️ 时间放宽到 10 秒：启动链含 4 次串行文件读（每次都可能带 500ms get 兜底），
   *    6 秒在冷启动时太紧，会把「正常但稍慢」误判成失败。*/
  waitDictTimeout: function (kind) {
    var that = this;
    var mySeq = LOAD_SEQ;
    try {
      setTimeout(function () {
        if (mySeq !== LOAD_SEQ || !that.loading) { return; }
        var ok = (kind === 'cn') ? CN_SAMP : DICT_SAMP;
        if (ok) { return; }                  /* 已就绪，交给自动重翻收尾 */
        that.failLoading('词库加载失败，试试联网模式');
      }, 10000);
    } catch (e) {}
  },

  /* ★ 查不到：**不跳详情页**，直接在加载界面上提示，停留一会儿再收起（露出主菜单）。
   *   照用户要求：没搜到 → 加载界面提示 → 回到主菜单。*/
  failLoading: function (msg) {
    var that = this;
    this.loadingText = String(msg || '未找到相关词条').substring(0, 16);
    this.trDst = '';
    this.trInfo = this.loadingText;
    var mySeq = LOAD_SEQ;
    try {
      setTimeout(function () {
        if (!PAGE_ALIVE) { return; }           /* 页面已销毁 → 不回调 */
        if (mySeq !== LOAD_SEQ) { return; }    /* 已经不是这次查询了 → 不动 */
        that.setLoading(false);
        that.loadingText = '正在查询…';       /* 复位，供下次使用 */
        /* ★ 本页没有菜单可露（菜单在主页）→ 查不到就**回主菜单**
         *   （原主页的行为是「收起加载界面露出菜单」，拆屏后等价于跳回主页）*/
        try { router.replace({ uri: 'pages/index/index' }); } catch (e) {}
      }, 4000);
    } catch (e) {
      this.setLoading(false);
      this.loadingText = '正在查询…';
    }
  },

  /* ★ 加载开关统一出口：`if` 切换会让 <list> 重新渲染，
   *   所以**收起加载界面后必须重新把表冠焦点交给 list**，否则表冠又失效。*/
  setLoading: function (v) {
    this.loading = !!v;
    if (!v) { this.crown(true); }
  },

  /* ★ 收起加载界面：保证**至少显示 LOADING_MIN**（否则本地查询毫秒级，用户看不见）*/
  hideLoading: function () {
    var that = this;
    var mySeq = LOAD_SEQ;
    var held = LOADING_T0 ? (nowMs() - LOADING_T0) : LOADING_MIN;
    if (held < LOADING_MIN) {
      try {
        setTimeout(function () {
          if (!PAGE_ALIVE) { return; }                          /* 页面已销毁 → 不回调 */
          if (mySeq === LOAD_SEQ) { that.setLoading(false); }   /* 令牌守住 */
        }, LOADING_MIN - held);
      } catch (e) { this.setLoading(false); }
      return;
    }
    this.setLoading(false);
  },

  /* ★ 表冠接管：lite 的列表要靠 `list.rotation({focus:true})` 才能被表冠滚动
   *   （照 Weardict 原包：onShow 开、onHide 关；ref 指向 <list>）*/
  crown: function (on) {
    var that = this;
    var arm = function () {
      try {
        var el = that.$refs && that.$refs.list;
        if (el && el.rotation) { el.rotation({ focus: !!on }); }
      } catch (e) {}
    };
    try { setTimeout(arm, 50); } catch (e) { arm(); }
    /* ★★ 只 arm 一次不够（2026-10-03 修复「表冠滑不动」）：
     *   本页数据加载是**异步**的（onShow 里发起），数据落地必然让 <list> 重渲染，
     *   而重渲染会**丢掉 rotation 焦点** —— 50ms 那次刚设上就被冲掉。
     *   多补两次把焦点抢回来（rotation 幂等，重复设无害）。*/
    if (on) {
      try { setTimeout(arm, 400); } catch (e) {}
      try { setTimeout(arm, 1100); } catch (e) {}
    }
  },

  /* ★ 屏上诊断（2026-10-03）：用户反馈 hilog **没有任何日志** → 不靠日志，
   *   直接把状态写进**加载界面已有的那行文案**（复用 loadingText，零新增元素/样式）。
   *   读法：D/C = 英汉/反查索引是否就绪；B = 启动链在跑；P = 代际；I = dict.idx 实读字符数。*/
  dbg: function (tag) {
    /* ⚠️ V13 = 构建标记（每次改读取逻辑就 +1）——
     *   **以后报诊断请整行照抄**，第一段就是版本号，避免「装的是旧包」这种来回。
     *   字段：D索引 C反查索引 B链在跑 I索引长度 K=未探测 V版本 */
    this.loadingText = String(tag || '') + ' V13 D' + (DICT_SAMP ? 1 : 0) + ' C' + (CN_SAMP ? 1 : 0)
      + ' B' + (BOOT_CHAIN ? 1 : 0) + ' I' + IDX_LEN + ' P' + (PART_HUNG || '-');
  },

  /* 主菜单分发：for 循环里 onclick="handleMenu($idx)" */
/* 打开详情页（原文 / 译文 / 音标 / 来源 / 耗时，并可收藏为单词笔记）*/
  openDetail: function () {
    this.vibrate();
    var r = null;
    r = router;
    if (!r) { this.toast('路由不可用'); return; }
    try { r.replace({ uri: 'pages/detail/detail' }); } catch (e) { this.toast('打开失败'); }
  },

  /* ── 历史记录（最新在前，最多 20 条，落盘 internal://app/nx_history.txt）──
   * 格式一行一条「原文|译文」，写入前把内容里的 | 和换行清掉，保证一行一条。
   * 文件 ≤ 2KB，一次 readText/writeText 都在 4KB 上限内，无需分块。 */
  addHistory: function (src, dst) {
    var s = oneLine(src, 40);
    var d = oneLine(dst, 60);
    if (!s || !d) { return; }
    /* 最新一条与本次完全相同 → 不重复记 */
    if (HISTORY && HISTORY.length && HISTORY[0].s === s && HISTORY[0].d === d) { return; }
    var it = { s: s.substring(0, 40), d: d.substring(0, 60) };
    if (!HISTORY) { HISTORY = [it]; } else { HISTORY.unshift(it); }
    if (HISTORY.length > HISTORY_MAX) { HISTORY.length = HISTORY_MAX; }
    if (!this.ensureFile()) { return; }
    /* ★★ 盘上状态未知（历史从未成功读出）→ **绝不写回**！
     *   此刻 HISTORY 可能是空数组，直接「读-改-写」会把已有历史全覆盖成这一条 ✗
     *   （用户实测现象：搜索历史只显示 1 条、再来一次就被替换）。
     *   ⇒ 先加载一次，成功后再补记这条（重复会被上面的去重逻辑挡掉）。*/
    if (!HIST_READY) {
      var self = this;
      this.loadHistory(function () { self.addHistory(src, dst); });
      return;
    }
    var lines = [];
    for (var i = 0; i < HISTORY.length; i++) {
      lines.push(HISTORY[i].s + '|' + HISTORY[i].d);
    }
    var txt = lines.join('\n');
    try {
      this.fileApi.writeText({ uri: FILE_HISTORY, text: txt, success: function () {}, fail: function () {} });
    } catch (e) {}
  },

  /* ★ 读历史记录（onInit 串行链尾调用）。
   * ⚠️ 必须**分块读全**：nx_history.txt 最多 20 条 ≈ 6KB > 4KB 单次上限，
   *    只读一块会漏掉后面的条目 —— 而写回时是以「读到的内容」为基础，
   *    于是后面的条目被永久覆盖（丢数据）。*/
  loadHistory: function (done) {
    var that = this;
    if (!this.ensureFile()) { HISTORY = []; if (done) { done(); } return; }
    /* ★★ 先判存在性：nx_history.txt 在全新安装时不存在，直接读会卡住文件通道
     *   （依据见 hasFile 注释）。⚠️ 回调里 this 不是页面 → 用 that。*/
    this.hasFile('nx_history.txt', function (ok) {
    if (!ok) { HISTORY = []; HIST_READY = true; if (done) { done(); } return; }   /* 确认无此文件 = 已知 */
    try {
      readTextAll(that.fileApi, FILE_HISTORY, function (txt, ok) {
          var arr = [];
          if (txt) {
            var lines = txt.split('\n');
            for (var i = 0; i < lines.length && arr.length < HISTORY_MAX; i++) {
              var ln = trimStr(lines[i]);
              if (!ln) { continue; }
              var p = ln.indexOf('|');
              if (p <= 0) { continue; }
              arr.push({ s: ln.substring(0, p), d: ln.substring(p + 1) });
            }
          }
          HISTORY = arr;
          if (ok) { HIST_READY = true; }        /* ★ 只有真读到内容才认为状态已知 */
          if (done) { done(); }      /* ⚠️ done 必须**无条件**调用，否则启动链断在这一环 */
      });
    } catch (e) { HISTORY = []; if (done) { done(); } }
    });
  }
};
