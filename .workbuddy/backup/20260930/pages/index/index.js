/*
 * 手表翻译 · 主页面（独立工程）
 *   输入：自研键盘页 pages/kb（翻译模式 tr）→ 拼音/英文输入 + 候选选字
 *   翻译：联网（有道词典多义项 → MyMemory 整句兜底）/ 本地（rawfile 词库与短语表，离线可用）
 *   选字：候选过多时跳 pages/pick 滚动挑选
 * ⚠️ 铁律：零正则 / 裸名 onclick / 回调内用闭包 that
 */

/* 汇率主源：中国货币网（外汇交易中心 CFETS）**官方人民币中间价** ——
 * 静态 JSON、免任何请求头、国内直连、实测 3/3 成功 ~0.08s、约 11KB。
 * ⚠️ 弃用记录：新浪 hq.sinajs.cn 无 Referer 直接 403（手表端不送自定义头）；
 * 东财 push2 实测被限频/连接重置。两者都不可用 → 这才是「汇率用不了」的根因。
 * 结构：顶层 records[*] = {vrtEName:'USD/CNY', price:'6.7489'}；**100JPY/CNY 是 100 日元计价**

/* 有道词典（多义项）：默认响应 158KB（手表 512KB RAM 吃不消）→ 用 dicts 参数只取指定词典，
 * ec（英→中）≈1.6KB、ce（中→英）≈3.6KB，多义项完整保留（已实测） */
var YD = 'https://dict.youdao.com/jsonapi?q=';
var YD_EC = '&dicts=%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ec%22%5D%5D%7D';
var YD_CE = '&dicts=%7B%22count%22%3A99%2C%22dicts%22%3A%5B%5B%22ce%22%5D%5D%7D';

/* 「今天吃什么」候选菜名（点「换一道」轮换） */
var MYMEM = 'https://api.mymemory.translated.net/get?q=';

/* 翻译「联网 / 本地」选择的存档（不存的话，进出键盘页回来就被重置成联网）*/
var FILE_TRMODE = 'internal://app/nx_trmode.txt';

/* 本地词典（离线）：word|音标|释义;word|音标|释义;…
 * 这里是**内置兜底 100 词**（任何设备都能用）；真机会再叠加 rawfile/dict.json 的 2000 词。 */
