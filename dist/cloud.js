(function(g){
'use strict';
const $=id=>document.getElementById(id);
async function api(route,body){
 const r=await fetch('/api/'+route,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(20_000)});
 const value=await r.json();
 if(!r.ok){const e=Error(value.error||'云端请求失败');e.status=r.status;throw e;}
 return value;
}
function attach(store,changed){
 const dialog=$('cloud-dialog'),form=$('cloud-auth'),status=$('cloud-status'),button=$('cloud-button'),sideBtn=$('side-cloud-button'),skipBtn=$('cloud-skip'),invite=$('cloud-invite'),sideNote=document.querySelector('.side-bottom span:last-child');
 let user=null,running=null,authenticating=false,registration=false,inviteRequired=false,last=null,inBackoff=0,prompted=false;
 function closeDrawer(){$('sidebar')?.classList.remove('open');const bg=$('sidebar-backdrop');if(bg)bg.hidden=true;document.body.classList.remove('drawer-open');}
 function toast(msg){const t=$('toast');if(!t)return;t.textContent=msg;t.hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>{t.hidden=true;},3200);}
 function show(message){status.textContent=message;button.title=message;}
 function controls(meta){
  form.hidden=!!user;$('cloud-register').hidden=!registration;invite.hidden=!registration||!inviteRequired;
  $('cloud-code').required=!!registration&&inviteRequired;
  $('cloud-user').textContent=user?'当前已记住账号：@'+user.username+'（此设备 1 年内免重复登录，其他账号独立隔离）':'';
  $('cloud-enable').hidden=!user||!!meta;
  $('cloud-sync-now').hidden=!user||meta?.owner!==user.id;
  $('cloud-logout').hidden=!user;
  button.textContent=user?'👤 '+user.username:'登录 / 注册';
  button.classList.toggle('logged-in',!!user);
  if(sideBtn){
   sideBtn.textContent=user?'👤 @'+user.username+' · 已同步':'👤 点击登录 / 注册云同步';
   sideBtn.classList.toggle('logged-in',!!user);
  }
  if(sideNote)sideNote.textContent=user?'已登录 @'+user.username+' · 自动云同步':'未登录 · 记录暂存此设备';
 }
 async function align(){
  const meta=await store.cloudMeta();controls(meta);
  if(!user)show('登录后此设备会自动记住你的账号，下次打开直接进入；退出后自动隔离本机记录，方便分享给同学。');
  else if(!meta)show('正在开启自动云同步…');
  else show(meta.outbox.length?'有 '+meta.outbox.length+' 项等待同步…':(last?'已自动同步（'+last.toLocaleTimeString()+'）':'已连接云端，实时自动同步中'));
  return meta;
 }
 async function discover(){
  try{
   const r=await api('me');user=r.user;registration=r.registration;inviteRequired=!!r.inviteRequired;
   if(user&&store.switchAccount){if(await store.switchAccount(user.id))changed(true);}
   await align();
   if(!user&&registration&&!prompted&&sessionStorage.getItem('cet6-skip-login')!=='1'){
    prompted=true;closeDrawer();if(!dialog.open)dialog.showModal();
   }
  }catch(e){await align();show(!navigator.onLine?'当前离线，学习继续保存在此设备。':e.message);}
 }
 async function run(force=false){
  if(running||(!force&&Date.now()<inBackoff))return running;
  const task=async()=>{
   const who=user?.id;if(!who)return;
   try{
    await store.save();
    for(let n=0;n<6&&user?.id===who;n++){
     const meta=await store.cloudMeta();if(!meta||meta.owner!==who)break;
     const ops=meta.outbox.slice(0,30);
     while(ops.length>1&&JSON.stringify(ops).length>420_000)ops.pop();
     const reply=await api('sync',{owner:who,revision:meta.revision,ops});
     if(await store.acceptCloud(reply))changed();
     last=new Date();inBackoff=0;
     if(!ops.length||ops.length===meta.outbox.length)break;
    }
    await align();
   }catch(e){
    inBackoff=Date.now()+30_000;
    if(e.status===401){user=null;await align();}
    show(!navigator.onLine?'已保存到本机。联网后会自动重试。':e.message+' 待同步改动仍保留在本机。');
   }
  };
  running=(navigator.locks?navigator.locks.request('cet6-cloud-sync',task):task()).finally(()=>{running=null;});return running;
 }
 async function openDialog(){
  closeDrawer();if(!dialog.open)dialog.showModal();
  await discover();if(user)await run(true);
 }
 button.addEventListener('click',openDialog);
 sideBtn?.addEventListener('click',openDialog);
 skipBtn?.addEventListener('click',()=>{try{sessionStorage.setItem('cet6-skip-login','1');}catch{}dialog.close();});
 $('cloud-close').addEventListener('click',()=>{try{sessionStorage.setItem('cet6-skip-login','1');}catch{}dialog.close();});
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(authenticating)return;authenticating=true;
  const isNew=e.submitter?.id==='cloud-register';
  const data={username:$('cloud-name').value.trim(),password:$('cloud-password').value};
  if(isNew&&inviteRequired)data.invite=$('cloud-code').value.trim();
  try{
   const r=await api(isNew?'register':'login',data);user=r.user;form.reset();
   if(store.switchAccount)await store.switchAccount(user.id);else await store.enableCloud(user.id);
   changed(true);await align();await run(true);
   if(dialog.open)dialog.close();
   toast((isNew?'注册成功，已自动登录 @':'欢迎回来，@')+user.username+'（此设备已记住）');
  }catch(err){show(err.message);}finally{authenticating=false;}
 });
 $('cloud-enable').addEventListener('click',async()=>{
  if(!user)return;
  try{if(store.switchAccount)await store.switchAccount(user.id);else await store.enableCloud(user.id);changed(true);await run(true);}catch(e){show(e.message);}
 });
 $('cloud-sync-now').addEventListener('click',async()=>{await discover();await run(true);});
 $('cloud-logout').addEventListener('click',async()=>{
  try{
   await running;await api('logout',{});user=null;last=null;
   if(store.switchAccount){await store.switchAccount(null);changed(true);}
   await align();toast('已退出当前账号，本机画面已隔离清空');
  }catch(e){show(e.message);}
 });
 addEventListener('online',async()=>{await discover();await run(true);});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)run();});
 setInterval(()=>{if(!document.hidden&&navigator.onLine)run();},12_000);
 discover().then(()=>run()).catch(e=>show(e.message));
}
g.CETCloud={attach};
})(window);
