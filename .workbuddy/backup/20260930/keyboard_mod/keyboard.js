import Vibrator from '@system.vibrator';
import File from '@system.file';
import Router from '@system.router';
import Device from '@system.device';
import lookupDict from '../../common/keyboard/lookupDictV5';
const key_en=[
["q","w","e","r","t","y","u","i","o","p"],
["a","s","d","f","g","h","j","k","l"],
["z","x","c","v","b","n","m",","]
];
const key_symbol=[
["`","~","@","#","%","&","*","-","^","+","=","$","×"],
["(",")","[","]","<",">","\\","|","/","_","±","≈"],
[";",":","\"","‘","“","?","!",",",".","∞","π"]
];
const key_cnShift=[
["1","2","3","4","5","6","7","8","9","0"],
["《","》","~","…","—","（","）","‘","’"],
["“","”","；","：","！","？","、","。"]
];
const key_enShift=[
["1","2","3","4","5","6","7","8","9","0"],
["@","#","$","&","(",")","/","_","-"],
["'","\"",";",":","!","?","\\","."]
];
const key_syShift=[
["1","2","3","4","5","6","7","8","9","0","≠","￥","÷"],
["{","}","【","】","《","》","、","·","…","—","≤","≥"],
["；","：","'","’","”","？","！","，","。","∑","√"]
];
let timer_cursor;
let timer_operate;
let timer_ani;
let timer_alert;
let timer_focus;
let moveKey=true;
let oriX=0;
let oriY=0;
let disArr=[];
let timeArr=[];

let updateCount=0;
let prefMap={};
let prefsDirty=false;

const numOfLists=330/30;
let textWidth=0;
let nextTextWidth=0;
let nextLineWArr=[];
let lineHeight=-38;
let totalLen=0;