var DICT_BUILTIN = 'accept|/әk\'sept/|vt. 接受  承认  同意  相信  赞成  承担  ;accord|/ә\'kɒ:d/|n. 一致  调和  协定;account|/ә\'kaunt/|n. 报告  解释  估价  理由  利润  算账  帐;act|/ækt/|n. 行动  行为  幕  法案;action|/\'ækʃәn/|n. 行动  活动  动作  作用  战斗  行为  诉;actually|/\'æktʃuәli/|adv. 事实上  竟然  如今  现在;add|/æd/|vt. 增加  添加  附带说明  计算...总和;against|/ә\'geinst/|prep. 反对  对着  倚靠;age|/eidʒ/|n. 年龄  老年  成年  寿命  时代  时期;aid|/eid/|n. 帮助  外援  助手;air|/єә/|n. 空气  旋律  态度;all|/ɒ:l/|a. 所有的  全部的  一切的;allow|/ә\'lau/|vt. 允许  同意给予  承认;although|/ɒ:l\'ðou/|conj. 虽然  尽管;announce|/ә\'nauns/|vt. 宣布  声称  显示  预告;appear|/ә\'piә/|vi. 出现  显得  来到;area|/\'єәriә/|n. 区域  面积  范围  空地;army|/\'ɑ:mi/|n. 军队  陆军;art|/ɑ:t/|n. 艺术  人文科学  技术  巧妙  诡计  美术;attack|/ә\'tæk/|n. 攻击  抨击;attempt|/ә\'tempt/|n. 尝试  企图;authority|/ɒ:\'θɒriti/|n. 权力  当权者  当局  权威  专家;available|/ә\'veilәbl/|a. 可利用的  可获得的  有效的;back|/bæk/|a. 后面的;base|/beis/|n. 底部  垒  基础  基地;beat|/bi:t/|n. 心跳(声)  打  敲打声  拍子;become|/bi\'kʌm/|vi. 变成  变得;better|/\'betә/|a. 较好的;bit|/bit/|n. 少量  马嚼子  辅币;bite|/bait/|n. 咬  一口;black|/blæk/|n. 黑色  黑颜料;blue|/blu:/|n. 蓝色;book|/buk/|n. 书  书籍  帐簿  名册  工作簿;break|/breik/|n. 休息  中断  破裂处  绝交  破晓  突变;bring|/briŋ/|vt. 带来  产生  促使  提出;brown|/braun/|n. 褐色;building|/\'bildiŋ/|n. 建筑物  建筑;business|/\'biznis/|n. 生意  事情  业务  商业  商行  职责;call|/kɒ:l/|n. 呼叫  访问  打电话  号召  召集  要求;campaign|/kæm\'pein/|n. 战役  运动  竞选运动;capital|/\'kæpitәl/|n. 首都  大写字母  资本;care|/kєә/|n. 小心  照料  忧虑;carry|/\'kæri/|n. 进位  射程  运载;cause|/kɒ:z/|n. 原因  目标;central|/\'sentrәl/|a. 中央的  重要的;centre|/\'sentә/|n. 中心  中心点  中锋;century|/\'sentʃuri/|n. 世纪  百年;chance|/tʃæns. tʃɑ:ns/|n. 机会  意外  可能性;charge|/tʃɑ:dʒ/|n. 指控  费用  冲锋  电荷  炸药  主管  被;chief|/tʃi:f/|n. 领袖  酋长  长官  主要部分;child|/tʃaild/|n. 孩子  产物  追随者;claim|/kleim/|n. 要求  要求权  断言  权利;class|/klɑ:s/|n. 班级  阶级  种类  课;clear|/kliә/|a. 清楚的  明确的  澄清的;club|/klʌb/|n. 俱乐部  木棍  球棒;come|/kʌm/|vi. 过来  来  到达  出现  开始;committee|/kә\'miti/|n. 委员会;company|/\'kʌmpәni/|n. 公司  友伴  交往  连队  朋友  一群;complete|/kәm\'pli:t/|a. 完全的  十足的  完成的;concern|/kәn\'sә:n/|n. 关心  忧虑;condition|/kәn\'diʃәn/|n. 情况  条件;conference|/\'kɒnfәrәns/|n. 会议;continue|/kәn\'tinju:/|vi. 继续  延续  延长;control|/kәn\'trәul/|n. 控制  管理  克制  控制器  操纵装置;cost|/kɒst/|n. 代价  价值  费用;council|/\'kaunsәl/|n. 会议  委员会;country|/\'kʌntri/|n. 国家  乡村  地区  故乡;cover|/\'kʌvә/|n. 盖子  封面  借口;create|/kri:\'eit/|vt. 创造  建造  引起  任命;cup|/kʌp/|n. 杯子  茶杯  优胜杯;current|/\'kʌrәnt/|n. 涌流  趋势  流;cut|/kʌt/|n. 切口  割伤  降低  切  割  砍  削  伤;day|/dei/|n. 天  日子  白天  工作日;decide|/di\'said/|v. 决定  判决;decision|/di\'siʒәn/|n. 决定  决心  决断;demand|/di\'mɑ:nd/|n. 要求  需求  需要;department|/di\'pɑ:tmәnt/|n. 部门  系  机关;describe|/di\'skraib/|vt. 描述  描绘  画;design|/di\'zain/|n. 设计  图样  方案  企图;develop|/di\'velәp/|vt. 发展  使发达  进步  洗印  显影;development|/di\'velәpmәnt/|n. 发展;die|/dai/|vi. 死亡  消逝  平息  熄灭  漠然  渴望;different|/\'difәrәnt/|a. 不同的;difficult|/\'difikәlt/|a. 困难的;direct|/di\'rekt/|a. 直接的  坦白的;director|/di\'rektә/|n. 主管  导演  董事;draw|/drɒ:/|vi. 拉  拖  拔剑;drug|/drʌg/|n. 药  麻药  麻醉药;economic|/.i:kә\'nɒmik/|a. 经济上的  实用的  节省的;economy|/i\'kɒnәmi/|n. 经济  理财  节约;effect|/i\'fekt/|n. 结果  影响  效果  印象;effort|/\'efәt/|n. 努力  成就;eighteen|/\'ei\'ti:n/|num. 十八  十八个;eighty|/\'eiti/|num. 八十  八十个;election|/i\'lekʃәn/|n. 选举  当选  选择权;end|/end/|n. 结束  终点  目标  末端  梢  死亡  残余;event|/i\'vent/|n. 事件  结果  事情的进程  竞赛项目;example|/ig\'zæmpl/|n. 例子  样本  实例;experience|/ik\'spiәriәns/|n. 经历  经验  体验;eye|/ai/|n. 眼睛  视力  看';

