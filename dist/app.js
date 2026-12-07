/* CET-6 Listening Lab: local-first progress with seamless multi-device cloud sync. */
'use strict';
const C=window.CETCore,S=window.CETStudy;
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=s=>{s=Math.max(0,Number(s)||0);return Math.floor(s/60)+':'+Math.floor(s%60).toString().padStart(2,'0');};
const types={conversation:'长对话',passage:'听力篇章',lecture:'讲座 / 讲话'};
const typeIcons={conversation:'◌',passage:'▧',lecture:'◷'};
const rates=[.5,.75,.85,.9,1,1.1,1.25,1.5,1.75,2];
const SHARD_COUNT=6;
function tryAssembleShards(){
 if(window.CET_DATA?.passages?.length)return window.CET_DATA;
 const sh=window.CET_SHARDS;
 if(!sh)return null;
 for(let k=0;k<SHARD_COUNT;k++)if(!Array.isArray(sh[k]?.passages))return null;
 if(!Array.isArray(sh[0]?.exams))return null;
 window.CET_DATA={schemaVersion:sh[0].schemaVersion||1,exams:sh[0].exams,passages:Array.from({length:SHARD_COUNT},(_,k)=>sh[k].passages).flat()};
 return window.CET_DATA;
}
let db=tryAssembleShards()||{schemaVersion:1,exams:[],passages:[]};
const defaults={exclusions:{},savedWords:{},penWidth:3.2,playerStacked:false,version:1,answers:{},history:[],favorites:[],completed:[],lastPassage:null,theme:'light',rate:1,volume:.85,studySeconds:0,randomQueue:[],intensiveLead:.5,reservedPlayed:[],notes:{},optionMarks:{},inkNotes:{},reviewReasons:{}};
let state={...defaults};
try{state={...defaults,...JSON.parse(localStorage.getItem('cet6-state-v1')||'null')};}catch{}
let idb,view='library',currentId=state.lastPassage||db.passages?.[0]?.passageId,tab='practice',filterYear='all',filterType='all',filterStatus='all',sort='asc',query='',filterExam='all',submitted=false,reviewSnapshot=null,showAllTranslation=false,showEvidence=false,markMode=false,sentenceLoop=false,continueSentence=true,autoNext=false,currentSentence=null,evidenceId=null,activeReserved=null,storedPaths=new Set(),reservedFiles=[],lastManualScroll=0,activeWordKey=null,toastTimer,sessionTick=0;
let hasLegacyRecordings=false;
const resources=()=>C.trainingPassages(db);
const exams=()=>C.trainingExams(db);
const passage=()=>resources().find(p=>p.passageId===currentId);
const examOf=p=>db.exams.find(e=>e.examId===p.examId);
function notify(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,4200);}
function modal(title,html){$('#modal-title').textContent=title;$('#modal-body').innerHTML=html;if(!$('#modal').open)$('#modal').showModal();}
function handleError(e){console.error(e);notify(e?.message||String(e));}
function req(request){return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
async function openDB(){return new Promise((resolve,reject)=>{const r=indexedDB.open('cet6-listening-lab',1);r.onupgradeneeded=()=>{r.result.createObjectStore('kv');r.result.createObjectStore('files');r.result.createObjectStore('recordings');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('数据存储被其他窗口占用，请关闭旧页面后重试。'));});}
async function get(store,key){return idb?req(idb.transaction(store).objectStore(store).get(key)):undefined;}
async function put(store,key,value){if(!idb)throw Error('当前浏览器未提供持久存储，请使用常规浏览模式并允许网站存储。');return new Promise((resolve,reject)=>{const tx=idb.transaction(store,'readwrite');tx.objectStore(store).put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('保存失败，可能是存储空间不足。'));});}
async function keys(store){return idb?req(idb.transaction(store).objectStore(store).getAllKeys()):[];}
let progressStore;
function save(){if(progressStore){const p=progressStore.save();updateCounts();return p;}notify('学习记录存储尚未就绪，请保持页面打开。');return Promise.resolve();}
async function resolveAudio(path){if(!C.safePath(path))throw Error('音频路径无效');const embedded=window.CET_EMBEDDED_AUDIO?.[path];if(embedded){const bytes=Uint8Array.from(atob(embedded),c=>c.charCodeAt(0));return bytes.buffer;}const saved=await get('files',path);if(saved)return saved.arrayBuffer();if(location.protocol==='file:')throw Error('请使用本地启动器，或先在资源页导入 audio 文件夹。');const r=await fetch(path);if(!r.ok)throw Error('找不到原声音频：'+path+'。请检查完整资源包或导入本地音频。');return r.arrayBuffer();}
const engine=new C.AudioEngine(resolveAudio);engine.rate=state.rate;engine.volume=state.volume;
engine.addEventListener('error',e=>handleError(Error(e.detail.message)));
engine.addEventListener('state',updatePlayer);
engine.addEventListener('complete',e=>{if(activeReserved){if(!state.reservedPlayed.includes(activeReserved))state.reservedPlayed.push(activeReserved);save();notify('本套听力播放结束。');}else if(!inkMode&&autoNext&&e.detail.kind==='full'&&e.detail.passageId===currentId){const list=filtered();const i=list.findIndex(p=>p.passageId===currentId);if(i>=0&&i<list.length-1)openPassage(list[i+1].passageId,true);}else notify('本次播放结束。');});
const labels={home:'学习总览',library:'历年真题',study:'听力学习',wrong:'错题复习',favorites:'我的收藏',special:'专项训练',resources:'资源与数据',reserved:'整卷保留区'};
const tabNames={practice:'听力练习',intensive:'逐句精听',review:'解析复习'};
function firstResults(){return CETProgress.firstStats(state.history,resources().flatMap(p=>p.questions.map(q=>[q.questionId,q.correctAnswer])));}
let seenHistory,seenHistorySize,seenCompleted,seenCompletedSize,cachedSubmissions;
function submissions(){
 if(seenHistory!==state.history||seenHistorySize!==state.history.length||seenCompleted!==state.completed||seenCompletedSize!==state.completed.length){
  seenHistory=state.history;seenCompleted=state.completed;seenHistorySize=state.history.length;seenCompletedSize=state.completed.length;
  cachedSubmissions={...CETProgress.firstSubmissions(state.history,state.completed),first:CETProgress.firstChoices(state.history)};
 }
 return cachedSubmissions;
}
const submissionClock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'});
const completedAt=at=>at?'<time datetime="'+esc(at)+'" title="北京时间">'+submissionClock.format(new Date(at))+'</time>':'<span>时间未记录</span>';
function submissionLine(at){return '<span class="first-submitted">首次提交 '+completedAt(at)+'</span>';}
function firstReviewed(id){const answers=CETProgress.firstChoices(state.history,id);return Object.keys(answers).length?answers:null;}
function updateCounts(){
 const r=firstResults(),wb=Object.keys(state.savedWords||{}).length;
 $('#library-count').textContent=resources().length;
 $('#wrong-count').textContent=r.wrong.size||'';
 const wbc=$('#wordbook-count');if(wbc)wbc.textContent=wb||'';
}
function titleBlock(title,sub,_eyebrow,actions=''){return '<div class="page-heading"><div><h1>'+title+'</h1><p>'+sub+'</p></div><div class="heading-actions">'+actions+'</div></div>';}
function stats(){const r=firstResults(),items=[['已完成篇数',state.completed.filter(id=>resources().some(p=>p.passageId===id)).length,'/ '+resources().length],['首次作答正确率',r.graded?Math.round(r.correct/r.graded*100)+'%':'—',r.graded?r.correct+' / '+r.graded+' 题':'尚无可计分作答'],['听力练习',Math.floor(state.studySeconds/60),'分钟']];return '<div class="stats compact-stats">'+items.map(([key,value,detail])=>'<div class="card stat"><div class="label">'+key+'</div><strong>'+value+'</strong><small>'+detail+'</small></div>').join('')+'</div>';}
function draftCount(p){return p.questions.filter(q=>/^[ABCD]$/.test(state.answers[q.questionId]||'')).length;}
function icon(name){const d={check:'M5 12l4 4L19 6',cross:'m6 6 12 12M18 6 6 18',back:'M19 12H5m7 7-7-7 7-7',menu:'M4 6h16M4 12h16M4 18h16',star:'m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4L2.8 9.7l6.4-.9z',home:'M3 11 12 3l9 8v9h-6v-6H9v6H3z',book:'M4 5h6l2 2 2-2h6v14h-6l-2 2-2-2H4z',target:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8',review:'M4 11a8 8 0 1 1 3 7M4 5v6h6',data:'M4 12v7h16v-7m-8-9v12m-4-4 4 4 4-4',theme:'M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10z',help:'M9 9a3 3 0 1 1 4 3c-1 1-1 2-1 2m0 4h.01'};
 return '<svg aria-hidden="true" class="line-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+d[name]+'"/></svg>';
}
function scoreBadge(p,first){
 const r=S.firstPassageScore(p.questions,first);
 return r.total?'<span class="first-score '+(r.correct===r.total?'score-good':'score-revisit')+'" aria-label="首次得分 '+r.correct+' / '+r.total+'">首答 '+r.correct+'/'+r.total+'</span>':'';
}
function card(p){
 const e=examOf(p),range=p.questions.map(q=>q.originalQuestionNumber),scores=submissions(),done=scores.passages.has(p.passageId),draft=done?0:draftCount(p),canReview=done&&p.questions.some(q=>Object.hasOwn(scores.first,q.questionId));
 const wrongMatch=view==='wrong'?p.questions.find(q=>Object.hasOwn(scores.first,q.questionId)&&q.correctAnswer&&scores.first[q.questionId]!==q.correctAnswer&&S.matchesReason(q.questionId,reasonFilter,state.reviewReasons)):null;
 const badge=done?'<span class="progress-badge is-done">'+icon('check')+' 已完成</span>':draft?'<span class="progress-badge is-draft">进行中 · '+draft+'/'+range.length+'</span>':'';
 return '<article class="card passage-card'+(done?' passage-done':'')+'"><div class="meta"><span class="tag green">'+types[p.type]+'</span>'+badge+(done?scoreBadge(p,scores.first):'')+'<button class="star-btn '+(state.favorites.includes(p.passageId)?'on':'')+'" data-favorite="'+esc(p.passageId)+'" aria-label="收藏'+esc(p.title)+'">'+icon('star')+'</button></div><h3>'+esc(p.title)+'</h3><p>'+e.year+' 年 '+e.month+' 月 · 第 '+esc(e.setId)+' 套 · Q'+range[0]+'—'+range.at(-1)+'</p><div class="card-foot"><div class="card-progress">'+(done?submissionLine(scores.passages.get(p.passageId)):'<span>正文 '+time(p.body?.endTime)+'</span>')+'</div><button class="'+(done?'quiet':'primary')+'" '+(canReview?'data-open-review':'data-open')+'="'+esc(p.passageId)+'" '+(wrongMatch?'data-focus-review="'+esc(wrongMatch.questionId)+'"':'')+'>'+(canReview?'查看复盘':done?'再练一次':draft?'继续答题':'开始练习')+'</button></div></article>';
}
function filtered(){let list=resources();if(filterYear!=='all')list=list.filter(p=>examOf(p).year===+filterYear);if(filterExam!=='all')list=list.filter(p=>p.examId===filterExam);if(filterType!=='all')list=list.filter(p=>p.type===filterType);if(query)list=list.filter(p=>(p.title+' '+p.examId).toLowerCase().includes(query.toLowerCase()));if(filterStatus==='gradable')list=list.filter(p=>p.questions.length&&p.questions.every(q=>!!q.correctAnswer));if(filterStatus==='unfinished')list=list.filter(p=>!submissions().passages.has(p.passageId));if(filterStatus==='completed')list=list.filter(p=>submissions().passages.has(p.passageId));if(filterStatus==='favorites'||view==='favorites')list=list.filter(p=>state.favorites.includes(p.passageId));if(filterStatus==='wrong'||view==='wrong'){const bad=firstResults().wrong;list=list.filter(p=>p.questions.some(q=>bad.has(q.questionId)&&(view!=='wrong'||S.matchesReason(q.questionId,reasonFilter,state.reviewReasons))));}list.sort((a,b)=>a.examId.localeCompare(b.examId)||a.sequence-b.sequence);if(sort==='desc')list.reverse();if(sort==='recent'){const dates=submissions().passages;list.sort((a,b)=>(dates.get(b.passageId)||'').localeCompare(dates.get(a.passageId)||'')||Number(dates.has(b.passageId))-Number(dates.has(a.passageId)));}if(sort==='random'){if(!state.randomQueue.length){state.randomQueue=C.shuffle(resources().map(p=>p.passageId));save();}const order=new Map(state.randomQueue.map((id,i)=>[id,i]));list.sort((a,b)=>(order.get(a.passageId)??1e6)-(order.get(b.passageId)??1e6));}return list;}
function empty(text='没有符合条件的文章。'){return '<div class="card empty"><h2>下一段，慢慢来</h2><p>'+text+'</p><button data-nav="library">查看全部真题</button></div>';}
function cloudAnalysis(){
 const days=new Set();
 const today=new Date(),start=new Date(today.getFullYear(),today.getMonth(),today.getDate()-6);
 for(const h of state.history){
  if(!h.at)continue;
  const d=new Date(h.at);if(d>=start&&d<=today)days.add(d.toDateString());
 }
 const byType=Object.entries(types).map(([type,label])=>{
  const qs=resources().filter(p=>p.type===type).flatMap(p=>p.questions.map(q=>[q.questionId,q.correctAnswer]));
  const rr=CETProgress.firstStats(state.history,qs);
  return '<li>'+label+'：'+(rr.graded?rr.correct+' / '+rr.graded+' 题正确（'+Math.round(rr.correct/rr.graded*100)+'%）':'暂无已判分首答')+'</li>';
 });
 return '<section class="card cloud-analysis"><h2>学习分析</h2><p>最近 7 天有交卷记录：<strong>'+days.size+' 天</strong> · 生词本：<strong>'+Object.keys(state.savedWords||{}).length+' 词</strong></p><ul>'+byType.join('')+'</ul><small>按题型统计每道题的首次作答；未核验答案不计分。针对正确率偏低的题型可进入「专项训练」与「错题复习」突破。</small></section>';
}
function renderHome(){
 const all=resources(),dates=submissions().passages,last=all.find(p=>p.passageId===state.lastPassage);
 const index=last?all.indexOf(last):-1,resume=last&&(!dates.has(last.passageId)||(draftCount(last)>0&&draftCount(last)<last.questions.length));
 const next=resume?last:[...all.slice(index+1),...all.slice(0,index+1)].find(p=>!dates.has(p.passageId))||last||all[0];
 const completed=all.filter(p=>dates.has(p.passageId)).sort((a,b)=>(dates.get(b.passageId)||'').localeCompare(dates.get(a.passageId)||'')).slice(0,3);
 const start=next?'<section class="card resume-card"><div><strong>'+(resume?'接着练':dates.has(next.passageId)?'再听一篇':last?'下一篇未完成':'开始练习')+'</strong><p>'+esc(next.title)+'</p></div><button class="primary" data-open="'+esc(next.passageId)+'">'+(resume?'继续练习':'进入练习')+'</button></section>':'';
 return titleBlock('学习总览','先听前划词预判、独立作答，再精听错题依据与盲听复盘。')+start+stats()+cloudAnalysis()+'<div class="section-title"><h2>'+(completed.length?'最近首次完成':'练习入口')+'</h2>'+(completed.length?'<button data-action="completed-list">全部已完成</button>':'')+'</div><div class="passage-grid">'+(completed.length?completed:all.slice(0,3)).map(card).join('')+'</div>';
}
function renderLibrary(){
 const list=filtered();
 const wbCount=Object.keys(state.savedWords||{}).length;
 const collection='<button type="button" data-action="wordbook">生词本'+(wbCount?' ('+wbCount+')':'')+'</button>'+(view==='wrong'?'':'<button data-nav="resources">导入真题</button>');
 const reasonsNav=view==='wrong'?'<label class="reason-filter">错因筛选 <select id="reason-filter" aria-label="错因筛选">'+[['all','全部错因'],...Object.entries(reasons),['unmarked','未标记错因']].map(([k,v])=>'<option value="'+k+'" '+(reasonFilter===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label>':'';
 const heading=view==='wrong'?'错题复习':view==='favorites'?'我的收藏':'历年真题';
 const sub=view==='wrong'?'按错因定位薄弱项：从做错的那一题，一键回到原声依据句。':view==='favorites'?'把值得反复精听的段落，留在这里。':'真实考试原声，按篇练习。听前审选项 → 独立作答 → 逐句精听。';
 return titleBlock(heading,sub,'THE EXAM LIBRARY',collection)+reasonsNav+'<div class="library-nav"><div class="exam-tabs" aria-label="试卷年份">'+['all',2017,2018,2019,2020,2021,2022,2023,2024].map(y=>'<button class="'+(String(filterYear)===String(y)?'active':'')+'" data-year="'+y+'">'+(y==='all'?'全部年份':y)+'</button>').join('')+'</div><div class="library-toolbar">'+(filterYear==='all'?'':'<select id="exam-filter" aria-label="试卷套别"><option value="all">该年全部套卷</option>'+exams().filter(e=>e.year===+filterYear).map(e=>'<option value="'+esc(e.examId)+'" '+(filterExam===e.examId?'selected':'')+'>'+e.month+' 月 · 第 '+esc(e.setId)+' 套</option>').join('')+'</select>')+'<select id="type-filter" aria-label="题型筛选"><option value="all">全部题型</option>'+Object.entries(types).map(([k,v])=>'<option '+(k===filterType?'selected':'')+' value="'+k+'">'+v+'</option>').join('')+'</select><select id="status-filter" aria-label="进度筛选">'+[['all','全部状态'],['unfinished','尚未完成'],['completed','已完成'],['gradable','全篇可判分'],['wrong','有错题'],['favorites','已收藏']].map(([k,v])=>'<option value="'+k+'" '+(filterStatus===k?'selected':'')+'>'+v+'</option>').join('')+'</select><select id="sort-filter" aria-label="排序">'+[['asc','年份升序'],['desc','年份降序'],['recent','最近首次提交'],['random','随机顺序']].map(([k,v])=>'<option value="'+k+'" '+(sort===k?'selected':'')+'>'+v+'</option>').join('')+'</select><input id="search" type="search" placeholder="搜索标题、年份或试卷编号…" value="'+esc(query)+'" aria-label="搜索真题"></div></div><div class="section-title"><h2 id="result-count">共 '+list.length+' 篇听力</h2><small>正文 → 所属问题 → 自动停止</small></div><div id="passage-results">'+(list.length?'<div class="passage-grid">'+list.map(card).join('')+'</div>':empty('该年份或筛选条件下暂无已导入材料。'))+'</div>';
}
function rateOptionsHTML(){return rates.map(r=>'<option '+(engine.rate===r?'selected':'')+' value="'+r+'">'+r+'×</option>').join('');}
function playerHTML(p){
 const stacked=!!state.playerStacked;
 return '<div class="listening-panel"><section class="card player-card"><div class="player-title"><span>原声播放器</span><span class="player-title-right"><small id="player-level">尚未播放</small><button type="button" class="dock-toggle" data-action="toggle-dock" aria-pressed="'+stacked+'" title="'+(stacked?'切换为左右并排跟随布局':'切换为顶部紧凑布局')+'">'+(stacked?'⇄ 并排':'⇄ 置顶')+'</button></span></div><div class="vinyl" id="vinyl"><span class="vinyl-label">CET-6</span></div><div class="waveform" aria-hidden="true">'+(p.waveform||[]).map(v=>'<b style="height:'+Math.max(4,v*34)+'px"></b>').join('')+'</div><input id="seek" class="track-input" type="range" min="0" max="1000" value="0" aria-label="当前片段播放进度"><div class="time-row"><span id="play-time">0:00</span><span id="duration">'+time(p.body?.endTime)+'</span></div><div class="player-controls-grid"><div class="transport"><button type="button" class="skip-time" data-skip="-10" aria-label="后退10秒">−10<small>秒</small></button><button type="button" class="skip-time" data-skip="-5" aria-label="后退5秒">−5<small>秒</small></button><button type="button" class="main-play" id="play-toggle" data-action="play-toggle" aria-label="播放或暂停">▶</button><button type="button" class="skip-time" data-skip="5" aria-label="前进5秒">+5<small>秒</small></button><button type="button" class="skip-time" data-skip="10" aria-label="前进10秒">+10<small>秒</small></button></div><div class="mode-buttons"><button type="button" aria-pressed="true" data-mode="full">正文＋问题</button><button type="button" data-mode="body">只听正文</button><button type="button" data-mode="questions">全部问题</button></div></div><div class="player-extra"><select id="rate" aria-label="播放倍速">'+rateOptionsHTML()+'</select><button type="button" id="loop-btn" class="'+(engine.loop?'on':'')+'" data-action="loop">↻ 循环</button><button type="button" id="ab-btn" class="'+(engine.ab?'on':'')+'" data-action="ab">A–B</button><label class="volume-wrap">音量<input type="range" class="volume" id="volume" min="0" max="1" step="0.05" value="'+engine.volume+'" aria-label="音量"></label></div><div class="player-caption" id="player-caption">播放时左侧随题目常驻，随时暂停或回退 5 秒</div></section></div>';
}

let pendingMark=null;
function renderOption(text,key){const marks=(state.optionMarks?.[key]||[]).filter(m=>Number.isInteger(m.a)&&Number.isInteger(m.b)&&m.a>=0&&m.b>m.a&&m.b<=text.length).sort((a,b)=>a.a-b.a);let out='',at=0;for(const m of marks){if(m.a<at)continue;out+=esc(text.slice(at,m.a))+'<mark class="keyword-mark">'+esc(text.slice(m.a,m.b))+'</mark>';at=m.b;}return out+esc(text.slice(at));}
function applyOptionMark(key,a,b){
 if(!key||!Number.isInteger(a)||!Number.isInteger(b)||b<=a)return false;
 state.optionMarks=state.optionMarks||{};
 const old=state.optionMarks[key]||[];
 const covered=old.some(m=>m.a<=a&&m.b>=b);
 if(covered)state.optionMarks[key]=old.flatMap(m=>m.b<=a||m.a>=b?[m]:[...(m.a<a?[{a:m.a,b:a}]:[]),...(m.b>b?[{a:b,b:m.b}]:[])]);
 else{let start=a,end=b;const keep=[];for(const m of old){if(m.b<start||m.a>end)keep.push(m);else{start=Math.min(start,m.a);end=Math.max(end,m.b);}}state.optionMarks[key]=[...keep,{a:start,b:end}].sort((x,y)=>x.a-y.a);}
 if(!state.optionMarks[key].length)delete state.optionMarks[key];
 save();
 const host=document.querySelector('.option-text[data-mark-key="'+CSS.escape(key)+'"]');
 if(host){const raw=host.textContent||'';host.innerHTML=renderOption(raw,key);}else render();
 return true;
}
function caretWordAt(host,x,y){
 let node=null,offset=0;
 if(document.caretPositionFromPoint){const pos=document.caretPositionFromPoint(x,y);node=pos?.offsetNode;offset=pos?.offset||0;}
 else if(document.caretRangeFromPoint){const r=document.caretRangeFromPoint(x,y);node=r?.startContainer;offset=r?.startOffset||0;}
 if(!node||!host.contains(node))return null;
 const pre=document.createRange();pre.selectNodeContents(host);
 try{pre.setEnd(node,offset);}catch{return null;}
 const idx=pre.toString().length,full=host.textContent||'';
 for(const m of full.matchAll(/[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g)){
  if(idx>=m.index&&idx<=m.index+m[0].length)return {key:host.dataset.markKey,a:m.index,b:m.index+m[0].length};
 }
 return null;
}
function rememberSelection(){if(!markMode)return;const selection=getSelection();if(!selection?.rangeCount||selection.isCollapsed)return;const range=selection.getRangeAt(0),node=range.commonAncestorContainer;const host=(node.nodeType===1?node:node.parentElement)?.closest('.option-text[data-mark-key]');if(!host||!host.contains(range.startContainer)||!host.contains(range.endContainer))return;const before=range.cloneRange();before.selectNodeContents(host);before.setEnd(range.startContainer,range.startOffset);const a=before.toString().length;pendingMark={key:host.dataset.markKey,a,b:a+range.toString().length};}
document.addEventListener('selectionchange',rememberSelection);
document.addEventListener('click',e=>{
 if(!markMode)return;
 const opt=e.target.closest('.option');
 if(!opt)return;
 e.preventDefault();e.stopImmediatePropagation();
 const sel=getSelection();
 if(sel&&!sel.isCollapsed)return;
 const host=e.target.closest('.option-text[data-mark-key]')||opt.querySelector('.option-text[data-mark-key]');
 if(!host)return;
 const hit=caretWordAt(host,e.clientX,e.clientY);
 if(hit){pendingMark=null;applyOptionMark(hit.key,hit.a,hit.b);}
},true);

function verdictHTML(q,chosen){
 const v=C.answerVerdict(q,chosen),mine='你选 '+(chosen||'未作答');
 if(v.kind==='verified')return '<strong class="judgement '+(v.isCorrect?'right':'miss')+'">'+(chosen?(v.isCorrect?'✓ 答对了':'✗ 答错了'):'未作答')+' · '+esc(mine)+' · 正确答案 '+esc(v.key)+'</strong>';
 if(v.kind==='reference')return '<strong class="judgement">'+esc(mine)+' · 参考答案 '+esc(v.key)+(chosen?(v.agrees?' · 与参考一致':' · 与参考不同'):'')+'</strong><br><small>目前只有一个来源，不计入成绩或错题。</small>';
 return '<strong class="judgement">'+esc(mine)+' · '+(v.kind==='conflict'?'来源答案有分歧':'暂无可核对的答案')+'</strong><br><small>本题不判对错，不影响成绩。</small>';
}
function answerCoverage(p){const n=p.questions.filter(q=>!!q.correctAnswer).length;return n===p.questions.length?'全篇可判分':'可判分 '+n+'/'+p.questions.length;}
function backupSummary(s){const summary=CETProgress.submissionSummary(s),r=CETProgress.firstStats(s.history,resources().flatMap(p=>p.questions.map(q=>[q.questionId,q.correctAnswer])));return {...summary,firstAttemptGrading:{correct:r.correct,graded:r.graded}};}
function summaryText(r){return '完成 '+r.completedPassages+' 篇 · 已交卷题目 '+r.submittedQuestions+' 道 · '+r.passagesWithTime+' 篇有首次提交时间'+(r.passagesWithoutTime?'，'+r.passagesWithoutTime+' 篇时间未记录':'')+(r.firstAttemptGrading.graded?' · 首答 '+r.firstAttemptGrading.correct+'/'+r.firstAttemptGrading.graded+' 题正确':'');}
const backupPayload=()=>({format:'cet6-progress',version:1,origin:location.origin,exportedAt:new Date().toISOString(),summary:backupSummary(state),state});
async function copyBackup(){const text=JSON.stringify(backupPayload());try{await navigator.clipboard.writeText(text);notify('已复制 · '+summaryText(backupSummary(state)));}catch{
 modal('复制学习记录','<p>浏览器未允许自动复制，请复制已选中的文本。</p><p>'+summaryText(backupSummary(state))+'</p><textarea id="backup-copy" aria-label="备份文本" rows="8" readonly></textarea>');const box=$('#backup-copy');box.value=text;box.focus();box.select();
}}
async function restoreBackup(value){
 if(value?.format!=='cet6-progress'||value.version!==1||!Array.isArray(value.state?.history)||!value.state?.answers||Array.isArray(value.state.answers))throw Error('这不是有效的学习记录备份。');
 if(!progressStore)throw Error('学习记录存储尚未就绪，未导入。');
 const prefer=value.origin!==location.origin;
 if(!confirm(summaryText(backupSummary(value.state))+'。\n同题以最早提交为准；时间无法比较时，'+(prefer?'优先导入的旧备份':'优先本机记录')+'。本机新做的题会保留。'))return false;
 await progressStore.importBackup(value.state,{preferIncomingUntimed:prefer});if(view==='study')reviewSnapshot=firstReviewed(currentId);render();notify('合并完成 · '+summaryText(backupSummary(state)));return true;
}
const reasons=S.reasons;
let reasonFilter='all',blind=false;
const revealed=new Set();
function reviewTools(p,q){
 const range=C.evidencePlan(p,q,{leadIn:state.intensiveLead}),id=esc(q.questionId);
 const evSid=(q.evidenceSentenceIds||[]).find(sid=>p.sentences.some(s=>s.sentenceId===sid));
 return '<div class="review-tools">'+(range?'<button type="button" data-listen-evidence="'+id+'">▷ 听答案依据</button>':'<small>暂无可直接播放的依据</small>')+
 (evSid?'<button type="button" data-evidence="'+esc(evSid)+'">定位原文出处 →</button>':'')+
 Object.entries(reasons).map(([key,label])=>'<button type="button" data-review-reason="'+key+'" aria-pressed="'+(state.reviewReasons?.[q.questionId]===key)+'">'+label+'</button>').join('')+
 '<output class="review-info" aria-live="polite" hidden></output></div>';
}
async function playEvidence(id,button){
 const p=passage(),q=p?.questions.find(x=>x.questionId===id),range=q&&C.evidencePlan(p,q,{leadIn:state.intensiveLead});
 if(!range)throw Error('这题暂无可直接播放的依据。');
 const info=button&&$('.review-info',button.closest('.review-tools'));
 if(info){info.textContent=range.approximate?'答案依据原声（含前导上下文）':'答案依据原声';info.hidden=false;}
 engine.loop=false;activeReserved=null;
 await engine.play([range],{kind:'evidence',passageId:p.passageId,questionId:id});
}
async function toggleEvidencePlay(id,button){
 if(engine.task?.kind==='evidence'&&engine.task?.questionId===id&&engine.queue.length){
  const r=engine.queue[engine.index];
  if(engine.playing){engine.pause();return;}
  if(r&&engine.offset<r.endTime-.08){await engine.resume();return;}
 }
 await playEvidence(id,button);
}
async function toggleQuestionPlay(id){
 if(engine.task?.kind==='question'&&engine.task?.questionId===id&&engine.queue.length){
  const r=engine.queue[engine.index];
  if(engine.playing){engine.pause();return;}
  if(r&&engine.offset<r.endTime-.08){await engine.resume();return;}
 }
 await playMode('question',id);
}
async function toggleSentencePlay(id){
 if(engine.task?.kind==='sentence'&&currentSentence===id&&engine.queue.length){
  const r=engine.queue[engine.index];
  if(engine.playing){engine.pause();return;}
  if(r&&engine.offset<r.endTime-.08){await engine.resume();return;}
 }
 await playSentence(id);
}
function markReviewReason(button){
 const id=button.closest('[data-question]')?.dataset.question,key=button.dataset.reviewReason;
 if(!Object.hasOwn(reasons,key)||!passage()?.questions.some(q=>q.questionId===id))return;
 const next={...state.reviewReasons},selected=next[id]!==key;
 if(selected)next[id]=key;else delete next[id];
 state.reviewReasons=next;
 for(const b of $$('[data-review-reason]',button.closest('.review-tools')))b.setAttribute('aria-pressed',String(selected&&b.dataset.reviewReason===key));
 save().catch(handleError);notify(selected?'已标记错因：'+reasons[key]:'已取消错因标记');
}
function questionFirstHTML(id){const times=submissions().questions;return times.has(id)?submissionLine(times.get(id)):'';}
function optionMarkKey(q,letter){const revision=q.optionRevisions?.[letter];return q.questionId+':'+letter+(revision?':'+revision:'');}
function optionRow(q,letter,text,answer,locked,result){
 const excluded=!locked&&!!state.exclusions?.[S.markKey(q.questionId,letter)],key=esc(optionMarkKey(q,letter));
 return '<div class="option-row'+(excluded?' is-excluded':'')+'"><label class="option '+(answer===letter?'selected ':'')+(result?.correct===letter?'correct ':result&&result.isCorrect===false&&answer===letter?'incorrect':'')+'"><input type="radio" name="'+esc(q.questionId)+'" value="'+letter+'" '+(answer===letter?'checked':'')+' '+(locked?'disabled':'')+'><span class="letter">'+letter+'</span><span class="option-text" data-mark-key="'+key+'">'+renderOption(text,optionMarkKey(q,letter))+'</span></label>'+
 (!locked?'<button type="button" class="exclude-option" data-exclude="'+letter+'" aria-label="排除选项 '+letter+'" aria-pressed="'+excluded+'" title="排除 / 恢复干扰项" '+(answer===letter?'disabled':'')+'>'+icon('cross')+'</button>':'')+'</div>';
}
function excludeOption(button){
 const q=button.closest('[data-question]')?.dataset.question,letter=button.dataset.exclude;
 if(!passage()?.questions.some(x=>x.questionId===q))return;
 state.exclusions=S.flipExclusion(state.exclusions||{},q,letter,state.answers[q]);
 const active=!!state.exclusions[S.markKey(q,letter)];
 button.setAttribute('aria-pressed',String(active));button.closest('.option-row').classList.toggle('is-excluded',active);save();
}
function questionHTML(q){
 const answers=(submitted||tab==='review')&&reviewSnapshot?reviewSnapshot:state.answers,locked=submitted||(tab==='review'&&!!reviewSnapshot),answer=answers[q.questionId],result=locked?C.grade([q],answers).rows[0]:null;
 const canPlayQ=!!(q.playback||q.segment);
 return '<section class="question" id="question-'+esc(q.questionId)+'" data-question="'+esc(q.questionId)+'"><div class="question-top"><span class="question-num" tabindex="-1">Question '+q.originalQuestionNumber+'</span>'+(tab==='review'?questionFirstHTML(q.questionId):'')+'<button type="button" data-question-play="'+esc(q.questionId)+'" '+(!canPlayQ?'disabled':'')+'>▷ 只听这一题</button></div>'+(locked&&q.originalQuestionText?'<p class="stem">'+esc(q.originalQuestionText)+'</p>':q.originalQuestionText?'<details class="question-text"><summary><span class="question-text-show">显示问题文字（考场不印题干，建议盲听）</span><span class="question-text-hide">收起问题文字</span></summary><p class="stem" lang="en">'+esc(q.originalQuestionText)+'</p>'+(q.questionTextVerification==='automatic-transcription'?'<small>此问句为录音自动转写，待核对。</small>':'')+'</details>':'<p class="analysis">该题问句文字暂缺。</p>')+'<div role="radiogroup" aria-label="第'+q.originalQuestionNumber+'题选项">'+Object.entries(q.options).map(([letter,text])=>optionRow(q,letter,text,answer,locked,result)).join('')+'</div>'+(locked?'<div class="analysis">'+verdictHTML(q,answer)+(q.answerAuditNote?'<details class="answer-dispute"><summary>来源有分歧，查看判分依据</summary><p>'+esc(q.answerAuditNote)+'</p></details>':q.answerVerification?.endsWith('transcript-reviewed')?'<br><small>按听力原文复核 · 非官方答卷</small>':'')+'<br>'+esc(q.explanation||'暂无可靠解析。')+reviewTools(passage(),q)+'</div>':'')+'</section>';
}
function jumpToQuestion(id,{answer=false}={}){
 const row=document.getElementById('question-'+id);if(!row)return;
 (answer?$('input:not(:checked)',row):$('.question-num',row))?.focus({preventScroll:true});
 row.scrollIntoView({block:'start',behavior:'smooth'});
}
function questionStrip(p,answers,locked){
 const wrongIds=[];
 const pills=p.questions.map(q=>{
  const chosen=answers[q.questionId],done=!!chosen;
  let cls=done?'question-filled':'',suffix='',stateText=done?'已作答':'未作答';
  if(locked){
   const v=C.answerVerdict(q,chosen);
   if(v.kind==='verified'&&v.isCorrect){cls='question-right';suffix=' ✓';stateText='答对';}
   else if(v.kind==='verified'&&!v.isCorrect){cls='question-wrong';suffix=' ✗';stateText='答错';wrongIds.push(q.questionId);}
  }
  return '<button type="button" data-jump-question="'+esc(q.questionId)+'" class="'+cls+'" aria-label="第 '+q.originalQuestionNumber+' 题，'+stateText+'">'+q.originalQuestionNumber+suffix+'</button>';
 }).join('');
 return '<nav class="question-strip" aria-label="跳到题目">'+pills+(locked?(wrongIds.length?'<button type="button" data-jump-question="'+esc(wrongIds[0])+'">跳到错题</button>':'')+'<button type="button" data-tab="intensive">逐句精听本篇 →</button>':'<button type="button" data-action="first-missing">找未答题</button>')+'</nav>';
}
function questionsHTML(p){
 const dates=submissions().passages,firstNote=dates.has(p.passageId)?submissionLine(dates.get(p.passageId)):'';
 const answers=(submitted||tab==='review')&&reviewSnapshot?reviewSnapshot:state.answers,locked=submitted||(tab==='review'&&!!reviewSnapshot),r=C.grade(p.questions,answers);
 const markBar='<div class="option-mark-tools'+(markMode?' is-active':'')+'"><button type="button" data-action="mark-mode" aria-pressed="'+markMode+'">'+(markMode?'✓ 结束划词':'听前划关键词')+'</button>'+(markMode?'<button type="button" data-action="mark-selection">高亮选区</button><small>直接点单词即可高亮/取消，或拖选词组后点「高亮选区」（不会误选答案）</small>':'')+'</div>';
 const historyBtn=!locked&&state.history.some(h=>h.passageId===p.passageId&&C.attemptAnswers(h))?'<button type="button" data-action="last-result">查看首次判分</button>':'';
 return '<section class="card question-panel">'+(markMode?markBar:'')+'<div class="panel-top-bar"><div class="panel-heading"><h2>听力理解</h2><small>'+p.questions.length+' 道题 · '+answerCoverage(p)+'</small></div>'+(!markMode?'<div class="option-mark-tools">'+historyBtn+'<button type="button" data-action="mark-mode" aria-pressed="false">听前划关键词</button></div>':historyBtn)+'</div>'+firstNote+questionStrip(p,answers,locked)+(locked?'<div class="result-box" role="status">'+(r.total?'<strong>已核验 '+r.total+' 题，答对 '+r.correct+' 题（'+Math.round(r.correct/r.total*100)+'%）</strong>':'<strong>已记录作答 · 本篇暂无可计分题</strong>')+(r.pending?' · 另有 '+r.pending+' 题不计分':'')+'<br><small>点击下方每题「▷ 听答案依据」与「定位原文出处」，标记错因后针对性精听提分。</small></div>':'')+p.questions.map(questionHTML).join('')+'<div class="submit-row"><small>'+Object.keys(answers).filter(k=>p.questions.some(q=>q.questionId===k)).length+' / '+p.questions.length+' 已作答 · 自动保存</small><div class="submit-row-actions">'+(locked?'<button type="button" data-tab="intensive">进入逐句精听</button><button type="button" data-action="next">下一篇 →</button>':'')+'<button class="primary" type="button" data-action="'+(locked?'retry':'submit')+'">'+(locked?'重新练习':'提交答案 →')+'</button></div></div></section>';
}
function revealSentence(id){
 if(!blind||!passage()?.sentences.some(s=>s.sentenceId===id))return;
 revealed.add(id);
 const row=document.getElementById(id);if(!row)return;
 row.classList.remove('is-concealed');
 const text=$('.sentence-text',row);text.removeAttribute('aria-hidden');text.inert=false;
 $('[data-reveal-sentence]',row).hidden=true;
 $$('[data-mask-dependent]',row).forEach(e=>e.hidden=false);
 $('.translation',row).hidden=!showAllTranslation;
 row.focus({preventScroll:true});
}
function transcriptHTML(p){
 const evidence=new Map();
 if(showEvidence)for(const q of p.questions)for(const sid of q.evidenceSentenceIds||[])evidence.set(sid,[...(evidence.get(sid)||[]),'Q'+q.originalQuestionNumber]);
 const wbCount=Object.keys(state.savedWords||{}).length;
 return '<section class="card transcript"><div class="transcript-tools"><div class="transcript-tools-group"><button type="button" data-action="blind-mask" aria-pressed="'+blind+'">'+(blind?'✓ 盲听遮罩中':'盲听遮罩')+'</button><label class="evidence-toggle"><input type="checkbox" id="show-evidence" '+(showEvidence?'checked':'')+' '+(blind?'disabled':'')+'> 答案出处</label><label>前导 <select id="intensive-lead" aria-label="词句起播前导">'+[.25,.5,.75,1].map(v=>'<option value="'+v+'" '+(state.intensiveLead===v?'selected':'')+'>'+v+'s</option>').join('')+'</select></label></div><div class="transcript-tools-group"><button type="button" data-action="translation">'+(showAllTranslation?'隐藏译文':'显示译文')+'</button><button type="button" id="sentence-loop" class="'+(sentenceLoop?'on':'')+'" data-action="sentence-loop">单句循环</button><button type="button" id="continuous-sentence" aria-pressed="'+continueSentence+'" data-action="continuous-sentence">'+(continueSentence?'连续跟听 ✓':'单句独立')+'</button><button type="button" data-action="wordbook">生词本'+(wbCount?' ('+wbCount+')':'')+'</button></div></div><div class="notice">提分建议：先开启「盲听遮罩」逐句复述，听不懂再点开句子核对；点击任意单词可听该词真题原声并加入生词本。</div>'+p.sentences.map((s,i)=>{const t=C.translationFor(p,s),masked=blind&&!revealed.has(s.sentenceId);return '<div class="sentence '+(masked?'is-concealed ':'')+(showEvidence&&(evidence.has(s.sentenceId)||s.sentenceId===evidenceId)?'sentence-evidence':'')+'" id="'+esc(s.sentenceId)+'" data-sentence="'+esc(s.sentenceId)+'" tabindex="0" role="group" aria-label="第'+(i+1)+'句">'+(showEvidence&&evidence.has(s.sentenceId)?'<small class="evidence-label">'+esc(evidence.get(s.sentenceId).join(' / '))+' 答案出处</small><br>':'')+'<div class="sentence-preview"><div class="sentence-text" '+(masked?'inert aria-hidden="true"':'')+'><span class="sentence-number">'+String(i+1).padStart(2,'0')+'</span>'+renderWords(s)+'</div><button type="button" class="reveal-sentence" data-reveal-sentence="'+esc(s.sentenceId)+'" '+(masked?'':'hidden')+'>点击核对第 '+(i+1)+' 句</button></div><div class="translation" '+(masked||!showAllTranslation?'hidden':'')+'>'+(t.scope==='paragraph'?'<strong>本段合译（非本句独立译文）</strong><p class="translation-context">'+esc(p.sentences.filter(x=>t.sentenceIds.includes(x.sentenceId)).map(x=>x.englishText).join(' '))+'</p>':t.scope==='missing'?'<strong>独立译文待补充</strong>':'<strong>本句译文</strong>')+'<p>'+esc(t.text)+'</p></div><div class="sentence-actions"><button type="button" data-sentence-play="'+esc(s.sentenceId)+'">'+(continueSentence?'▷ 从此句连续听':s.startTime===null?'▷ 听附近原声':'▷ 播放此句')+'</button><button type="button" data-sentence-replay="'+esc(s.sentenceId)+'" title="从本句起点重播">↺ 重听</button><button type="button" data-mask-dependent data-translation="'+esc(s.sentenceId)+'" '+(masked?'hidden':'')+'>译文</button><button type="button" data-mask-dependent data-calibrate="'+esc(s.sentenceId)+'" '+(masked?'hidden':'')+'>校准</button><small>'+(s.startTime===null?'附近原声':time(s.startTime))+'</small></div></div>';}).join('')+'</section>';
}
function renderWords(s){let cursor=0,out='';for(const w of C.wordSpans(s)){out+=esc(s.englishText.slice(cursor,w.charStart));out+='<button type="button" class="word '+(w.startTime===null?'word-untimed':'')+'" data-word="'+esc(w.wordId)+'" aria-label="查看 '+esc(w.text)+(w.startTime===null?'，时间待校准':'')+'">'+esc(w.text)+'</button>';cursor=w.charEnd;}return out+esc(s.englishText.slice(cursor));}
function renderStudy(){
 const p=passage();if(!p)return empty('文章不存在或不属于日常训练年份。');
 const layoutClass=(tab==='intensive'?'intensive-layout':'study-layout')+(state.playerStacked?' is-stacked':'');
 return '<div class="study-heading"><h1 class="study-title">'+esc(p.title)+'</h1><button class="star-btn '+(state.favorites.includes(p.passageId)?'on':'')+'" data-favorite="'+esc(p.passageId)+'" aria-label="收藏文章">'+icon('star')+'</button></div><p class="study-sub">'+types[p.type]+' '+(p.sequence<3?p.sequence:p.sequence<5?p.sequence-2:p.sequence-4)+' · Questions '+p.questions[0].originalQuestionNumber+'—'+p.questions.at(-1).originalQuestionNumber+' · 真实考试原声</p><div class="piece-switcher">'+resources().filter(x=>x.examId===p.examId).map(x=>'<button type="button" data-open="'+esc(x.passageId)+'" class="'+(x.passageId===currentId?'active':'')+'">'+(submissions().passages.has(x.passageId)?'<span aria-label="已完成">'+icon('check')+'</span>':'')+x.sequence+'. '+types[x.type]+' · Q'+x.questions[0].originalQuestionNumber+'—'+x.questions.at(-1).originalQuestionNumber+'</button>').join('')+'</div><div class="view-tabs" id="study-tabs" role="navigation" aria-label="练习模式">'+Object.entries(tabNames).map(([k,v])=>'<button type="button" class="'+(tab===k?'active':'')+'" aria-current="'+(tab===k?'page':'false')+'" data-tab="'+k+'">'+v+'</button>').join('')+'<span id="study-mini" hidden role="group" aria-label="快捷播放"><button type="button" aria-label="后退 5 秒" data-skip="-5">−5s</button><button id="mini-play" type="button" aria-label="播放" data-action="play-toggle">▶</button><button type="button" aria-label="前进 5 秒" data-skip="5">+5s</button><input id="mini-seek" class="mini-seek" type="range" min="0" max="1000" value="0" aria-label="快捷播放进度"><span id="mini-time" class="mini-time">0:00</span><select id="mini-rate" class="mini-rate" aria-label="快捷倍速">'+rateOptionsHTML()+'</select></span></div><div class="'+layoutClass+'">'+playerHTML(p)+(tab==='intensive'?transcriptHTML(p):tab==='review'&&!submitted&&!reviewSnapshot?'<section class="card empty"><h2>先完成一次独立作答</h2><p>提交答案后，才能在这里查看题目、解析与原文依据。<br>也可以主动切换到逐句精听学习。</p><button type="button" class="primary" data-tab="practice">回到听力练习</button></section>':questionsHTML(p))+'</div><div class="section-title"><button type="button" data-action="previous">← 上一篇</button><label style="font-size:.875rem;color:var(--muted)"><input type="checkbox" id="auto-next" '+(autoNext?'checked':'')+'> 播放完自动进入下一篇</label><button type="button" data-action="next">下一篇 →</button></div>';
}
function renderSpecial(){return titleBlock('按题型，听得更深入。','同一篇文章共享答题、错题和收藏记录。','FOCUS ON ONE THING')+'<div class="special-grid">'+Object.entries(types).map(([k,t])=>'<section class="card special-card"><span class="type-icon">'+typeIcons[k]+'</span><h2>'+t+'</h2><p>'+resources().filter(p=>p.type===k).length+' 篇已导入 · 2017—2024 题型合集</p><button class="primary" data-special="'+k+'">进入专项 →</button></section>').join('')+'</div><div class="notice">ⓘ　长对话重抓「问答回合与转折」，听力篇章重抓「首尾主旨与因果」，讲座讲话重抓「信号词与分论点」。</div>';}
function renderReserved(){const known=[['2025-06-1','2025 年 6 月 · 第一套','29989516'],['2025-06-2','2025 年 6 月 · 第二套','29989517'],['2025-12-1','2025 年 12 月 · 第一套','31694682'],['2025-12-2','2025 年 12 月 · 第二套','31694683'],['2026-06-1','2026 年 6 月 · 第一套','33551172'],['2026-06-2','2026 年 6 月 · 第二套','33551173']];return titleBlock('整卷保留区','等你准备好了，再完整听一套。','RESERVED FOR YOUR MOCK EXAM','<button data-action="import-audio">导入整卷音频</button>')+'<div class="notice">这里与日常训练隔离。仅在你主动播放时加载整卷；不显示文章主题、原文或答案。</div>'+known.map(([id,title,program])=>{const local=reservedFiles.find(f=>f.id===id);return '<article class="card reserved-entry"><div><h3>'+title+'</h3><p>'+(local?'本机已导入音频':'仅定位公开入口')+' · '+(state.reservedPlayed.includes(id)?'已整卷听完':'未完成')+'</p></div>'+(local?'<button class="primary" data-reserved="'+id+'">播放整卷</button>':'<a href="https://www.qtfm.cn/channels/284150/programs/'+program+'/" target="_blank" rel="noopener noreferrer">打开整卷入口 ↗</a>')+'</article>';}).join('')+(activeReserved?'<div class="card resource-block"><h2 id="reserved-now">正在播放整卷</h2><input class="track-input" id="seek" type="range" min="0" max="1000" value="0" aria-label="整卷进度"><div class="time-row"><span id="play-time"></span><span id="duration"></span></div><button data-action="play-toggle" id="play-toggle">暂停 / 继续</button><button data-action="reserved-restart">从头开始</button><button data-action="stop">停止</button><p>保留原始考试顺序与停顿，默认 1.0×，结束后停止。</p></div>':'')+'<p class="res-status">2026 年 12 月：待考试后补充真实资料。</p>';}
function renderResources(){const paths=allPaths();const offline=paths.length&&paths.every(p=>storedPaths.has(p));return titleBlock('资源与数据','你拥有自己的材料，也拥有自己的学习记录。','YOUR DATA, ON THIS DEVICE')+'<div class="resource-grid"><section class="card resource-block"><h2>离线原声</h2><p>当前题库包含 '+paths.length+' 个音频文件，'+paths.filter(p=>storedPaths.has(p)).length+' 个可从本机离线读取。<br><strong>'+(offline?'当前题库全部练习音频可离线读取':'尚未完整保存到本机')+'</strong></p><button class="primary" data-action="cache-all">保存当前题库供离线使用</button><button data-action="import-folder">导入 audio 文件夹</button><p id="cache-progress">联网状态下可直接在线流式播放；点击保存离线后，无网络也能练习。</p></section><section class="card resource-block"><h2>导入真题资源包</h2><p>导入经过校准的 catalog.json，再导入对应 audio 文件夹。MP3、WAV、Opus 等音频可以单独导入。</p><button data-action="import-json">导入题库 JSON</button><button data-action="import-audio">导入音频</button><button data-action="schema">查看数据格式</button></section><section class="card resource-block"><h2>学习记录备份与云同步</h2><p>记录先保存在本机浏览器；登录右上角账号即可跨平板、手机、电脑实时自动云同步（含作答、错因、收藏与生词本），也可随时复制或下载 JSON 备份。</p><p class="backup-summary">'+summaryText(backupSummary(state))+'</p><div class="backup-buttons"><button class="primary" data-action="copy-backup">复制学习记录</button><button data-action="backup-text">粘贴并合并</button><button data-action="export-backup">下载备份 JSON</button><button data-action="import-backup">导入备份文件</button></div><button data-action="export-data">导出当前题库 / 校准结果</button></section><section class="card resource-block"><h2>数据质量</h2><p>'+db.exams.length+' 套已导入试卷 · '+resources().length+' 篇 · '+resources().reduce((n,p)=>n+p.questions.length,0)+' 题。<br>全库 231 篇（5,141 句 / 76,600 词）已完成声学强对齐时间戳标注。</p><button data-action="quality">运行完整性检查</button><button data-action="answer-audit">查看答案复核</button><button data-action="audio-audit">查看音频巡检</button><button data-action="sources">素材来源</button>'+(hasLegacyRecordings?'<p><button data-action="record-list">导出旧录音</button></p>':'')+'</section></div><div class="section-title"><h2>2017—2024 资料入口</h2><small>下列链接为外部公开参考资料</small></div><div class="card table-wrap"><table class="data-list"><thead><tr><th>年份</th><th>资料入口</th><th>本站导入状态</th></tr></thead><tbody>'+Array.from({length:8},(_,i)=>2017+i).map(y=>'<tr><td>'+y+'</td><td><a href="https://english-exam.lazynote.cn/cet6/sections/listening/" target="_blank" rel="noopener">听力目录 ↗</a>　'+(y>=2019?'<a href="https://www.wehuster.com/cet6" target="_blank" rel="noopener">整卷资料 ↗</a>':'')+'</td><td>'+(exams().some(e=>e.year===y)?exams().filter(e=>e.year===y).length+' 套已导入':'尚未导入')+'</td></tr>').join('')+'</tbody></table></div>';}
function allPaths(){return [...new Set([...resources().flatMap(p=>C.audioPaths(p))].filter(Boolean))];}
let inkMode=false,inkErase=false,inkInput='pen';
function inkEntries(){return state.inkNotes?.[currentId]||[];}
const board=new CETInkBoard($('#ink-canvas'),$('.app'),{
 main:$('#main'),owner:()=>currentId,layer:()=>tab==='intensive'?'intensive':'questions',entries:inkEntries,
 width:()=>state.penWidth,color:()=>$('#ink-color').value,erase:()=>inkErase,blocked:()=>$('#modal').open||$('#cloud-dialog').open,
 commit:(id,stroke)=>{state.inkNotes={...(state.inkNotes||{}),[id]:[...(state.inkNotes?.[id]||[]),stroke]};save().catch(handleError);}
});
function drawInk(){board.schedule();}
function updateInkUI(){
 const toolbar=$('#ink-controls'),visible=view==='study';
 toolbar.hidden=!visible;
 const widthEl=$('#ink-width');if(widthEl)widthEl.value=String([2.3,3.2,4.6].includes(state.penWidth)?state.penWidth:3.2);
 toolbar.classList.toggle('ink-active',visible&&inkMode);
 toolbar.closest('.topbar').classList.toggle('study-ink-bar',visible);
 const button=$('#ink-toggle');button.setAttribute('aria-pressed',String(visible&&inkMode));button.textContent=inkMode?'退出手写':'✎ 手写';
 button.title=inkMode?'退出手写，笔迹仍保留':'开启手写：笔写、手指滚动';$('#ink-erase').setAttribute('aria-pressed',String(inkErase));
 board.set(visible,inkMode,inkInput);
}
function setInkMode(value){inkMode=!!value&&view==='study';lastManualScroll=Date.now();if(inkMode&&markMode){markMode=false;pendingMark=null;document.body.classList.remove('mark-mode-on');render();}else updateInkUI();}
function link(v,text,extra=''){return '<a href="#'+v+'" data-nav="'+v+'" '+extra+'>'+esc(text)+'</a>';}
function renderBreadcrumb(){
 const p=view==='study'?passage():null,e=p?examOf(p):null;
 function listLink(text,year,exam='all'){return '<a href="#library/'+year+(exam==='all'?'':'/'+esc(exam))+'" data-nav="library" data-crumb-year="'+year+'" data-crumb-exam="'+esc(exam)+'">'+esc(text)+'</a>';}
 const path=[view==='home'?'<span aria-current="page">学习总览</span>':link('home','学习总览')];
 if(e)path.push(link('library','历年真题'),listLink(e.year+' 年',e.year),listLink(e.month+' 月第 '+e.setId+' 套',e.year,e.examId),'<span aria-current="page">'+esc(p.title)+'</span>');
 else if(view==='library'&&filterYear!=='all'){
  path.push(link('library','历年真题'),filterExam==='all'?'<span aria-current="page">'+esc(filterYear)+' 年</span>':listLink(filterYear+' 年',filterYear));
  const active=exams().find(x=>x.examId===filterExam);if(active)path.push('<span aria-current="page">'+active.month+' 月第 '+esc(active.setId)+' 套</span>');
 }else if(view!=='home')path.push('<span aria-current="page">'+esc(labels[view])+'</span>');
 $('#breadcrumb').innerHTML=path.join('<span class="crumb-sep" aria-hidden="true">›</span>');
 $('#page-back').disabled=!(history.state?.cet6&&history.state.depth>0)&&view==='home';
}
function render(){
 document.body.classList.toggle('dark',state.theme==='dark');
 document.body.classList.toggle('mark-mode-on',view==='study'&&tab!=='intensive'&&markMode);
 $$('[data-nav]').forEach(b=>b.classList.toggle('active',b.dataset.nav===view||(view==='study'&&b.dataset.nav==='library')));
 renderBreadcrumb();
 $('#main').innerHTML=view==='home'?renderHome():view==='study'?renderStudy():view==='special'?renderSpecial():view==='resources'?renderResources():view==='reserved'?renderReserved():renderLibrary();
 updateCounts();updatePlayer();updateInkUI();updateStudyMini();
}
const filters=()=>({year:String(filterYear),exam:filterExam,type:filterType,status:filterStatus,sort,query});
const defaultFilters={year:'all',exam:'all',type:'all',status:'all',sort:'asc',query:''};
function currentRoute(){return {view,id:view==='study'?currentId:null,tab:view==='study'?tab:null,f:filters()};}
function normalizeRoute(r){
 const to=Object.hasOwn(labels,r?.view)?r.view:'library',f={...defaultFilters,...r?.f},ids=resources();
 if(!exams().some(e=>String(e.year)===f.year))f.year='all';
 if(f.exam!=='all'&&!exams().some(e=>e.examId===f.exam&&String(e.year)===f.year))f.exam='all';
 const id=to==='study'?(ids.some(p=>p.passageId===r?.id)?r.id:ids.some(p=>p.passageId===currentId)?currentId:ids[0]?.passageId):null;
 return {view:to,id,tab:to==='study'&&Object.hasOwn(tabNames,r?.tab)?r.tab:to==='study'?'practice':null,f};
}
function routeHash(r){if(r.view==='study'&&r.id)return '#study/'+encodeURIComponent(r.id)+'/'+r.tab;if(r.view==='library'&&r.f.year!=='all')return '#library/'+r.f.year+(r.f.exam!=='all'?'/'+encodeURIComponent(r.f.exam):'');return '#'+r.view;}
function parseHash(){const [v,x,y]=location.hash.slice(1).split('/');if(!Object.hasOwn(labels,v))return null;if(v==='study')return normalizeRoute({view:v,id:x,tab:y});if(v==='library')return normalizeRoute({view:v,f:{year:x||'all',exam:y||'all'}});return normalizeRoute({view:v});}
let navFrame=0,navEpoch=0,navReady=false,restoringScroll=false;
function replaceRoute(){const h=history.state;if(!navReady||!h?.cet6||restoringScroll)return;const r=currentRoute();history.replaceState({...h,r,y:window.scrollY},'',routeHash(r));}
function setDrawer(open){const on=!!open;$('#sidebar').classList.toggle('open',on);const bg=$('#sidebar-backdrop');if(bg)bg.hidden=!on;document.body.classList.toggle('drawer-open',on);}
function applyRoute(r,y=0){
 r=normalizeRoute(r);const moved=r.view!==view||(r.view==='study'&&r.id!==currentId);
 if(moved||r.tab!==tab){setInkMode(false);if(markMode){markMode=false;pendingMark=null;}}
 if(!r.id||moved){engine.reset();activeReserved=null;activeWordKey=null;currentSentence=null;submitted=false;reviewSnapshot=null;evidenceId=null;showEvidence=false;blind=false;revealed.clear();}
 view=r.view;filterYear=r.f.year;filterExam=r.f.exam;filterType=r.f.type;filterStatus=r.f.status;sort=r.f.sort;query=r.f.query;
 if(r.id){currentId=r.id;tab=r.tab;if(tab==='review'&&!submitted)reviewSnapshot=firstReviewed(r.id);if(state.lastPassage!==r.id){state.lastPassage=r.id;save();}}
 setDrawer(false);const token=++navEpoch;restoringScroll=true;render();
 window.scrollTo(0,y);requestAnimationFrame(()=>{if(token!==navEpoch)return;window.scrollTo(0,y);restoringScroll=false;updateStudyMini();});
}
function moveTo(r,{replace=false}={}){
 const next=normalizeRoute(r),previous=history.state;
 if(JSON.stringify(currentRoute())===JSON.stringify(next)){setDrawer(false);return;}
 if(navFrame){cancelAnimationFrame(navFrame);navFrame=0;}restoringScroll=false;replaceRoute();
 const depth=previous?.cet6?(previous.depth||0):0;
 history[replace?'replaceState':'pushState']({cet6:1,depth:replace?depth:depth+1,r:next,y:0},'',routeHash(next));applyRoute(next);
}
function navigate(v,f){moveTo({view:v,f:f||(v===view?filters():defaultFilters)});}
function changeTab(k){moveTo({...currentRoute(),tab:k});}
function goBack(){if($('#modal').open){$('#modal').close();return;}if($('#sidebar').classList.contains('open')){setDrawer(false);return;}if(history.state?.cet6&&history.state.depth>0){history.back();return;}if(view!=='home')moveTo({view:view==='study'?'library':'home'},{replace:true});}
function openPassage(id,play=false,mode='practice'){if(!resources().some(p=>p.passageId===id))return;moveTo({view:'study',id,tab:mode,f:filters()});if(play)playMode('full').catch(handleError);}
function initNavigation(){
 history.scrollRestoration='manual';
 const h=history.state,target=h?.cet6?normalizeRoute(h.r):parseHash()||normalizeRoute({view:'home'});
 if(h?.cet6){navReady=true;applyRoute(target,Number(h.y)||0);return;}
 const base=normalizeRoute({view:'home'});history.replaceState({cet6:1,depth:0,r:base,y:0},'',routeHash(base));
 if(target.view==='study'){const list=normalizeRoute({view:'library'});history.pushState({cet6:1,depth:1,r:list,y:0},'',routeHash(list));}
 if(target.view!=='home')history.pushState({cet6:1,depth:target.view==='study'?2:1,r:target,y:0},'',routeHash(target));
 navReady=true;applyRoute(target);
}
async function playMode(mode,id){const p=passage();if(!p)return;activeReserved=null;engine.loop=mode==='sentence'?sentenceLoop:false;await engine.play(C.plan(p,mode,id),{passageId:p.passageId,kind:mode,questionId:mode==='question'?id:undefined});}
async function playSentence(id){const p=passage(),s=p?.sentences.find(s=>s.sentenceId===id);if(!s)throw Error('找不到句子');currentSentence=id;engine.loop=sentenceLoop&&!continueSentence;await engine.play(C.sentencePlan(p,id,continueSentence,{leadIn:state.intensiveLead}),{passageId:p.passageId,kind:'sentence',sentenceId:id});if(s.startTime===null)notify('正在播放附近原声。');}
const spanCache=new WeakMap();
function wordSpans(s){let spans=spanCache.get(s);if(!spans){spans=C.wordSpans(s);spanCache.set(s,spans);}return spans;}
let activeSentenceRow,activeWordNode;
function updateHighlight(p,r,pos){
 let sentence=null,word=null;
 if(p&&r&&engine.playing&&tab==='intensive'){
  const t=C.timelinePosition(p,r,pos),sameAudio=p.sentences.filter(s=>s.audioFile===t.audioFile);
  const matching=sameAudio.filter(s=>wordSpans(s).some(w=>w.startTime!==null&&t.time>=w.startTime&&t.time<w.endTime));
  sentence=matching.length===1?matching[0]:matching.length?null:sameAudio.find(s=>s.startTime!==null&&t.time>=s.startTime&&t.time<s.endTime);
  if(sentence){const matches=wordSpans(sentence).filter(w=>w.startTime!==null&&t.time>=w.startTime&&t.time<w.endTime);if(matches.length===1)word=matches[0];}
 }
 const row=sentence&&document.getElementById(sentence.sentenceId);
 const node=word&&row?.querySelector('[data-word="'+word.wordId+'"]');
 if(activeWordNode!==node){activeWordNode?.classList.remove('current');node?.classList.add('current');activeWordNode=node;}
 if(activeSentenceRow===row)return;
 activeSentenceRow?.classList.remove('active');activeSentenceRow=row;
 if(!row)return;
 row.classList.add('active');currentSentence=sentence.sentenceId;
 if(!inkMode&&Date.now()-lastManualScroll>7000){const rect=row.getBoundingClientRect(),sticky=$('#study-tabs');
  if(rect.bottom>innerHeight-40||rect.top<(sticky?.getBoundingClientRect().bottom||50))row.scrollIntoView({block:'center',behavior:'smooth'});
 }
}
function updateStudyMini(){
 const mini=$('#study-mini'),playBtn=$('#play-toggle'),tabs=$('#study-tabs');
 if(!mini||!playBtn||!tabs)return;
 // Show sticky mini transport the exact instant the main Play button starts scrolling behind the tabs.
 const tabsBottom=tabs.getBoundingClientRect().bottom,playRect=playBtn.getBoundingClientRect();
 const visible=playRect.top<=tabsBottom+6||playRect.bottom>window.innerHeight;
 if(mini.hidden===visible){mini.hidden=!visible;board.schedule();}
}
function updatePlayer(){
 const r=engine.queue[engine.index],pos=engine.position(),duration=r?r.endTime-r.startTime:passage()?.body?.endTime||0;
 const label=$('#player-level'),timeEl=$('#play-time'),dur=$('#duration'),cap=$('#player-caption'),miniTime=$('#mini-time');
 if(label)label.textContent=r?.label||'尚未播放';
 for(const btn of [$('#play-toggle'),$('#mini-play')])if(btn){btn.textContent=engine.playing?'Ⅱ':'▶';btn.setAttribute('aria-label',engine.playing?'暂停':'播放');}
 for(const btn of $$('[data-mode]')){const active=btn.dataset.mode===(engine.task?.kind||'full');btn.classList.toggle('active',active);btn.setAttribute('aria-pressed',String(active));}
 $('#vinyl')?.classList.toggle('playing',engine.playing);
 $('#loop-btn')?.classList.toggle('on',engine.loop);
 $('#ab-btn')?.classList.toggle('on',!!engine.ab);
 const fraction=r&&duration?(pos-r.startTime)/duration:0,sliderVal=Math.max(0,Math.min(1000,fraction*1000));
 for(const seek of [$('#seek'),$('#mini-seek')])if(seek&&document.activeElement!==seek)seek.value=sliderVal;
 const curStr=time(r?pos-r.startTime:0),durStr=time(duration);
 if(timeEl)timeEl.textContent=curStr;
 if(dur)dur.textContent=durStr;
 if(miniTime)miniTime.textContent=curStr+' / '+durStr;
 for(const sel of [$('#rate'),$('#mini-rate')])if(sel&&document.activeElement!==sel)sel.value=String(engine.rate);
 if(cap)cap.textContent=r?(engine.ab?'A–B 区间循环 · ':engine.loop?'当前范围循环 · ':'')+(r.label||'原声')+(engine.queue.length>1?' · '+(engine.index+1)+' / '+engine.queue.length:''):'播放时左侧随题目常驻，随时暂停或回退 5 秒';
 const bars=$$('.waveform b');bars.forEach((b,i)=>b.classList.toggle('past',i/bars.length<fraction));
 // Reflect active play/pause state directly on inline question, evidence, and sentence buttons!
 const qActive=engine.task?.kind==='question'&&engine.queue.length?engine.task.questionId:null;
 for(const b of $$('[data-question-play]')){
  const match=qActive===b.dataset.questionPlay,mid=match&&r&&engine.offset<r.endTime-.08;
  b.classList.toggle('is-playing',match&&engine.playing);
  b.classList.toggle('is-paused',match&&!engine.playing&&!!mid);
  b.textContent=match&&engine.playing?'Ⅱ 暂停本题':match&&mid?'▶ 继续本题':'▷ 只听这一题';
 }
 const evActive=engine.task?.kind==='evidence'&&engine.queue.length?engine.task.questionId:null;
 for(const b of $$('[data-listen-evidence]')){
  const match=evActive===b.dataset.listenEvidence,mid=match&&r&&engine.offset<r.endTime-.08;
  b.classList.toggle('is-playing',match&&engine.playing);
  b.classList.toggle('is-paused',match&&!engine.playing&&!!mid);
  b.textContent=match&&engine.playing?'Ⅱ 暂停依据':match&&mid?'▶ 继续依据':'▷ 听答案依据';
 }
 const sActive=engine.task?.kind==='sentence'&&engine.queue.length?currentSentence:null;
 for(const b of $$('[data-sentence-play]')){
  const sid=b.dataset.sentencePlay,match=sActive===sid,mid=match&&r&&engine.offset<r.endTime-.08;
  b.classList.toggle('is-playing',match&&engine.playing);
  b.classList.toggle('is-paused',match&&!engine.playing&&!!mid);
  b.textContent=match&&engine.playing?'Ⅱ 暂停':match&&mid?'▶ 继续':(continueSentence?'▷ 从此句连续听':'▷ 播放此句');
 }
 updateHighlight(view==='study'?passage():null,r,pos);
}
let lastPlayerPaint=0;
function animation(now){if(engine.playing&&now-lastPlayerPaint>=60){lastPlayerPaint=now;updatePlayer();}requestAnimationFrame(animation);}requestAnimationFrame(animation);
function download(name,obj,type='application/json'){const blob=obj instanceof Blob?obj:new Blob([typeof obj==='string'?obj:JSON.stringify(obj,null,2)],{type});const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}

const vocabulary={
 colleague:['/ˈkɒliːɡ/','n. 同事','a colleague of Brenda 布伦达的同事'],bride:['/braɪd/','n. 新娘','a friend of the bride 新娘的朋友'],client:['/ˈklaɪənt/','n. 客户','a difficult client 难应付的客户'],wrap:['/ræp/','v. 包裹；wrap up：结束、完成','wrap up a project 完成项目'],wrapped:['/ræpt/','wrap 的过去式；wrap up：完成','原句指完成客户项目。'],nightmare:['/ˈnaɪtmeə(r)/','n. 噩梦；极难应对的人或事','a real nightmare 真让人头疼'],particular:['/pəˈtɪkjələ(r)/','adj. 挑剔的；特别的','此处形容客户非常挑剔。'],advertising:['/ˈædvətaɪzɪŋ/','n. 广告行业；广告活动','work in advertising 从事广告工作'],photography:['/fəˈtɒɡrəfi/','n. 摄影','turn a hobby into a business 把爱好变成事业'],thoughtful:['/ˈθɔːtfəl/','adj. 体贴的；考虑周到的','very thoughtful of you 你真周到'],professional:['/prəˈfeʃənəl/','n. 专业人士；adj. 专业的','far from a professional 远算不上专业人士'],natural:['/ˈnætʃrəl/','n. 有天赋的人；adj. 自然的','You are a natural. 你很有天赋。'],disaster:['/dɪˈzɑːstə(r)/','n. 灾难；彻底失败的事情','此处指婚礼蛋糕做砸。'],responsibility:['/rɪˌspɒnsəˈbɪləti/','n. 责任','take responsibility for 对……负责'],discipline:['/ˈdɪsəplɪn/','n. 纪律；学科','self-discipline 自律'],academic:['/ˌækəˈdemɪk/','adj. 学术的；学业的','academic performance 学业表现'],commitment:['/kəˈmɪtmənt/','n. 承诺；需要履行的责任','student commitments 学生的学业责任'],commitments:['/kəˈmɪtmənts/','commitment 的复数；责任、义务','此处主要指学业安排和责任。'],allocate:['/ˈæləkeɪt/','v. 分配','allocate time to 分配时间给……'],unorthodox:['/ʌnˈɔːθədɒks/','adj. 非传统的；不按常规的','unorthodox persons 不循常规的人'],formula:['/ˈfɔːmjələ/','n. 公式；惯用方法','old formulas 旧的套路'],formulas:['/ˈfɔːmjələz/','formula 的复数；方法、公式','refine old formulas 改进旧方法'],refine:['/rɪˈfaɪn/','v. 改进；精炼','与 invent new ones 形成对照。'],trophy:['/ˈtrəʊfi/','n. 奖杯','a skiing trophy 滑雪奖杯'],virtually:['/ˈvɜːtʃuəli/','adv. 几乎；实际上','virtually every major trophy 几乎每个重要奖项'],intense:['/ɪnˈtens/','adj. 强烈的','intense fear or anger 强烈的恐惧或愤怒'],subconscious:['/ˌsʌbˈkɒnʃəs/','adj. 潜意识的','the subconscious mind 潜意识'],frustration:['/frʌˈstreɪʃən/','n. 沮丧；挫败','fear, anger and frustration 恐惧、愤怒与挫败'],toxic:['/ˈtɒksɪk/','adj. 有毒的','toxic substances 有毒物质'],mechanics:['/məˈkænɪks/','n. 基本技巧；运作方法','the mechanics of fingering keys 弹键指法的基础技巧'],tactical:['/ˈtæktɪkəl/','adj. 战术的','tactical possibilities 战术选择'],gaze:['/ɡeɪz/','n. 凝视；视线','the expert’s gaze 专家的视线'],cognitive:['/ˈkɒɡnətɪv/','adj. 认知的','cognitive science 认知科学'],conventional:['/kənˈvenʃənəl/','adj. 传统的；常规的','conventional wisdom 普遍接受的认识'],overwhelmed:['/ˌəʊvəˈwelmd/','adj. 不知所措的；应接不暇的','be overwhelmed by 被……压倒'],advocated:['/ˈædvəkeɪtɪd/','v. advocate 的过去式；提倡、宣传','在此指瘦身产品由模特宣传。'],vigorous:['/ˈvɪɡərəs/','adj. 精力充沛的；剧烈的','vigorous exercise 剧烈运动'],vigorously:['/ˈvɪɡərəsli/','adv. 剧烈地；精力充沛地','move around vigorously 剧烈活动'],evolved:['/ɪˈvɒlvd/','v. evolve 的过去式；进化','humans evolved 人类进化'],ancestry:['/ˈænsestri/','n. 祖先；世系','in our ancestry 在我们祖先的演化过程中'],genetic:['/dʒəˈnetɪk/','adj. 基因的；遗传的','genetic makeup 基因构成'],makeup:['/ˈmeɪkʌp/','n. 构成；化妆品','此处 genetic makeup 指基因构成。'],migration:['/maɪˈɡreɪʃən/','n. 迁徙','human migration 人类迁徙'],migrated:['/maɪˈɡreɪtɪd/','v. migrate 的过去式；迁徙','migrated from Africa 从非洲迁徙'],radiation:['/ˌreɪdiˈeɪʃən/','n. 辐射','solar radiation 太阳辐射'],pigment:['/ˈpɪɡmənt/','n. 色素','skin pigment 皮肤色素'],slimming:['/ˈslɪmɪŋ/','adj. 减肥的；使显瘦的','slimming products 瘦身产品'],upbringing:['/ˈʌpbrɪŋɪŋ/','n. 养育；教养','culture and upbringing 文化与成长教养']};
function selectedWord(key){const p=passage();for(const s of p?.sentences||[]){const w=C.wordSpans(s).find(w=>w.wordId===key);if(w)return {s,w};}return {};}
function pronounceWord(word){
 if(!window.speechSynthesis||!window.SpeechSynthesisUtterance){notify('此设备无法合成发音，可打开剑桥词典试听。');return;}
 engine.pause();speechSynthesis.cancel();
 const u=new SpeechSynthesisUtterance(word);u.lang='en-US';
 const local=speechSynthesis.getVoices().find(v=>v.localService&&/^en[-_]/i.test(v.lang));
 if(local)u.voice=local;
 speechSynthesis.speak(u);
}
const dictLink=word=>'https://dictionary.cambridge.org/search/english-chinese-simplified/direct/?q='+encodeURIComponent(word);
function savedWordButton(word){
 const has=Object.hasOwn(state.savedWords||{},S.wordKey(word));
 return '<button type="button" data-action="save-vocab" aria-pressed="'+has+'">'+(has?'✓ 已在生词本':'＋ 加入生词本')+'</button>';
}
function openWord(key){
 const {s,w}=selectedWord(key);
 if(!w||(blind&&!revealed.has(s.sentenceId)))return;
 activeWordKey=key;currentSentence=s.sentenceId;
 const lemma=S.wordKey(w.text),entry=state.notes[lemma]||vocabulary[lemma];
 modal(w.text,(entry?.[0]?'<p>'+esc(entry[0])+'</p>':'')+'<p><strong>'+esc(entry?.[1]||'本地暂未收录释义，可点下方查剑桥词典或添加笔记。')+'</strong></p>'+(entry?.[2]?'<p>'+esc(entry[2])+'</p>':'')+
 '<blockquote class="word-context">'+esc(s.englishText)+'</blockquote><div class="word-tools">'+
 (w.startTime===null?'':'<button type="button" class="primary" data-action="word-audio">▷ 听真题原声</button>')+
 '<button type="button" data-speak-vocab="'+esc(w.text)+'">听标准发音</button><a href="'+esc(dictLink(w.text))+'" target="_blank" rel="noopener noreferrer">查剑桥词典 ↗</a>'+
 savedWordButton(w.text)+'<button type="button" data-action="note-word">编辑释义笔记</button></div>');
}
function toggleSavedWord(el){
 const {s,w}=selectedWord(activeWordKey);
 if(!w)return;
 const key=S.wordKey(w.text),saved=Object.hasOwn(state.savedWords||{},key),words={...(state.savedWords||{})};
 if(saved)delete words[key];else words[key]={text:w.text,passageId:currentId,sentenceId:s.sentenceId,at:new Date().toISOString()};
 state.savedWords=words;el.setAttribute('aria-pressed',String(!saved));el.textContent=saved?'＋ 加入生词本':'✓ 已在生词本';save();notify(saved?'已从生词本移除':'已收入生词本');
}
function openWordbook(){
 setDrawer(false);
 const entries=Object.entries(state.savedWords||{}).filter(([,x])=>typeof x?.text==='string').sort((a,b)=>String(b[1].at||'').localeCompare(String(a[1].at||'')));
 modal('生词本（'+entries.length+' 词）',entries.length?'<div class="wordbook-list">'+entries.map(([k,x])=>{
  const gloss=(state.notes[k]||vocabulary[k])?.[1];
  const p=resources().find(p=>p.passageId===x.passageId),s=p?.sentences.find(s=>s.sentenceId===x.sentenceId);
  return '<article class="wordbook-row"><strong>'+esc(x.text)+'</strong>'+(gloss?'<p>'+esc(gloss)+'</p>':'')+(s?'<p class="word-context">'+esc(s.englishText)+'</p>':'')+
  '<div class="word-tools">'+(p&&s?'<button type="button" class="primary" data-vocab-listen="'+esc(k)+'">▷ 听原句真题原声</button>':'')+'<button type="button" data-speak-vocab="'+esc(x.text)+'">听标准发音</button><a href="'+esc(dictLink(x.text))+'" target="_blank" rel="noopener noreferrer">查词典 ↗</a>'+(p&&s?'<button type="button" data-vocab-context="'+esc(k)+'">回到原句</button>':'')+'<button type="button" data-vocab-remove="'+esc(k)+'">移除</button></div></article>';
 }).join('')+'</div>':'<p>逐句精听时点击任意单词，再点「＋ 加入生词本」，即可在这里集中复习听原句真题发音。</p>');
}
async function playVocabOriginal(key){
 const entry=Object.hasOwn(state.savedWords||{},key)&&state.savedWords[key];
 const p=entry&&resources().find(p=>p.passageId===entry.passageId);
 if(!p||!p.sentences.some(s=>s.sentenceId===entry.sentenceId)){notify('未找到对应原句原声。');return;}
 engine.loop=false;
 await engine.play(C.sentencePlan(p,entry.sentenceId,false,{leadIn:state.intensiveLead}),{passageId:p.passageId,kind:'vocab-sentence'});
}
function removeVocab(key){
 if(!Object.hasOwn(state.savedWords||{},key))return;
 const words={...state.savedWords};delete words[key];state.savedWords=words;save();openWordbook();if(view!=='study')render();
}
function goToVocab(key){
 const entry=Object.hasOwn(state.savedWords||{},key)&&state.savedWords[key];
 const p=entry&&resources().find(p=>p.passageId===entry.passageId);
 if(!p||!p.sentences.some(s=>s.sentenceId===entry.sentenceId)){notify('本机没有该词对应的原文。');return;}
 $('#modal').close();
 openPassage(p.passageId,false,'intensive');
 requestAnimationFrame(()=>requestAnimationFrame(()=>{const row=document.getElementById(entry.sentenceId);row?.focus({preventScroll:true});row?.scrollIntoView({block:'center'});}));
}
async function playWord(){if(!activeWordKey)return;const {s,w}=selectedWord(activeWordKey);if(!w)throw Error('找不到这个词');engine.loop=false;await engine.play(C.wordPlan(passage(),s.sentenceId,w.wordId,{leadIn:state.intensiveLead}),{passageId:currentId,kind:'word'});}
function editWord(){const {w}=selectedWord(activeWordKey);if(!w)return;const k=S.wordKey(w.text);modal('词汇笔记 · '+w.text,'<textarea id="word-note" maxlength="6000" placeholder="词性、语境含义、常见同义替换…">'+esc(state.notes[k]?.[1]||'')+'</textarea><div class="modal-actions"><button class="primary" data-action="save-word">保存笔记</button></div>');}
function calibration(id){const s=passage().sentences.find(s=>s.sentenceId===id);modal('校准单句范围','<p>'+esc(s.englishText)+'</p><p>相对于本篇正文音频的秒数。试听包含当前设置的起播前导；保存的边界仍为下方输入值。</p><label>开始 <input type="number" min="0" step="0.01" id="cal-start" value="'+(s.startTime??0)+'"></label>　<label>结束 <input type="number" min="0" step="0.01" id="cal-end" value="'+(s.endTime??1)+'"></label><div class="modal-actions"><button data-cal-preview="'+id+'">试听此范围</button><button class="primary" data-cal-save="'+id+'">确认试听并保存</button></div>');}
async function recordingList(){const ids=await keys('recordings');modal('导出旧录音',ids.length?'<p>旧录音没有删除，可逐条下载。不含在学习记录备份里。</p>'+ids.map((id,i)=>'<p><button data-record-download="'+esc(id)+'">下载旧录音 '+(i+1)+'</button></p>').join(''):'<p>本设备没有旧录音。</p>');}
async function cacheAll(){const paths=allPaths();const btn=$('[data-action="cache-all"]');if(btn)btn.disabled=true;try{for(let i=0;i<paths.length;i++){const path=paths[i];if(!storedPaths.has(path)){const bytes=await resolveAudio(path);await put('files',path,new Blob([bytes]));storedPaths.add(path);}const label=$('#cache-progress');if(label)label.textContent='正在保存 '+(i+1)+' / '+paths.length+' 个原声文件…';}await navigator.storage?.persist?.();notify('当前题库全部练习音频已可从本机离线读取。');render();}finally{if(btn)btn.disabled=false;}}
async function importAudio(files){let n=0,references=0;for(const f of files){const relative=(f.webkitRelativePath||f.name).replace(/\\/g,'/');if(/\.(mp3|wav|m4a|ogg|webm|mp4|opus)$/i.test(f.name)){const match=f.name.match(/(202[56])[-_.年]?(0?6|12)[-_.月]?(?:第)?([123])?/);let key;if(match){const id=match[1]+'-'+String(+match[2]).padStart(2,'0')+'-'+(match[3]||'1');key='reserved/'+f.name;reservedFiles=reservedFiles.filter(x=>x.id!==id);reservedFiles.push({id,path:key,name:f.name});}else{const ai=relative.indexOf('audio/');const matches=allPaths().filter(p=>p.split('/').at(-1)===f.name);if(ai<0&&matches.length!==1)throw Error('音频文件名无法唯一匹配题库，请导入包含 audio 的完整文件夹：'+f.name);key=ai>=0?relative.slice(ai):matches[0];}if(!C.safePath(key))throw Error('文件路径不安全：'+f.name);await put('files',key,f);storedPaths.add(key);n++;}else if(/\.(txt|pdf)$/i.test(f.name)){await put('files','references/'+f.name,f);references++;}}await put('kv','reservedFiles',reservedFiles);notify('已导入 '+n+' 个音频'+(references?'，另保留 '+references+' 个参考文件':'')+'。');render();}
async function importData(file){if(file.size>15*1024*1024)throw Error('JSON 文件超过 15 MB，请拆分资源包。');const next=JSON.parse(await file.text());const errors=C.validate(next);if(errors.length)throw Error(errors.join('；'));const merged={schemaVersion:1,exams:[...db.exams.filter(e=>!next.exams.some(n=>n.examId===e.examId)),...next.exams],passages:[...db.passages.filter(p=>!next.passages.some(n=>n.passageId===p.passageId)),...next.passages]};const errs=C.validate(merged);if(errs.length)throw Error(errs.join('；'));await put('kv','catalog',merged);db=merged;notify('题库已导入。2025—2026 年内容会自动隔离到整卷区。');render();}
async function playReserved(id){const file=reservedFiles.find(f=>f.id===id);if(!file)throw Error('尚未导入此套原声。');activeReserved=id;engine.rate=1;engine.loop=false;await engine.init();const buffer=await engine.buffer(file.path);await engine.play([{audioFile:file.path,startTime:0,endTime:buffer.duration,label:id+' 整卷'}]);render();}
async function act(action,el){switch(action){
case 'toggle-dock':state.playerStacked=!state.playerStacked;save();render();notify(state.playerStacked?'已切换为顶部紧凑播放器（下滑时自动固定在标签栏）':'已切换为左右并排跟随播放器');break;
case 'mark-mode':if(!markMode&&inkMode)setInkMode(false);markMode=!markMode;pendingMark=null;render();if(markMode)notify('划词已开启：直接点击选项中的单词即可高亮，不会误选答案。');else $('#toast').hidden=true;break;
case 'mark-selection':{rememberSelection();if(!pendingMark)throw Error('请直接点击选项单词，或拖选同一选项内的词组');const {key,a,b}=pendingMark;pendingMark=null;applyOptionMark(key,a,b);getSelection()?.removeAllRanges?.();break;}
case 'menu':setDrawer(!$('#sidebar').classList.contains('open'));break;
case 'close-menu':setDrawer(false);break;
case 'theme':state.theme=state.theme==='dark'?'light':'dark';save();document.body.classList.toggle('dark',state.theme==='dark');break;
case 'close-modal':$('#modal').close();break;
case 'play-toggle':if(!engine.queue.length)await playMode('full');else await engine.toggle();break;
case 'stop':engine.pause();break;
case 'loop':engine.loop=!engine.loop;updatePlayer();break;
case 'ab':{const r=engine.queue[engine.index];if(!r)throw Error('先开始播放一个片段，再设置 A–B 区间复读。');modal('A–B 原声区间循环','<p>当前片段范围：'+r.startTime.toFixed(2)+'—'+r.endTime.toFixed(2)+' 秒。</p><label>起点 A <input type="number" id="ab-a" min="'+r.startTime+'" max="'+r.endTime+'" step="0.01" value="'+engine.position().toFixed(2)+'"></label>　<label>终点 B <input type="number" id="ab-b" min="'+r.startTime+'" max="'+r.endTime+'" step="0.01" value="'+Math.min(r.endTime,engine.position()+5).toFixed(2)+'"></label><div class="modal-actions"><button data-action="ab-clear">取消区间</button><button class="primary" data-action="ab-save">开始循环</button></div>');break;}
case 'ab-save':await engine.setAB(+$('#ab-a').value,+$('#ab-b').value);$('#modal').close();if(!engine.playing)await engine.resume();updatePlayer();break;
case 'ab-clear':engine.ab=null;$('#modal').close();updatePlayer();notify('已取消 A–B 循环。');break;
case 'back':goBack();break;
case 'last-result':changeTab('review');break;
case 'first-missing':{const q=passage()?.questions.find(q=>!state.answers[q.questionId]);if(q)jumpToQuestion(q.questionId,{answer:true});else notify('已全部答完，可以交卷。');break;}
case 'completed-list':moveTo({view:'library',f:{...defaultFilters,status:'completed',sort:'recent'}});break;
case 'submit':{reviewSnapshot=null;const p=passage();const missing=p.questions.filter(q=>!state.answers[q.questionId]);if(missing.length){jumpToQuestion(missing[0].questionId,{answer:true});notify('还剩 '+missing.length+' 道题未作答。');break;}if(markMode){markMode=false;pendingMark=null;}reviewSnapshot=Object.fromEntries(p.questions.map(q=>[q.questionId,state.answers[q.questionId]]));const result=C.grade(p.questions,reviewSnapshot);state.history.push({id:crypto.randomUUID(),at:new Date().toISOString(),passageId:p.passageId,answers:Object.fromEntries(p.questions.map(q=>[q.questionId,state.answers[q.questionId]])),result});if(!state.completed.includes(p.passageId))state.completed.push(p.passageId);submitted=true;save();render();$('.result-box')?.scrollIntoView({block:'nearest',behavior:'smooth'});break;}
case 'retry':submitted=false;reviewSnapshot=null;state.exclusions=S.clearPassageExclusions(state.exclusions||{},passage().questions);for(const q of passage().questions)delete state.answers[q.questionId];save();render();break;
case 'blind-mask':blind=!blind;revealed.clear();if(blind)showEvidence=false;render();$('[data-action="blind-mask"]')?.focus({preventScroll:true});break;
case 'translation':showAllTranslation=!showAllTranslation;$$('.translation').forEach(el=>el.hidden=!showAllTranslation||!!el.closest('.is-concealed'));el.textContent=showAllTranslation?'隐藏译文':'显示译文';break;
case 'sentence-loop':sentenceLoop=!sentenceLoop;if(sentenceLoop)continueSentence=false;engine.loop=sentenceLoop&&!continueSentence;render();notify(sentenceLoop?'已开启单句循环复听。':'已关闭单句循环。');break;
case 'continuous-sentence':continueSentence=!continueSentence;if(continueSentence){sentenceLoop=false;engine.loop=false;}render();{const target=engine.task?.kind==='sentence'?engine.queue[0]?.sentenceId:currentSentence;if(target&&engine.playing)await playSentence(target);}break;
case 'next':case 'previous':{const list=resources(),i=list.findIndex(p=>p.passageId===currentId),next=i+(action==='next'?1:-1);if(next>=0&&next<list.length)openPassage(list[next].passageId);else notify('已经是'+(action==='next'?'最后':'第一')+'篇。');break;}
case 'record-list':await recordingList();break;
case 'wordbook':openWordbook();break;
case 'save-vocab':toggleSavedWord(el);break;
case 'word-audio':await playWord();break;
case 'note-word':editWord();break;
case 'save-word':{const {w}=selectedWord(activeWordKey);if(!w)throw Error('找不到这个词');const k=S.wordKey(w.text);state.notes[k]=[state.notes[k]?.[0]||vocabulary[k]?.[0]||'',($('#word-note').value||'').trim(),'我的笔记'];save();$('#modal').close();notify('词汇笔记已保存。');break;}
case 'cache-all':await cacheAll();break;
case 'import-folder':$('#folder-import').click();break;
case 'import-audio':$('#audio-import').click();break;
case 'import-json':$('#json-import').click();break;
case 'import-backup':$('#backup-import').click();break;
case 'copy-backup':await copyBackup();break;
case 'backup-text':modal('粘贴学习记录备份','<p>粘贴由本应用导出的完整 JSON。同题以最早提交为准，新做的不同题会保留。</p><textarea id="backup-text" aria-label="备份JSON"></textarea><div class="modal-actions"><button class="primary" data-action="backup-text-save">合并备份</button></div>');break;
case 'backup-text-save':{const value=JSON.parse($('#backup-text').value);if(await restoreBackup(value))$('#modal').close();break;}
case 'export-backup':download('cet6-learning-backup-'+location.hostname+'-'+new Date().toISOString().slice(0,19).replace(/:/g,'-')+'.json',backupPayload());notify('备份已生成 · '+summaryText(backupSummary(state)));break;
case 'export-data':download('catalog.json',db);break;
case 'quality':{const errors=C.validate(db),ss=resources().flatMap(p=>p.sentences),qq=resources().flatMap(p=>p.questions);modal('数据完整性检查','<p>结构检查：'+(errors.length?esc(errors.join('；')):'通过')+'</p><p>'+resources().length+' 篇 · '+qq.length+' 题 · '+ss.length+' 句<br>答案缺失或冲突：'+qq.filter(q=>!q.correctAnswer).length+' 题<br>缺少句级时间：'+ss.filter(s=>s.startTime===null).length+' 句<br>人工确认时间：'+ss.filter(s=>s.verificationStatus==='reviewed').length+' 句<br>音频浏览器离线存储：'+allPaths().filter(p=>storedPaths.has(p)).length+' / '+allPaths().length+'</p>');break;}
case 'audio-audit':{
 const res=await fetch('data/audio-audit.json');if(!res.ok)throw Error('暂时无法加载音频巡检记录。');
 const {summary:a}=await res.json(),edges=(a['energy-crosses-start']||0)+(a['energy-crosses-end']||0);
 modal('音频巡检','<p>'+a.decoded+' 篇连续原声可解码 · 已检查 '+a.questions+' 个单题区间。</p><p>'+edges+' 处边界附近有连续声音，'+(a['long-quiet-start']||0)+' 处起点有较长安静段（原卷停顿）。</p><p>'+a['sentence-time-missing']+' 句缺少有效时间；'+a['words-without-positive-time']+' 条词记录无有效正时长。</p>');break;}
case 'answer-audit':{
 const res=await fetch('data/answer-review.json');if(!res.ok)throw Error('暂时无法加载答案复核记录。');
 const info=await res.json(),a=info.archiveCounts;
 const ext=x=>'<a href="'+esc(x.url)+'" target="_blank" rel="noopener">'+esc(x.name)+'</a>';
 modal('答案复核','<p>'+info.summary.compared+' 题已逐题对照。修正 '+info.summary.optionCorrections+' 处选项录入问题，判分答案未改。</p><p>历年索引：'+a.agree+' 题一致，'+a.disagree+' 题有分歧，'+a.unmatched+' 题未能直接匹配。</p><h3>参考资料</h3><ul class="audit-links">'+info.sources.map(x=>'<li>'+ext(x)+'</li>').join('')+'</ul><h3>仍有来源分歧</h3><ul>'+info.disputes.map(x=>'<li>'+esc(x.questionId)+'：'+esc(x.note)+'</li>').join('')+'</ul>');break;}
case 'sources':modal('真实素材来源','<div class="source-links"><p>英文原文、选项和辅助译文来自公开真题资料；全库句词级时间戳由 Wav2Vec2 声学模型对齐生成；答案按多源资料与听力原文交叉复核。</p>'+exams().map(e=>'<p><strong>'+e.year+' 年 '+e.month+' 月 · 第 '+esc(e.setId)+' 套</strong><br>'+[...new Set([e.source,e.audioSource,...resources().filter(p=>p.examId===e.examId).flatMap(p=>p.sourceReferences||[])])].filter(x=>typeof x==='string'&&/^https:\/\//.test(x)).map((url,i)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener">来源 '+(i+1)+' ↗</a>').join('　')+'</p>').join('')+'</div>');break;
case 'schema':modal('导入格式','<p>资源包采用 schemaVersion: 1，根节点包含 exams、passages 数组。每个正文、问题、句子和词均使用实际原声音频路径及秒数。</p><button data-action="export-data">下载现有题库作为模板</button>');break;
case 'reserved-restart':if(activeReserved)await playReserved(activeReserved);break;
case 'help':modal('六级听力高效提分五步法','<p><strong>① 听前审题预判：</strong>点「听前划关键词」（直接点单词高亮）或开启右上角「✎ 手写」，预判考点与选项差异。<br><strong>② 边听边排除：</strong>平板与电脑上播放器始终常驻在题目左侧（窄屏下滑时自动吸附在顶部标签栏），随时一键暂停、−5 秒回退或调 0.85×/1.1× 倍速；用选项右侧「×」果断划掉干扰项。<br><strong>③ 交卷精准归因：</strong>交卷后点「▷ 听答案依据」与「定位原文出处」，给错题标记错因（生词 / 没听出连读 / 逻辑同义替换 / 走神）。<br><strong>④ 盲听逐句精听：</strong>进入「逐句精听」开启「盲听遮罩」，听不懂的句子单句循环复听后再揭晓原文。<br><strong>⑤ 真题原声生词本：</strong>点击任意单词听该词在真题中的真实连读发音并加入「生词本」，跨设备自动云同步。</p><p>快捷键：空格播放/暂停；← → 跳转 5 秒；Shift + ←/→ 跳转 10 秒；Esc 关闭弹窗或退出手写。</p>');break;
}}
document.addEventListener('click',e=>{const target=e.target.closest('button,a,[data-sentence]');if(!target)return;const run=async()=>{
 if(target.dataset.nav){e.preventDefault();navigate(target.dataset.nav,target.dataset.crumbYear?{...defaultFilters,year:target.dataset.crumbYear,exam:target.dataset.crumbExam}:target.dataset.nav==='library'&&target.closest('#breadcrumb')?defaultFilters:undefined);return;}
 if(target.dataset.openReview){openPassage(target.dataset.openReview,false,'review');if(target.dataset.focusReview)requestAnimationFrame(()=>requestAnimationFrame(()=>jumpToQuestion(target.dataset.focusReview)));return;}
 if(target.dataset.jumpQuestion){jumpToQuestion(target.dataset.jumpQuestion);return;}
 if(target.dataset.exclude){excludeOption(target);return;}
 if(target.dataset.revealSentence){revealSentence(target.dataset.revealSentence);return;}
 if(target.dataset.open){openPassage(target.dataset.open);return;}
 if(target.dataset.year){moveTo({view,f:{...filters(),year:target.dataset.year,exam:'all'}});return;}
 if(target.dataset.favorite){const id=target.dataset.favorite;state.favorites=state.favorites.includes(id)?state.favorites.filter(x=>x!==id):[...state.favorites,id];save();target.classList.toggle('on',state.favorites.includes(id));target.innerHTML=icon('star');return;}
 if(target.dataset.mode){await playMode(target.dataset.mode);return;}
 if(target.dataset.questionPlay){await toggleQuestionPlay(target.dataset.questionPlay);return;}
 if(target.dataset.listenEvidence){await toggleEvidencePlay(target.dataset.listenEvidence,target);return;}
 if(target.dataset.reviewReason){markReviewReason(target);return;}
 if(target.dataset.tab){changeTab(target.dataset.tab);return;}
 if(target.dataset.special){navigate('library',{...defaultFilters,type:target.dataset.special});return;}
 if(target.dataset.sentenceReplay){await playSentence(target.dataset.sentenceReplay);return;}
 if(target.dataset.sentencePlay){await toggleSentencePlay(target.dataset.sentencePlay);return;}
 if(target.dataset.translation){const row=document.getElementById(target.dataset.translation);const t=$('.translation',row);if(t)t.hidden=!t.hidden;else notify('此句暂未提供独立译文，段译显示在本段首句。');return;}
 if(target.dataset.evidence){changeTab('intensive');blind=false;revealed.clear();showEvidence=true;evidenceId=target.dataset.evidence;render();requestAnimationFrame(()=>document.getElementById(evidenceId)?.scrollIntoView({block:'center',behavior:'smooth'}));return;}
 if(target.dataset.speakVocab){pronounceWord(target.dataset.speakVocab);return;}
 if(target.dataset.vocabListen){await playVocabOriginal(target.dataset.vocabListen);return;}
 if(target.dataset.vocabRemove){removeVocab(target.dataset.vocabRemove);return;}
 if(target.dataset.vocabContext){goToVocab(target.dataset.vocabContext);return;}
 if(target.dataset.word){openWord(target.dataset.word);return;}
 if(target.closest('#study-mini'))lastManualScroll=Date.now();
 if(target.dataset.skip){if(!engine.queue.length){notify('请先点击播放按钮开始听音');return;}await engine.seek(engine.position()+Number(target.dataset.skip));return;}
 if(target.dataset.calibrate){calibration(target.dataset.calibrate);return;}
 if(target.dataset.calPreview||target.dataset.calSave){const id=target.dataset.calPreview||target.dataset.calSave,s=passage().sentences.find(s=>s.sentenceId===id),a=+$('#cal-start').value,b=+$('#cal-end').value;if(!Number.isFinite(a)||!Number.isFinite(b)||a<0||b<=a||b>passage().body.endTime)throw Error('校准范围无效。');if(target.dataset.calPreview){engine.loop=false;await engine.play([C.contextRange(passage(),{audioFile:s.audioFile,startTime:a,endTime:b,label:'校准试听 · 含起播前导'},state.intensiveLead)],{passageId:currentId,kind:'calibration'});}else{const before={...s};s.startTime=a;s.endTime=b;s.verificationStatus='reviewed';const errors=C.validate(db);if(errors.length){Object.assign(s,before);throw Error(errors.join('；'));}await put('kv','catalog',db);$('#modal').close();render();notify('句级边界已保存。');}return;}
 if(target.dataset.recordDownload){const id=target.dataset.recordDownload,r=await get('recordings',id);if(!r)throw Error('找不到这条旧录音。');download(id+(r.blob.type.includes('mp4')?'.m4a':'.webm'),r.blob);return;}
 if(target.dataset.reserved){await playReserved(target.dataset.reserved);return;}
 if(target.dataset.action){await act(target.dataset.action,target);return;}
 if(target.dataset.sentence)await toggleSentencePlay(target.dataset.sentence);
};run().catch(handleError);});
document.addEventListener('change',e=>{
 if(e.target.id==='intensive-lead'){state.intensiveLead=Number(e.target.value);save();return;}
 const t=e.target;
 const work=async()=>{
  if(t.id==='reason-filter'){reasonFilter=t.value;render();$('#reason-filter')?.focus({preventScroll:true});return;}
  if(t.id==='show-evidence'){showEvidence=t.checked;render();return;}
  if(t.matches('input[type=radio]')&&view==='study'){
   state.answers[t.name]=t.value;
   state.exclusions=S.selectOption(state.exclusions||{},t.name,t.value);
   const group=t.closest('[data-question]');
   for(const b of $$('[data-exclude]',group)){
    const set=!!state.exclusions[S.markKey(t.name,b.dataset.exclude)];
    b.disabled=b.dataset.exclude===t.value;
    b.setAttribute('aria-pressed',String(set));
    b.closest('.option-row').classList.toggle('is-excluded',set);
   }
   save();
   $$('input[name="'+t.name+'"]',t.closest('.question')).forEach(r=>r.closest('.option').classList.toggle('selected',r.checked));
   const step=$('[data-jump-question="'+t.name+'"]');
   if(step){step.classList.add('question-filled');const q=passage().questions.find(q=>q.questionId===t.name);step.setAttribute('aria-label','第 '+q.originalQuestionNumber+' 题，已作答');}
   const s=$('.submit-row small');if(s)s.textContent=passage().questions.filter(q=>state.answers[q.questionId]).length+' / '+passage().questions.length+' 已作答 · 自动保存';
  }
  if(t.id==='rate'||t.id==='mini-rate'){await engine.setRate(+t.value);state.rate=engine.rate;save();updatePlayer();}
  if(t.id==='exam-filter')moveTo({view,f:{...filters(),exam:t.value}});
  if(t.id==='type-filter'){filterType=t.value;replaceRoute();render();}
  if(t.id==='status-filter'){filterStatus=t.value;replaceRoute();render();}
  if(t.id==='sort-filter'){sort=t.value;replaceRoute();render();}
  if(t.id==='auto-next')autoNext=t.checked;
  if(t.id==='seek'||t.id==='mini-seek'){
   if(!engine.queue.length&&view==='study')await playMode('full');
   const r=engine.queue[engine.index];
   if(r)await engine.seek(r.startTime+(r.endTime-r.startTime)*Number(t.value)/1000);
  }
  if(t.id==='json-import'&&t.files[0]){await importData(t.files[0]);t.value='';}
  if((t.id==='audio-import'||t.id==='folder-import')&&t.files.length){await importAudio([...t.files]);t.value='';}
  if(t.id==='backup-import'&&t.files[0]){const value=JSON.parse(await t.files[0].text());t.value='';await restoreBackup(value);}
 };work().catch(handleError);
});
document.addEventListener('input',e=>{
 if(e.target.id==='volume'){engine.setVolume(+e.target.value);state.volume=engine.volume;save();}
 if(e.target.id==='search'){query=e.target.value;replaceRoute();const list=filtered();$('#result-count').textContent='共 '+list.length+' 篇听力';$('#passage-results').innerHTML=list.length?'<div class="passage-grid">'+list.map(card).join('')+'</div>':empty();}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(inkMode)setInkMode(false);if(markMode){markMode=false;pendingMark=null;render();}setDrawer(false);return;}if($('#modal').open||$('#cloud-dialog').open||e.target.closest('input,textarea,select,button,a'))return;if(view!=='study'&&view!=='reserved')return;if(e.code==='Space'){e.preventDefault();act('play-toggle').catch(handleError);}if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();if(engine.queue.length)engine.seek(engine.position()+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?10:5)).catch(handleError);}if(e.key==='Enter'&&e.target.dataset.sentence)toggleSentencePlay(e.target.dataset.sentence).catch(handleError);});
$('#sidebar-backdrop')?.addEventListener('click',()=>setDrawer(false));
{let sx=0,sy=0;$('#sidebar').addEventListener('touchstart',e=>{const t=e.touches[0];if(t){sx=t.clientX;sy=t.clientY;}},{passive:true});$('#sidebar').addEventListener('touchend',e=>{const t=e.changedTouches[0];if(t&&t.clientX-sx<-50&&Math.abs(t.clientY-sy)<60)setDrawer(false);},{passive:true});}
$('#ink-toggle').addEventListener('click',()=>setInkMode(!inkMode));
$('#ink-width').addEventListener('change',e=>{state.penWidth=Number(e.target.value)||3.2;save();});
$('#ink-input').addEventListener('change',e=>{inkInput=e.target.value==='locked'?'locked':'pen';updateInkUI();notify(inkInput==='pen'?'笔写字，手指可以滚动和选题。':'页面已锁定；这时用笔或手指都可以写。');});
$('#ink-erase').addEventListener('click',()=>{inkErase=!inkErase;updateInkUI();});
$('#ink-undo').addEventListener('click',()=>{board.finish();const seen=inkEntries(),layer=board.options.layer();let ix=seen.length-1;while(ix>=0&&seen[ix].layer&&seen[ix].layer!==layer)ix--;if(ix<0)return;const next=seen.filter((_,i)=>i!==ix);state.inkNotes={...(state.inkNotes||{}),[currentId]:next};drawInk();save().catch(handleError);});
$('#ink-clear').addEventListener('click',()=>{if(!inkEntries().length||!confirm('清除本篇手写批注？'))return;state.inkNotes={...(state.inkNotes||{}),[currentId]:[]};drawInk();save().catch(handleError);});
document.addEventListener('contextmenu',e=>{if(e.target.closest('.word, #ink-canvas'))e.preventDefault();});
addEventListener('resize',updateStudyMini,{passive:true});
addEventListener('wheel',()=>lastManualScroll=Date.now(),{passive:true});addEventListener('touchmove',()=>lastManualScroll=Date.now(),{passive:true});
addEventListener('scroll',()=>{if(navReady&&!restoringScroll&&!navFrame)navFrame=requestAnimationFrame(()=>{navFrame=0;replaceRoute();updateStudyMini();});},{passive:true});
addEventListener('popstate',e=>{if(!navReady)return;if(navFrame){cancelAnimationFrame(navFrame);navFrame=0;}if($('#modal').open)$('#modal').close();if(e.state?.cet6)applyRoute(e.state.r,Math.max(0,Number(e.state.y)||0));else{const r=parseHash();if(r){history.replaceState({cet6:1,depth:0,r,y:0},'',routeHash(r));applyRoute(r);}}});
addEventListener('beforeunload',()=>{save();});
setInterval(()=>{if(engine.playing&&document.visibilityState==='visible'){state.studySeconds++;if(++sessionTick%15===0)save();}},1000);
function gCloudAttach(){
 $('#cloud-button').disabled=false;
 window.CETCloud.attach(progressStore,force=>{
  if(!force&&(view==='study'||view==='reserved'||$('#modal').open||document.activeElement?.matches('input,textarea,select')))return;
  render();
 });
}
async function ensureCatalog(){
 if(tryAssembleShards()?.passages?.length){db=window.CET_DATA;return;}
 if(idb){
  try{const cached=await get('kv','bundled-catalog-v4');if(cached?.passages?.length&&!C.validate(cached).length){window.CET_DATA=db=cached;return;}}catch{}
 }
 window.CET_SHARDS=window.CET_SHARDS||{};
 let lastErr;
 for(let k=0;k<SHARD_COUNT;k++){
  if(Array.isArray(window.CET_SHARDS[k]?.passages)&&(k>0||Array.isArray(window.CET_SHARDS[0]?.exams)))continue;
  let ok=false;
  for(let i=0;i<3&&!ok;i++){
   try{
    const r=await fetch('data/catalog-s'+k+'.json?v=7');
    if(!r.ok)throw Error('HTTP '+r.status);
    window.CET_SHARDS[k]=await r.json();
    ok=true;
   }catch(e){lastErr=e;await new Promise(res=>setTimeout(res,350*(i+1)));}
  }
 }
 if(tryAssembleShards()?.passages?.length&&!C.validate(window.CET_DATA).length){
  db=window.CET_DATA;
  if(idb)put('kv','bundled-catalog-v4',db).catch(()=>{});
  return;
 }
 throw Error('题库加载中断（'+(lastErr?.message||'网络波动')+'），请点击刷新重试');
}
async function init(){try{idb=await openDB();}catch(e){notify('浏览器持久存储不可用：'+e.message);}await ensureCatalog();if(idb&&window.CET_DATA?.passages?.length){get('kv','bundled-catalog-v4').then(c=>{if(!c)return put('kv','bundled-catalog-v4',window.CET_DATA);}).catch(()=>{});}const errors=C.validate(db);if(errors.length)throw Error('内置数据未通过校验：'+errors.join('；'));if(idb){try{const catalog=await get('kv','catalog');if(catalog&&!await get('kv','pre-v6-catalog'))await put('kv','pre-v6-catalog',catalog);db=C.mergeCatalog(db,catalog);const saved=await get('kv','state');if(saved){state={...defaults,...C.mergeLearningStates(state,saved)};}if(!await get('kv','pre-v6-state'))await put('kv','pre-v6-state',state);if(!await get('kv','pre-v5-state'))await put('kv','pre-v5-state',state);storedPaths=new Set([...(await keys('files')),...Object.keys(window.CET_EMBEDDED_AUDIO||{})]);reservedFiles=await get('kv','reservedFiles')||[];hasLegacyRecordings=(await keys('recordings')).length>0;}catch(e){notify('读取本地记录异常：'+e.message);}}if(!currentId||!resources().some(p=>p.passageId===currentId))currentId=state.lastPassage&&resources().some(p=>p.passageId===state.lastPassage)?state.lastPassage:resources()[0]?.passageId;if(!window.CET_EMBEDDED_AUDIO&&'serviceWorker'in navigator&&location.protocol!=='file:'){navigator.serviceWorker.register('sw.js?v=7').catch(e=>console.info('离线外壳注册失败',e.message));}if(idb){progressStore=new CETProgress.Store(idb,()=>state,s=>{state={...defaults,...s};updateCounts();drawInk();},handleError);await progressStore.init(state);if(resources().some(p=>p.passageId===state.lastPassage))currentId=state.lastPassage;}engine.rate=state.rate;engine.volume=state.volume;save();initNavigation();if(progressStore){gCloudAttach();}}
init().then(()=>{window.CET_APP_READY=true;}).catch(e=>{$('#main').innerHTML=empty('初始化失败：'+esc(e.message));handleError(e);});