const easeOutBack = t => {
const c = 1.70158;
return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

var pageOptions = {
data: {

targetPage:'',
backPage:'',
targetKey:'',
prompt:'请输入文字',
maxLen:0,
forbidden:'',
allowNewline:true,
keyType:0,
panX:0,
panY:0,

font:'HarmonyOSHans-Medium',
keyPos:0,
aniType:0,
aniPos:0,
aniDotPos:0,
aniOpacity:0,

prevLines:'',
text:'',
nextText:'\n',
nextLines:'',
lineWArr:[],
linePos:0,
constN:'\n',
showCursor:false,

pinyin:'',
pyList:[],
pyFullList:[],
shearList:[],
alertIf:false,
alertShow:false,
showPy:true,
focusValue:50,

msg:{
content:'',
timer:null
}
},
onInit() {
Device.getInfo({
success:(data)=>{
if (data.apiVersion>=12){
this.font='HarmonyOS_Sans_SCGB2312-Bold'
}else if (data.apiVersion>=10&&data.screenShape=='rect'){
this.font='HarmonyOSSans-Bold'
};
}
});
timer_cursor=setInterval(()=>this.showCursor=!this.showCursor,500);
File.readText({
uri:'internal://app/shear.json',
success:(data)=>{
if (data.text) {
this.shearList=JSON.parse(data.text)
}
}
});
this.loadPrefs();
},
onShow(){
if (this.$refs.text.rotation) {
this.$refs.text.rotation()
};
},
onHide(){
if (this.$refs.text.rotation) {
this.$refs.text.rotation({focus:false})
};
},
onDestroy(){
clearInterval(timer_cursor);
clearInterval(timer_operate);
clearInterval(timer_ani);
clearTimeout(timer_alert);
clearTimeout(timer_focus);
if(prefsDirty)this.savePrefs();
if (this.shearList.length) {
File.writeText({
uri:'internal://app/shear.json',
text:JSON.stringify(this.shearList)
})
}
},
cancel(e={type:'click'}){
if (e.direction=='right'||e.type=='click'){
if (this.msg.timer) {
let obj=new Object();
obj[this.targetKey]='';

/* LiteTranslate 集成点②：放弃编辑时清掉文件兜底，避免下次读到旧值 */
File.writeText({uri:'internal://app/nx_tr.txt',text:'',success:()=>{},fail:()=>{}});
Router.replace({
uri:this.backPage?this.backPage:this.targetPage,
params:obj
});
return;
};
this.sendMsg(`再${e.direction=='right'?'划':'点'}一次放弃编辑`);
}
},
done(){
if (!this.prevLines&&!this.text&&this.nextText==this.constN&&!this.nextLines) {
this.sendMsg('请先输入文本');
return;
};
let text='';
if (this.forbidden) {
text=(this.prevLines.split('\r').join('') + this.text + this.nextText + this.nextLines).slice(0,-1);
for (let i = 0; i < this.forbidden.length; i++) {
if (text.indexOf(this.forbidden[i])!==-1) {
this.sendMsg('含有非法字符!')
return
}
}
};
let obj=new Object();
obj[this.targetKey]=text||(this.prevLines.split('\r').join('') + this.text + this.nextText + this.nextLines).slice(0,-1);

/* LiteTranslate 集成点①：结果除走路由 params 外，同时落盘 internal://app/nx_tr.txt
（lite 真机上 params 在部分环境不生效，主页据此回退读文件；fire-and-forget 不等回调）*/
File.writeText({uri:'internal://app/nx_tr.txt',text:obj[this.targetKey],success:()=>{},fail:()=>{}});
Router.replace({
uri:this.targetPage,
params:obj
});
},
click(e){
if(!e)return;
const line=Math.floor((e.globalY-230)/60);
if (line<0||line>2||e.globalX-this.keyPos-29*line<0)return;
const row=Math.floor((e.globalX-this.keyPos-29*line)/57);
if (row<0||row>(this.keyType==3?12:9)-line)return;
switch (this.keyType){
case 3:
this.input(cell(key_symbol,line,row));
break
case 2:
this.input(String(cell(key_en,line,row)).toUpperCase());
break
case 1:
this.input(cell(key_en,line,row))
break
case 0:
if (line==2&&row==7) {
if (this.pinyin) {
this.clearCandidates()
};
this.input('，');
return
};
this.pinyin+=cell(key_en,line,row);
this.updateCandidates()
break

}
},
press(e){
if(!e)return;
const line=Math.floor((e.globalY-230)/60);
if (line<0||line>2||e.globalX-this.keyPos-29*line<0)return;
const row=Math.floor((e.globalX-this.keyPos-29*line)/57);
if (row<0||row>(this.keyType==3?12:9)-line)return;
switch (this.keyType){
case 3:
this.input(cell(key_syShift,line,row));
break
case 0:
if (this.pinyin) {
this.clearCandidates()

};
this.input(cell(key_cnShift,line,row));
break
default:
this.input(cell(key_enShift,line,row));
};
Vibrator.vibrate({mode:'short'});
},

clickCn(id){
const obj=this.pyFullList.length?this.pyFullList[Math.floor(id/4)][id%4]:this.pyList[id];
if (!obj)return;
this.closeAlert();

const fullPinyin=this.pinyin;
const existing=prefMap[fullPinyin]||[];
for(let i=0;i<existing.length;i++){
if(existing[i].word===obj.word){existing.splice(i,1);break}
};
existing.unshift(obj);
if(existing.length>3)existing.length=3;

delete prefMap[fullPinyin];
if(Object.keys(prefMap).length>=100){
delete prefMap[Object.keys(prefMap)[0]];
};
prefMap[fullPinyin]=existing;
prefsDirty=true;

this.input(obj.word);

if(obj.len>0){
this.pinyin=this.pinyin.substring(obj.len);
}else{
this.pinyin='';
};
this.updateCandidates();
},
clickSpace(){
if(this.pinyin){
this.clearCandidates()
}else{
this.input(' ');
}
},
clickShear(w){
this.closeAlert();
this.input(w);
},
pressText(){
if (!this.text) {
this.sendMsg('请先输入文本');
return
};
this.shearList.unshift(this.text);
if (this.shearList.length>15)this.shearList.length=15;
Vibrator.vibrate({
mode: 'short',
});
this.sendMsg('已复制')
},
pressDelete(){
clearInterval(timer_operate);
Vibrator.vibrate({
mode: 'short',
});
this.delete();
timer_operate=setInterval(this.delete,80)
},
stopOperate(){
clearInterval(timer_operate);
},
pressFn(e){
clearInterval(timer_operate);
let idx=Math.floor((e.globalX-31)/75);
switch (idx){
case 0:
this.cursorLeft();
timer_operate=setInterval(this.cursorLeft,80);
Vibrator.vibrate({
mode: 'short',
});
break
case 3:
this.cursorRight();
timer_operate=setInterval(this.cursorRight,80);
Vibrator.vibrate({
mode: 'short',
});
break
}
},
clickFn(e){
clearInterval(timer_operate);
let idx=Math.floor((e.globalX-31)/75);
switch (idx){
case 0:
this.cursorLeft();
break
case 1:
this.incKeyboard();
break
case 2:
this.showPy=false;
this.alertIf=true;
this.alertShow=true;
break
case 3:
this.cursorRight();
break
}
},

pushAllPrev(){
this.prevLines+=this.text;
this.lineWArr.push(textWidth);
if (this.text[this.text.length-1]!=this.constN) {
this.prevLines+='\r';
};
this.text='';
textWidth=0;
},

pullAllPrev(){
const fromIdx=this.prevLines.length-2;
const pos=fromIdx<0?-1:Math.max(
this.prevLines.lastIndexOf('\n',fromIdx),
this.prevLines.lastIndexOf('\r',fromIdx)
);
this.text=this.prevLines.slice(pos+1,-1);
if (this.prevLines[this.prevLines.length-1]==this.constN) this.nextText='\n';
this.prevLines=this.prevLines.slice(0,pos+1);
textWidth=this.lineWArr[this.lineWArr.length-1];
this.lineWArr.pop();
},

pushNext(){
const ch=this.nextText[this.nextText.length-1];
this.nextText=this.nextText.slice(0,-1);
this.nextLines=ch+this.nextLines;
const cw=getFontWidth(ch);
nextTextWidth-=cw;
if (nextLineWArr.length) nextLineWArr[nextLineWArr.length-1]+=cw;
else nextLineWArr.push(cw);
if (ch==this.constN&&this.nextText) {

nextLineWArr.push(0)
};
},

pushAllNext(){
this.nextLines=this.text+this.nextText+this.nextLines;
if (this.nextText[this.nextText.length-1]==this.constN) {
nextLineWArr.push(textWidth+nextTextWidth);
}else {
nextLineWArr[nextLineWArr.length-1]+=textWidth+nextTextWidth
};
this.text='';
this.nextText='';
textWidth=0;
nextTextWidth=0;
},

pullAllNext(){
if (this.nextText[this.nextText.length-1]==this.constN)return;
let idx=0;
const s=this.nextLines;
while (idx<s.length){
const ch=s[idx++];
this.nextText+=ch;
const cw=getFontWidth(ch);
if(ch==this.constN){
nextLineWArr.pop();
this.nextLines=s.substring(idx);
return;
};
nextTextWidth+=cw;
nextLineWArr[nextLineWArr.length-1]-=cw;
if(textWidth+nextTextWidth>numOfLists){
this.nextLines=s.substring(idx);
this.pushNext();
return;
};
};
this.nextLines='';
},
input(w){
let hasBreak=false;
const handleWord=(w)=>{
if (this.maxLen) {
const len=getByteLen(w.charCodeAt(0));
if (totalLen + len > this.maxLen) {
this.sendMsg('输入已达上限');
return
};
totalLen+=len;
};
const cw=getFontWidth(w);

while (cw+textWidth+nextTextWidth>numOfLists){

if (this.nextText&&this.nextText!=this.constN) {
this.pushNext();
}else {
this.pushAllPrev();
this.pullAllNext();
hasBreak=true;
}
};
textWidth+=cw;
this.text+=w;
};
if (w.length==1) {
handleWord(w);
}else {
w.split('').forEach((e)=>handleWord(e));
};
if (hasBreak) this.scrollTo();
},

enter(){
if (this.maxLen) {
if (totalLen+1>this.maxLen) {
this.sendMsg('输入已达上限');
return
};
totalLen++;
};
if (this.pinyin) {
this.clearCandidates()
return;
};

this.text+='\n';
this.pushAllPrev();

this.pullAllNext();
this.scrollTo();
},
delete(){

if (this.pinyin) {
this.pinyin=this.pinyin.slice(0,-1);
this.updateCandidates()
return;
};

if (this.text) {

const w=this.text[this.text.length-1];
const cw=getFontWidth(w);
this.text=this.text.slice(0,-1);
textWidth-=cw;
if (this.maxLen) totalLen -= getByteLen(w.charCodeAt(0));

this.pullAllNext();

if (!this.text&&this.prevLines&&this.prevLines[this.prevLines.length-1]!=this.constN) {

let end=false;
if (this.nextText==this.constN) {
this.nextText='';
end=true;
};
this.cursorLeft(false);
if (end)this.nextText=this.nextText+this.constN;
}
}else {

if (!this.prevLines)return;

this.cursorLeft(false);
if (this.nextText==this.constN&&this.maxLen) totalLen--;
this.nextText='';
this.pullAllNext()
};
this.scrollTo();
},
cursorLeft(ani=true){

if (this.text) {
const ch=this.text[this.text.length-1];
this.text=this.text.slice(0,-1);
this.nextText=ch+this.nextText;
const wd=getFontWidth(ch);
textWidth-=wd;
nextTextWidth+=wd;

if (!this.text&&this.prevLines&&this.prevLines[this.prevLines.length-1]!=this.constN) {
this.pushAllNext();
this.pullAllPrev();
if (ani)this.scrollTo();
};
}else {

if (!this.prevLines)return;
this.pushAllNext();
this.pullAllPrev();
if (ani)this.scrollTo();
}
},
cursorRight(){

if (this.nextText=='\n') {
if (!this.nextLines) return;
this.text+='\n';
this.nextText='';
this.pushAllPrev();
this.pullAllNext();
this.scrollTo();
}else {
if (this.nextText) {
const ch=this.nextText[0];
this.text+=ch;
this.nextText=this.nextText.slice(1);
const cw=getFontWidth(ch);
textWidth+=cw;
nextTextWidth-=cw;
return;
};

this.pushAllPrev();
this.pullAllNext();

this.cursorRight();
this.scrollTo();
}
},

expandPy(e){
if (e.globalX>55)return;
clearTimeout(timer_alert);
if (this.pyFullList.length==0){
timer_alert=setTimeout(()=>{
this.searchWithFallback(updateCount,this.pinyin.toLowerCase(),[],{},100);
},300)
};
this.showPy=true;
this.alertShow=true;
this.alertIf=true;
},
closeAlert(e={type:'click'}){
if(e.type=='click'||(e.direction=='right'&&e.distance>=200)){
clearTimeout(timer_alert);
this.alertShow=false;
}
},

listenCrown(e){
clearTimeout(timer_focus);
clearInterval(timer_ani);
let value=e.value;
if (this.linePos>0) {
let gap=this.linePos;
this.linePos=Math.min(100,this.linePos+(this.focusValue-value)*30*(1-gap/100));
timer_focus=setTimeout(()=>{moveKey=false;this.back(0)},50)
}else if(this.linePos<lineHeight){
let gap=lineHeight-this.linePos;
this.linePos=Math.max(lineHeight-100,this.linePos+(this.focusValue-value)*30*(1-gap/100));
timer_focus=setTimeout(()=>{moveKey=false;this.back(lineHeight)},50)
}else {
this.linePos+=(this.focusValue-value)*30;
};
this.focusValue=value;
if (this.focusValue==0||this.focusValue==100) {
this.focusValue=50
}
},

/* LiteTranslate 集成点⑪：手势简化（配合「整体缩小」）——
 *   横向滑 >=40px：向左切下一个布局 / 向右切上一个布局；
 *   纵向滑 >=40px：滚动文本（即时，不做回弹动画）。不再有平移与惯性。*/
touchStart(target,e){
if(!e)return;
moveKey=target;
oriX=e.globalX;
oriY=e.globalY;
this.panX=0;
this.panY=0;
},
touchMove(e){
if(!e)return;
this.panX=e.globalX-oriX;
this.panY=e.globalY-oriY;
},
/* LiteTranslate 集成点⑩：滑动方向直接决定切布局 —— 上游阈值是「滑过边界 60px 才切」，
 * 在本环境平移本身看不出来（见集成点⑤的说明），阈值也够不到，手感就是「划不动」。
 * 现在改成：往左滑 ≥60px → 下一个布局；往右滑 ≥60px → 上一个布局。*/
touchEnd(){
const dx=this.panX||0;
const dy=this.panY||0;
const ax=dx<0?-dx:dx;
const ay=dy<0?-dy:dy;
if (ax>=KB_SWIPE&&ax>=ay) {
if (dx<0) { this.incKeyboard(); } else { this.decKeyboard(); }
}else if (ay>=KB_SWIPE&&moveKey) {
if (dy<0) { this.scrollText(1); } else { this.scrollText(-1); }
};
this.panX=0;
this.panY=0;
disArr.length=0;
timeArr.length=0;
},
/* 文本纵向滚动（即时）：把当前行推入上一行 / 从下一行拉回来 */
scrollText(dir){
if (this.pinyin) { this.clearCandidates(); };
if (dir>0) {
if (!this.nextText&&!this.nextLines)return;
this.text+=this.constN;
this.pushAllPrev();
this.pullAllNext();
}else {
if (!this.prevLines)return;
this.cursorLeft(false);
}
this.scrollTo();
},

inertia(){

let totalDist = 0;
let totalShift = 0;
const n = Math.min(disArr.length, timeArr.length - 1);
if (n > 0) {
for (let i = 0; i < n; i++) {
totalDist += Math.abs(disArr[i])
totalShift += disArr[i]
};
const totalTime = timeArr[0] - timeArr[n];
if (totalTime<=0||totalDist==0)return;
let v=Math.sign(totalShift)*Math.min(totalDist / totalTime,12);

clearInterval(timer_ani);
let vel = v * 22;
const that=this;
let oneFrame;
if (moveKey) {
let maxLimit=this.keyType==3?-333:-162;
oneFrame=()=>{
if (that.keyPos>=0) {
let gap=that.keyPos;
vel*=0.5-0.5*(gap/40);
that.keyPos+=vel;
if (that.keyPos>=40) {
that.back(0);
return;
};
}else if(that.keyPos<=maxLimit){
let gap=maxLimit-that.keyPos;
vel*=0.5-0.5*(gap/40);
that.keyPos+=vel;
if (that.keyPos<=maxLimit-40) {
that.back(maxLimit);
return;
};
}else {
that.keyPos+=vel;
vel *= 0.5;
};
if (Math.abs(vel) < 0.3) {
if (that.keyPos > 0) {
that.back(0);
} else if (that.keyPos <=maxLimit) {
that.back(maxLimit);
}else clearInterval(timer_ani);
};
};
}else{
oneFrame=()=>{
if (that.linePos>=0) {
let gap=that.linePos;
vel*=0.5-0.5*(gap/80);
that.linePos+=vel;
if (that.linePos>=80) {
that.back(0);
return;
};
}else if(that.linePos<=lineHeight){
let gap=lineHeight-that.linePos;
vel*=0.5-0.5*(gap/40);
that.linePos+=vel;
if (that.linePos<=lineHeight-80) {
that.back(lineHeight);
return;
};
}else {
that.linePos+=vel;
vel *= 0.5;
};
if (Math.abs(vel) < 0.3) {
if (that.linePos > 0) {
that.back(0);
} else if (that.linePos <=lineHeight) {
that.back(lineHeight);
}else clearInterval(timer_ani);
};
};
}
if (!oneFrame)return;
oneFrame();
timer_ani = setInterval(oneFrame, 33);
};
},

/* LiteTranslate 集成点⑨：所有动画改成即时 —— 上游的惯性/回弹/滑行都靠 setInterval，
 * 在本运行环境会跑飞（keyPos 变 NaN → 定时器永不收敛 → UI 冻结、键盘空白）。
 * 这里直接赋值定位，稳定优先，代价是少了过渡动画。*/
back(end){
clearInterval(timer_ani);
if (moveKey){this.keyPos=end;}else{this.linePos=end;}
},
scrollTo(){
if(this.aniPos){
this.keyType=this.aniType;
if(this.aniPos>0){
this.keyPos=0;
this.aniDotPos=0;
}else{
this.keyPos=this.aniPos+408;
this.aniDotPos=100;
};
this.aniPos=0;
this.aniOpacity=0;
};
lineHeight=this.lineWArr.length+1;
nextLineWArr.forEach((w)=>{
if (w==0) lineHeight++;
lineHeight+=Math.ceil(w/numOfLists);
});
lineHeight*=-38;
moveKey=false;
this.back(this.lineWArr.length*-38);
},

/* LiteTranslate 集成点⑧：切布局改为「即时切换」——上游的滑行动画由 setInterval 驱动，
 * 在本运行环境里结束状态不可靠（aniOpacity 停在 1 → 键盘整块透明，表现就是「一划就没」）。
 * 即时切换在 lite 与标准运行时都稳，代价只是少了滑动动画。*/
switchLayout(step){
if (this.pinyin) {
this.clearCandidates()
};
this.keyType=(this.keyType+step+4)%4;
this.aniPos=0;
this.aniOpacity=0;
this.keyPos=0;
this.aniDotPos=(step>0)?100:0;
},
incKeyboard(){
this.switchLayout(1)
},
decKeyboard(){
this.switchLayout(-1)
},
move(target_key,target_dot){
clearInterval(timer_ani);
const duration=500;
const start_key=this.keyPos;
const start_dot=this.aniDotPos;
const startTime=Date.now();
timer_ani=setInterval(()=>{
const t=(Date.now()-startTime)/duration;
if(t>=1){
clearInterval(timer_ani);
this.keyPos=target_key;
this.aniDotPos=target_dot;
this.keyType=this.aniType;
this.keyPos=this.aniPos+this.keyPos;
this.aniPos=0;
this.aniOpacity=0;
}else{
const d=easeOutBack(t);
this.aniOpacity=d;
this.keyPos=start_key+(target_key-start_key)*d;
this.aniDotPos=start_dot+(target_dot-start_dot)*d;
}
},33);
},

clearCandidates(){
this.pyFullList=[];
this.pyList=[];
this.input(this.pinyin);
this.pinyin='';
updateCount++;
if (this.alertShow) this.closeAlert();
},
updateCandidates(){
this.pyFullList=[];
if (this.alertShow) this.closeAlert();
if(!this.pinyin)return;
this.searchWithFallback(++updateCount,this.pinyin.toLowerCase(),[],{});
},
searchWithFallback(thisUpdateCount, key, allCandidates, seenWords ,length=20) {
if (thisUpdateCount !== updateCount) return;

if (!key || allCandidates.length >= length) {
if (length==20) {
this.pyList=this.applyPrefs(allCandidates)
}else this.setExpandedCandidate(this.applyPrefs(allCandidates))
return;
};
lookupDict.lookupDict(
"internal://app/rawfile/pinyinDictV5_20260416",
key,
(actualKey, actualValue) => {
if (thisUpdateCount !== updateCount) return;
if (actualValue) {
actualValue.split(" ").slice(0, length - allCandidates.length).forEach(word => {
if (!seenWords[word]) {
seenWords[word] = true;
allCandidates.push({ word: word, len: actualKey.length });
}
});
};
if (allCandidates.length < length && actualKey && actualKey.length > 1) {
setTimeout(() => this.searchWithFallback(thisUpdateCount, actualKey.substring(0, actualKey.length - 1), allCandidates, seenWords, length), 0);
} else {
if (length==20) {
this.pyList=this.applyPrefs(allCandidates)
}else this.setExpandedCandidate(this.applyPrefs(allCandidates))
}
}
);
},
applyPrefs(allCandidates){
const prefs=prefMap[this.pinyin];
if(prefs&&prefs.length>0&&allCandidates.length>0){
for(let p=0;p<prefs.length;p++){
for(let i=0;i<allCandidates.length;i++){
if(allCandidates[i].word===prefs[p].word){
allCandidates.splice(i,1);
break;
}
}
};
return prefs.concat(allCandidates);
};
return allCandidates;
},
setExpandedCandidate(candidates){
let arr=[];
for (let i = 0; i < candidates.length; i+=4) {
arr.push([
candidates[i]?candidates[i]:'',
candidates[i+1]?candidates[i+1]:'',
candidates[i+2]?candidates[i+2]:'',
candidates[i+3]?candidates[i+3]:'',
]);
};
this.pyFullList=arr;
},
loadPrefs(){
File.get({
uri:"internal://app/pyref.json",
success:(info)=>{
const fileLen=info.length;
if(fileLen===0)return;
let pos=0;
let result="";
function readChunk(){
const chunkLen=Math.min(4096,fileLen-pos);
if(chunkLen<=0){
try{prefMap=JSON.parse(result)}catch(e){prefMap={}};
return;
}
File.readText({
uri:"internal://app/pyref.json",
position:pos,
length:chunkLen,
success:(data)=>{
result+=data.text;
pos+=chunkLen;
setTimeout(readChunk,0);
},
fail:()=>{prefMap={}}
});
}
readChunk();
},
fail:()=>{}
});
},
savePrefs(){
let json=JSON.stringify(prefMap);
let escaped="";
for(let i=0;i<json.length;i++){
const code=json.charCodeAt(i);
if(code>127){
const hex=code.toString(16);
let padded="";
for(let p=hex.length;p<4;p++)padded+="0";
escaped+="\\u"+padded+hex;
}else{
escaped+=json[i];
}
}
File.writeText({
uri:"internal://app/pyref.json",
text:escaped,
});
},
sendMsg(msg,interval=1000){
clearTimeout(this.msg.timer);
this.msg.content=msg;
this.msg.timer=setTimeout(this.closeMsg,interval)
},
closeMsg(){
clearTimeout(this.msg.timer);
this.msg.content='';
this.msg.timer=null
},
grabClick(){}
};
export default wrapEvents(pageOptions);

/* LiteTranslate 集成点⑥：安全取格 —— 键位表是「每行长度不同」的锯齿数组，
 * 上游直接写 arr[line][row]，一旦越界就地抛异常（本运行时会销毁页面重启）。*/
function cell(rows,line,row){
var r=rows[line];
if(!r||row<0||row>=r.length)return '';
var v=r[row];
return (v===undefined||v===null)?'':v;
}
/* LiteTranslate 集成点⑦：事件兜底 —— 事件回调抛异常会让整页被销毁重启，
 * 表现就是「键盘突然没反应／整块消失」。所有处理器统一包一层 try/catch，只记日志不让异常逃逸。*/
function wrapOne(name,fn){
return function(){
try{
return fn.apply(this,arguments);
}catch(err){
var msg=(err&&err.message)?err.message:err;
try{console.info('KBDERR '+name+' -> '+msg);}catch(e2){}
}
};
}
function wrapEvents(opts){
var out={};
for(var k in opts){
if(typeof opts[k]==='function'){out[k]=wrapOne(k,opts[k]);}
else{out[k]=opts[k];}
}
return out;
}
var W=[
0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
0.27,32/128,48/128,20/30,74/128,24/30,22/30,26/128,11/30,11/30,57/128,0.57,8/30,15/30,31/128,52/128,
147/255,147/255,147/255,147/255,147/255,147/255,147/255,147/255,147/255,147/255,8/30,35/128,74/128,74/128,74/128,58/128,
126/128,21/30,20/30,20/30,22/30,77/128,73/128,91/128,23/30,35/128,62/128,90/128,73/128,111/128,96/128,99/128,
78/128,99/128,20/30,74/128,75/128,95/128,87/128,126/128,87/128,82/128,75/128,11/30,52/128,11/30,15/30,56/128,
41/128,17/30,79/128,64/128,79/128,17/30,11/30,79/128,18/30,8/30,8/30,70/128,8/30,26/30,18/30,18/30,
79/128,79/128,12/30,14/30,12/30,18/30,16/30,24/30,66/128,69/128,61/128,49/128,26/128,49/128,74/128,0
];
W[0xB7]=15/30;
W[0xB1]=17/30;W[0xD7]=17/30;W[0xF7]=17/30;
W[0x3C0]=18/30;
W[0x2018]=41/128;W[0x2019]=41/128;W[0x201C]=15/30;W[0x201D]=15/30;
W[0x2014]=1;W[0x2026]=1;W[0x3001]=1;W[0x3002]=1;
W[0x300A]=1;W[0x300B]=1;W[0x3010]=1;W[0x3011]=1;
W[0x221A]=22/30;W[0x221E]=1;
W[0x2248]=17/30;W[0x2260]=17/30;W[0x2264]=17/30;W[0x2265]=17/30;
W[0x2211]=17/30;
W[0xFF01]=1;W[0xFF08]=1;W[0xFF09]=1;W[0xFF0C]=1;
W[0xFF1A]=1;W[0xFF1B]=1;W[0xFF1F]=1;W[0xFFE5]=1;
function getFontWidth(w){
const cw=W[w.charCodeAt(0)];
return cw!==undefined?Math.ceil(cw*30-1e-6)/30:1;
};
function getByteLen(code) {
if (code <= 0x7F) return 1;
if (code <= 0x7FF) return 2;
if (code >= 0xD800 && code <= 0xDBFF) return 1;
return 3;
};