/* 本地短语表（离线，中→英）：中文,全拼,首字母;… */
/* 本地短语表（离线，中→英）：中文|英文|全拼|首字母;… */
/* 短语表已搬到 rawfile/phrase.txt（原 8.1KB → 省页面体积）；
 * 这里是 20 条常用兜底，rawfile 读成功后会用全量表替换（见 loadPhraseTable）。 */
var PHRASE_TABLE_MINI = '你好|Hello|nihao|nh;早上好|Good morning|zaoshanghao|zsh;晚上好|Good evening|wanshanghao|wsh;谢谢|Thank you|xiexie|xx;非常感谢|Thank you very much|feichangganxie|fcgx;不客气|You\'re welcome|bukeqi|bkq;对不起|Sorry|duibuqi|dbq;没关系|It\'s all right|meiguanxi|mgx;再见|Goodbye|zaijian|zj;请稍等|Please wait a moment|qingshaodeng|qsd;请问|Excuse me|qingwen|qw;好的|OK|haode|hd;我明白了|I see|womingbaile|wmbl;我听不懂|I don\'t understand|wotingbudong|wtbd;你会说中文吗|Do you speak Chinese?|nihuishuozhongwenma|nhszwm;请说慢一点|Please speak more slowly|qingshuomanyidian|qsmyd;很高兴认识你|Nice to meet you|hengaoxingrenshini|hgxrsn;麻烦你了|Thanks for your help|mafannile|mfnl;没问题|No problem|meiwenti|mwt;保重|Take care|baozhong|bz;';
var PHRASE_TABLE = PHRASE_TABLE_MINI;

var DICT_LIST = null;
var PHRASE_LIST = null;

function splitTable(str, sep) { return String(str || '').split(sep); }

/* 去掉 <英>/<法律> 这类标签（lite 无正则，手工扫） */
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
    s = stripTag(s);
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

function dictList() {
  if (DICT_LIST) { return DICT_LIST; }
  DICT_LIST = [];
  var seg = splitTable(DICT_BUILTIN, ';');
  for (var i = 0; i < seg.length; i++) {
    var it = seg[i].split('|');
    if (it.length >= 3 && it[0]) { DICT_LIST.push([it[0].toLowerCase(), it[1], it[2]]); }
  }
  return DICT_LIST;
}

/* 从 rawfile 读完整短语表（异步；成功则整表替换，失败保持 20 条兜底） */
function loadPhraseTable(inst) {
  try {
    if (!inst.ensureFile()) { return; }
    inst.fileApi.readText({
      uri: 'internal://rawfile/phrase.txt',
      success: function (res) {
        var t = '';
        if (res) {
          if (typeof res.text === 'string') { t = res.text; }
          else if (typeof res === 'string') { t = res; }
        }
        if (t && t.length > 200) {
          PHRASE_TABLE = t;
          PHRASE_LIST = null;     /* 强制下次重建列表 */
        }
      },
      fail: function () {}
    });
  } catch (e) {}
}

function phraseList() {
  if (PHRASE_LIST) { return PHRASE_LIST; }
  PHRASE_LIST = [];
  var seg = splitTable(PHRASE_TABLE, ';');
  for (var i = 0; i < seg.length; i++) {
    var it = seg[i].split('|');
    if (it.length >= 4 && it[0]) { PHRASE_LIST.push([it[0], it[1], it[2], it[3]]); }
  }
  return PHRASE_LIST;
}

/* 去首尾空白（lite 无正则） */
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

/* 世界时间：uapis 要的是时区名 */


export default {
  data: {
    trSrc: '', trDst: '', trInfo: '点「输入文字」开始翻译',
    trMode: 'net', trModeLabel: '联网', trLast: '',
    trFrom: '', trText: '',
    dictLoaded: false,
    toastText: '', toastShow: false, toastTop: '402px',
    screenW: '466px', screenH: '466px'
  },

  onInit: function () {
    /* 加载本地词典（rawfile 不占页面体积预算）：短语表 + 大词库 */
    loadPhraseTable(this);
    this.fetchApi = null;
    this.fileApi = null;
    this.vibratorApi = null;
    this.toastTimer = null;
    this.trFrom = '';
    this.trText = '';
    this.dictLoaded = false;
    this.applyMetrics();
    this.loadDictRaw();
    this.restoreTrMode();
  },

  /* 恢复上次选择的「联网 / 本地」（切过就应该记住，不能一出键盘页就被重置）*/
  restoreTrMode: function () {
    var that = this;
    if (!this.ensureFile()) { return; }
    try {
      this.fileApi.readText({
        uri: FILE_TRMODE,
        success: function (res) {
          var t = '';
          if (res) {
            if (typeof res.text === 'string') { t = res.text; }
            else if (typeof res === 'string') { t = res; }
          }
          t = trimStr(t);
          if (t !== 'local' && t !== 'net') { return; }
          if (t === that.trMode) { return; }
          that.trMode = t;
          that.trModeLabel = (t === 'net') ? '联网' : '本地';
          /* 已经翻过一次的话（onShow 先跑了）按新模式重来一遍 */
          if (that.trText) { that.translate(that.trText); }
        },
        fail: function () {}
      });
    } catch (e) {}
  },

  /* 进页：给表冠焦点 + 读翻译输入 + **首次进屏主动加载首屏**
   * ⚠️ 首次经 router 进页时 swiper 的 onchange 不触发 → 不主动加载就会一直停在初始值 */
  onShow: function () {
    /* 从键盘页回来 → 读取刚输入的文字并翻译 */
    this.readTrInput();
  },


  ensureFile: function () {
    if (this.fileApi) { return true; }
    try { this.fileApi = require('@system.file'); } catch (e) { this.fileApi = null; }
    return !!this.fileApi;
  },

  vibrate: function () {
    if (!this.vibratorApi) {
      try { this.vibratorApi = require('@system.vibrator'); } catch (e) { this.vibratorApi = null; }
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
    try { dev = require('@system.device'); } catch (e) { dev = null; }
    if (!dev || !dev.getInfo) { return; }
    try {
      dev.getInfo({
        success: function (d) { that.buildMetrics(d); },
        fail: function () {}
      });
    } catch (e) {}
  },

  buildMetrics: function (d) {
    var w = (d && d.windowWidth) ? d.windowWidth : 466;
    var h = (d && d.windowHeight) ? d.windowHeight : 466;
    var sw = h - 56;
    if (sw < 300) { sw = 300; }
    this.screenW = w + 'px';
    this.screenH = h + 'px';
    this.swiperW = w + 'px';
    this.swiperH = sw + 'px';
    this.swiperTop = '24px';
    this.pagebarLeft = Math.round((w - 200) / 2) + 'px';
    this.toastTop = (h - 64) + 'px';
    this.toastW = w + 'px';
  },

  /* ── 串行 GET（lite 真机并发 fetch 会卡死，必须一次一个）── */
  ensureApi: function () {
    if (this.fetchApi) { return true; }
    try { this.fetchApi = require('@system.fetch'); } catch (e) { this.fetchApi = null; }
    return !!this.fetchApi;
  },

  getJson: function (url, cb) {
    if (!this.ensureApi()) { cb(false, '联网模块不可用'); return; }
    var that = this;
    this.fetchApi.fetch({
      url: url,
      method: 'GET',
      header: { Accept: 'application/json' },
      success: function (res) {
        var raw = res ? res.data : null;
        var obj = null;
        if (raw && typeof raw === 'object') { obj = raw; }
        else { try { obj = JSON.parse(String(raw)); } catch (e) { obj = null; } }
        if (obj) { cb(true, obj); } else { cb(false, 'HTTP ' + (res ? res.code : 0)); }
      },
      fail: function (res, code) { cb(false, '网络失败 ' + code); }
    });
  },





  /* ── 1 天气（先用 IP 定位城市，再查天气）── */




  /* ── 2 翻译（MyMemory，GET；中文→英、其它→中，自动判断）── */
  openTrInput: function () {
    this.vibrate();
    var that = this;
    /* ① 先写 $app 全局（同步、模拟器与真机都可靠） */
    try { if (typeof $app !== 'undefined' && $app) { $app.nxKbMode = 'tr'; } } catch (e) {}
    /* 清掉上次的键盘存档，避免旧现场覆盖本次 */
    if (this.ensureFile()) {
      try { this.fileApi.writeText({ uri: 'internal://app/nx_kbstate.txt', text: '', success: function () {}, fail: function () {} }); } catch (e) {}
    }
    /* ② 再尽力写文件（真机 lite 通道）—— fire-and-forget，不等回调 */
    if (this.ensureFile()) {
      try {
        this.fileApi.writeText({
          uri: 'internal://app/nx_kbmode.txt',
          text: 'tr',
          success: function () {},
          fail: function () {}
        });
      } catch (e) {}
    }
    /* ③ 立即进入键盘页（旧版等 writeText 回调 → 模拟器上卡住） */
    this.gotoKb();
  },

  gotoKb: function () {
    var r = null;
    try { r = require('@system.router'); } catch (e) { r = null; }
    if (!r) { this.toast('路由不可用'); return; }
    var opt = { uri: 'pages/kb/index' };
    var ok = false;
    /* ⚠️ 本机 @system.router 只有 replace（无 replaceUrl）→ replace 优先 */
    try { if (typeof r.replace === 'function') { r.replace(opt); ok = true; } } catch (e) { ok = false; }
    if (!ok) {
      try { if (typeof r.replaceUrl === 'function') { r.replaceUrl(opt); ok = true; } } catch (e) { ok = false; }
    }
    if (!ok) { this.toast('打开键盘失败'); }
  },

  /* 键盘页返回后：取用户输入并翻译。
   * ① 优先读 $app 全局（键盘页 kbDone 写入；同步、模拟器与真机都可靠）；
   * ② 回退读 internal://app/nx_tr.txt（真机 lite 文件通道）。 */
  readTrInput: function () {
    var that = this;
    var t = '';
    try {
      if (typeof $app !== 'undefined' && $app && $app.nxTrText) {
        t = trimTail(String($app.nxTrText));
        $app.nxTrText = '';
      }
    } catch (e) {}
    if (t) { this.applyTrText(t); return; }
    if (!this.ensureFile()) { return; }
    /* 读 nx_tr.txt；与「上次已消费」(nx_tr_last.txt) 相同就跳过
     * —— 根治「每次进工具页都自动跳翻译屏」（清空文件在部分环境不可靠） */
    var applyIfNew = function (r2) {
      var s = '';
      if (r2) {
        if (typeof r2.text === 'string') { s = r2.text; }
        else if (typeof r2 === 'string') { s = r2; }
      }
      s = s ? trimTail(s) : '';
      if (!s || s === that.trText || s === that.trLast) { return; }
      that.trLast = s;
      try {
        that.fileApi.writeText({ uri: 'internal://app/nx_tr_last.txt', text: s, success: function () {}, fail: function () {} });
      } catch (e) {}
      that.applyTrText(s);
    };
    var readTr = function () {
      try {
        that.fileApi.readText({ uri: 'internal://app/nx_tr.txt', success: applyIfNew, fail: function () {} });
      } catch (e) {}
    };
    try {
      this.fileApi.readText({
        uri: 'internal://app/nx_tr_last.txt',
        success: function (r1) {
          var last = '';
          if (r1) {
            if (typeof r1.text === 'string') { last = r1.text; }
            else if (typeof r1 === 'string') { last = r1; }
          }
          that.trLast = last ? trimTail(last) : '';
          readTr();
        },
        fail: function () { that.trLast = ''; readTr(); }
      });
    } catch (e) { readTr(); }
  },

  /* 展示待翻译文本：切到翻译屏并翻译（从键盘页回来是「重建本页」→ 必须主动切屏） */
  applyTrText: function (t) {
    this.trText = t;
    this.trSrc = t;
    this.translate(t);
  },

  /* 联网 / 本地 切换（选择会落盘，进出键盘页不丢）*/
  toggleTrMode: function () {
    this.vibrate();
    this.trMode = this.trMode === 'net' ? 'local' : 'net';
    this.trModeLabel = this.trMode === 'net' ? '联网' : '本地';
    if (this.ensureFile()) {
      try {
        this.fileApi.writeText({
          uri: FILE_TRMODE,
          text: this.trMode,
          success: function () {},
          fail: function () {}
        });
      } catch (e) {}
    }
    if (this.trText) { this.translate(this.trText); }
  },

  /* 真机加载 2000 词大词库（rawfile）；读不到就继续用内置 100 词兜底 */
  loadDictRaw: function () {
    var that = this;
    if (!this.ensureFile()) { return; }
    try {
      this.fileApi.readText({
        uri: 'internal://rawfile/dict.json',
        success: function (res) {
          var txt = '';
          if (res) {
            if (typeof res.text === 'string') { txt = res.text; }
            else if (typeof res === 'string') { txt = res; }
          }
          if (!txt) { return; }
          try {
            var arr = JSON.parse(txt);
            if (!arr || !arr.length) { return; }
            var base = dictList();
            for (var i = 0; i < arr.length; i++) {
              var e = arr[i];
              if (e && e[0]) { base.push([String(e[0]).toLowerCase(), String(e[1] || ''), String(e[2] || '')]); }
            }
            that.dictLoaded = true;
          } catch (e2) {}
        },
        fail: function () {}
      });
    } catch (e) {}
  },

  translate: function (text) {
    var that = this;
    if (!text) { return; }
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
    /* 词典模式（多义项）：英→中取 ec、中→英取 ce；查不到词条再走整句翻译兜底 */
    this.getJson(YD + encodeURL(text) + (hasCjk ? YD_CE : YD_EC), function (ok, d) {
      var out = hasCjk ? parseYoudaoCe(d) : parseYoudaoEc(d);
      if (ok && out) {
        that.trDst = out;
        that.trInfo = (hasCjk ? '中文 → English' : 'English → 中文') + ' · 有道词典';
        return;
      }
      that.getJson(MYMEM + encodeURL(text) + '&langpair=' + from + '%7C' + to, function (ok2, d2) {
        var t2 = '';
        if (ok2 && d2 && d2.responseData) { t2 = String(d2.responseData.translatedText || ''); }
        if (!t2) {
          that.trDst = '';
          that.trInfo = '翻译失败，点「重译」重试';
          return;
        }
        that.trDst = t2;
        that.trInfo = (hasCjk ? '中文 → English' : 'English → 中文') + ' · 整句翻译';
      });
    });
  },

  /* 本地（离线）翻译：中→英查短语表，英→中查词库 */
  localTranslate: function (text) {
    var t = trimStr(text);
    if (!t) { return; }
    var hasCjk = false;
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i);
      if (c >= 0x4e00 && c <= 0x9fff) { hasCjk = true; break; }
    }
    if (hasCjk) {
      var ph = phraseFind(t);
      if (ph) {
        this.trDst = ph[1];
        this.trInfo = '本地短语 · 中文→English';
      } else {
        this.trDst = '';
        this.trInfo = '本地短语库没有这句，切「联网」试试';
      }
    } else {
      var e = dictFind(t);
      if (e) {
        /* 释义本是多义项（双空格分隔）→ 编号铺开显示，别只给一个 */
        this.trDst = joinSenses(e[2]);
        this.trInfo = '本地词库 · ' + e[1];
      } else {
        this.trDst = '';
        /* 本地词库只收常用词：整句/生僻词本来就查不到，直接引导去联网，别让用户以为是坏了 */
        this.trInfo = '本地词库只有常用词（整句查不了）→ 切「联网」';
      }
    }
  },

  retranslate: function () {
    this.vibrate();
    if (!this.trText) { this.toast('先点「输入文字」'); return; }
    this.translate(this.trText);
  },

  /* ── 3 世界时间 ── */




  /* ── 4 假期倒计时 ── */






  /* ── 5 微博热搜 ── */






  /* ── 6 汇率（主源中国货币网官方中间价；er-api 兜底）── */


  /* 截断：优先在标点处断句，避免把长句拦腰截断 */




  /* ── 7 电影票房 ── */


  /* ── 8 Epic 喜加一 ── */


  /* ── 9 技术日历（程序员历史上的今天）── */


  /* ── 10 今天吃什么 ── */




  /* ── 切屏 ── */




  /* ⚠️ 屏幕兜底点击 **必须哑火**（2026-09-26 实测踩坑）：
   * 按钮的 click 会冒泡到 swiper 的 onclick → 兜底再执行一次同样的动作
   * （实测点一次「换一批」序号跳了 10 名）。index 页当年也踩过同类坑，
   * 结论一致：多按钮页面不要做「点屏幕兜底」，只保留显式按钮。 */




  /* 本工程只有一页；「清空」把原文/译文复位，方便翻下一句 */
  back: function () {
    this.vibrate();
    this.trSrc = '';
    this.trDst = '';
    this.trText = '';
    this.trInfo = '已清空，点「输入文字」继续';
  }
};


/* 去掉字符串尾部空白（lite 无正则 → 手写） */
function trimTail(s) {
  var n = s.length;
  while (n > 0) {
    var c = s.charCodeAt(n - 1);
    if (c === 32 || c === 9 || c === 10 || c === 13) { n = n - 1; } else { break; }
  }
  return s.substring(0, n);
}/* 百分号编码（lite 无 encodeURIComponent → 手写）。
 * ⚠️ 必须做 **UTF-8 多字节**：原版只输出 1 字节/字符，中文会编成 %EA%21 这种垃圾
 * （实测导致 uapis 天气报 INVALID_PARAMETER、翻译中文必挂）——2026-09-26 踩坑修复。 */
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

/* 本地词库精确/前缀查找 */
function dictFind(word) {
  var w = trimStr(word).toLowerCase();
  if (!w) { return null; }
  var list = dictList();
  var i;
  for (i = 0; i < list.length; i++) { if (list[i][0] === w) { return list[i]; } }
  for (i = 0; i < list.length; i++) { if (list[i][0].indexOf(w) === 0) { return list[i]; } }
  return null;
}

/* 本地短语查找（中文精确 → 全拼/首字母精确） */
function phraseFind(zh) {
  var t = trimStr(zh);
  var list = phraseList();
  var i;
  for (i = 0; i < list.length; i++) { if (list[i][0] === t) { return list[i]; } }
  var low = t.toLowerCase();
  for (i = 0; i < list.length; i++) {
    if (list[i][2] === low || list[i][3] === low) { return list[i]; }
  }
  for (i = 0; i < list.length; i++) { if (list[i][2].indexOf(low) === 0) { return list[i]; } }
  return null;
}
