import {FIELDS,METRICS,participantId,currentCondition,addRating,interrupted,csv} from './core.mjs';
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search),preview=params.get('preview')==='1',qa=params.get('qa')==='1';
let config;
try{config=await fetch('schedule.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('Schedule 加载失败，请刷新。');return r.json();});}
catch(err){$('error').hidden=false;$('error').textContent='研究顺序文件未能加载。请刷新或联系组织者；当前不会开始试玩。';$('login-form').querySelector('button').disabled=true;throw err;}
const tab=crypto.randomUUID(),leaseKey=qa?'c161-qa-active-tab':'c161-human-active-tab';
let state,pid,schedule,frame,clock,loaded=false,loadCount=0,fatalStorage=false,lastPersist=0,revision=0;
const now=()=>new Date().toISOString(),stateKey=()=>`${qa?'c161-qa':'c161-human'}:${config.study_id}:${pid}`;
function error(e){$('error').textContent=String(e.message??e);$('error').hidden=false;}
function hideError(){$('error').hidden=true;}
function save(){
  if(preview)return;
  if(fatalStorage)return;
  try{
    const stored=JSON.parse(localStorage.getItem(stateKey())||'null');
    if(Number(stored?.revision??0)!==revision)throw new Error('Concurrent update');
    state.revision=revision+1;localStorage.setItem(stateKey(),JSON.stringify(state));revision++;lastPersist=Date.now();
  }catch(e){fatalStorage=true;error('本地保存失败或另一标签页已更新记录。请立即下载当前 CSV 备份，再联系组织者；当前不会继续新试玩。');}
}
function lease(){try{return JSON.parse(localStorage.getItem(leaseKey)||'null');}catch{return null;}}
function claim(){
  if(preview)return;
  const old=lease();if(old&&old.tab!==tab&&old.until>Date.now())throw new Error('此浏览器的另一标签页正在试玩。请关闭其他页，等待 25 秒后重试。');
  localStorage.setItem(leaseKey,JSON.stringify({tab,until:Date.now()+25000}));
}
function release(){if(!preview&&lease()?.tab===tab)localStorage.removeItem(leaseKey);}
async function clearGame(game){
  for(const key of config.games[game].storage_keys){localStorage.removeItem(key);sessionStorage.removeItem(key);}
  // Never clear all origin storage or unrelated Pages projects / Werewolf state.
  const owned=new URL('games/',location.href).href;
  if('serviceWorker' in navigator)for(const worker of await navigator.serviceWorker.getRegistrations())if(worker.scope.startsWith(owned))await worker.unregister();
  if('caches' in window)for(const key of await caches.keys()) {
    const cache=await caches.open(key);
    for(const request of await cache.keys())if(request.url.startsWith(owned))await cache.delete(request);
  }
  if(config.games[game].storage_keys.some(k=>localStorage.getItem(k)!==null))throw new Error('游戏存档清理失败，请联系组织者。');
}
function completed(){return state.records.filter(r=>r.status==='completed').length;}
function render(){
  $('login-panel').hidden=true;$('study-panel').hidden=false;
  const current=state.active??currentCondition(state,schedule)??schedule.at(-1);
  $('progress').textContent=`${preview?'Preview':qa?'QA '+pid:pid} · Game ${current.game_order} of 4 · Version ${current.version_order} of 2 · Completed ${completed()} / 8`;
  $('export').disabled=preview||completed()===0;
  $('schedule').replaceChildren(...schedule.map(row=>{const li=document.createElement('li');li.textContent=`${row.global_order}. ${config.games[row.game].name} · Version ${row.version_code}${state.records.some(r=>r.status==='completed'&&r.condition_id===row.condition_id)?' — 已记录':''}`;return li;}));
  const active=state.active,next=currentCondition(state,schedule);
  $('ready').hidden=Boolean(active)||!next;$('complete').hidden=Boolean(next)||Boolean(active);
  $('playing').hidden=!active||Boolean(active.end_utc);$('rating-panel').hidden=!active||!active.end_utc;
  $('start').disabled=fatalStorage;
  $('rating-form').querySelector('button[type=submit]').disabled=fatalStorage;
  if(next){$('next-title').textContent=`第 ${next.global_order} / 8 项 · ${config.games[next.game].name} · Version ${next.version_code}`;$('instructions').textContent=config.games[next.game].instructions;}
  if(active?.end_utc)showRatings();
}
function showRatings(){
  const active=state.active,form=$('rating-form');
  $('stop-summary').textContent=`${config.games[active.game].name} · Version ${active.version_code}，${Math.round(active.duration_seconds)} 秒，记录 ${active.action_count} 次输入（${active.action_count_method}）。`;
  for(const key of [...METRICS,...METRICS.map(m=>m+'_reason'),'stop_reason','notes'])form.elements[key].value=active.draft?.[key]??(key==='stop_reason'?active.stop_reason:key==='notes'?active.notes:'');
  form.elements.protocol_deviation.checked=active.protocol_deviation||Boolean(active.draft?.protocol_deviation);
  form.elements.played_confirmation.checked=Boolean(active.draft?.played_confirmation);
}
function closeGame(){clearInterval(clock);frame?.remove();frame=null;loaded=false;}
function finish(reason){
  if(!state?.active||state.active.end_utc)return;
  if(!loaded||state.active.action_count<1){
    interrupted(state,now(),reason==='participant_stopped'?'technical_issue':reason);closeGame();save();release();render();error('No game input was recorded. This is an incomplete attempt, not a rating. Please retry or contact the organizer. 尚未记录实际操作，本次不评分。');return;
  }
  state.active.end_utc=now();state.active.duration_seconds=(Date.now()-Date.parse(state.active.start_utc))/1000;
  state.active.stop_reason=reason;
  closeGame();
  save();render();
}
function count(method){
  if(!loaded||!state.active||state.active.end_utc)return;
  state.active.action_count++;state.active.action_count_method=method;
  $('finish').disabled=false;
  // Dispatch observation must not cancel the last game input before its native handler runs.
  setTimeout(()=>{if(state.active&&!state.active.end_utc&&state.active.action_count>=config.games[state.active.game].max_actions)finish('action_cap');},0);
}
function observe(win,game){
  let clicks=0,touchStart=null,lastTouch=0;
  const doc=win.document;
  win.addEventListener('keydown',e=>{
    if(['2048','sokoban'].includes(game)&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)&&!e.altKey&&!e.ctrlKey&&!e.metaKey)count('keyboard_direction_inputs');
  },true);
  doc.addEventListener('click',e=>{
    const path=e.composedPath();
    if(game==='water-sort'&&path.some(n=>n.classList?.contains('tube'))) {if(++clicks%2===0)count('paired_tube_click_estimate');}
    if(game==='gem-match'&&path.some(n=>n.id==='game')){if(++clicks%2===0)count('paired_gem_click_estimate');}
    if(game==='sokoban'&&Date.now()-lastTouch>600&&path.some(n=>n.classList?.contains('board')))count('board_tap_estimate');
  },true);
  doc.addEventListener('touchstart',e=>{
    if(game==='2048'&&e.composedPath().some(n=>n.classList?.contains('game-container'))&&e.touches.length===1)touchStart={x:e.touches[0].clientX,y:e.touches[0].clientY};
  },{capture:true,passive:true});
  doc.addEventListener('touchend',e=>{
    if(game==='sokoban'&&e.composedPath().some(n=>n.classList?.contains('board'))){lastTouch=Date.now();count('board_touch_estimate');}
    if(game==='2048'&&touchStart&&e.changedTouches.length){const p=e.changedTouches[0];if(Math.max(Math.abs(p.clientX-touchStart.x),Math.abs(p.clientY-touchStart.y))>25)count('swipe_direction_inputs');touchStart=null;}
  },{capture:true,passive:true});
  win.addEventListener('error',()=>{if(state.active){state.active.protocol_deviation=true;state.active.notes='浏览器记录到游戏脚本错误，请在补充说明中描述实际问题。';}},true);
}
function poll(){
  if(!state?.active||state.active.end_utc)return;
  const active=state.active,budget=config.games[active.game];
  if(!preview){try{const lock=lease();if(lock&&lock.tab!==tab&&lock.until>Date.now())throw new Error('检测到另一个活动标签页。');claim();}catch(err){active.protocol_deviation=true;finish('technical_issue');error(err);return;}}
  const left=Math.max(0,budget.max_seconds-(Date.now()-Date.parse(active.start_utc))/1000);
  $('timer').textContent=`剩余 ${Math.floor(left/60)}:${String(Math.floor(left%60)).padStart(2,'0')} · 输入 ${active.action_count}/${budget.max_actions}`;
  if(!left){finish('time_cap');return;}
  if(Date.now()-lastPersist>5000)save();
  if(!loaded||!frame)return;
  try {
    const doc=frame.contentDocument;
    if(active.game==='gem-match'&&doc.querySelector('#moves')?.textContent.trim()==='0'&&/out of moves/i.test(doc.querySelector('#message')?.textContent||''))finish('out_of_moves');
    if(active.game==='water-sort'){
      const level=Number(doc.querySelector('#hud-level')?.textContent),overlay=doc.querySelector('#over-overlay');
      if(level===2&&overlay&&!overlay.classList.contains('hidden'))finish('goal_completed');
      if(level>2){active.protocol_deviation=true;finish('participant_stopped');}
    }
    if(active.game==='2048'&&doc.querySelector('.game-message.game-over,.game-message.game-won'))finish('game_over');
    if(active.game==='sokoban'){
      if(doc.querySelector('#level-complete-dialog[open]'))finish('goal_completed');
      else if(!frame.contentWindow.location.hash.includes('collection=LearningSokoban;level=1')){active.protocol_deviation=true;finish('participant_stopped');}
    }
  }catch{active.protocol_deviation=true;finish('technical_issue');}
}
$('login-form').addEventListener('submit',e=>{
  e.preventDefault();hideError();
  try {
    pid=participantId($('participant').value);schedule=config.participants[pid];
    if(!preview){localStorage.setItem('c161-storage-probe','ok');localStorage.removeItem('c161-storage-probe');claim();}
    state=preview?null:JSON.parse(localStorage.getItem(stateKey())||'null');
    if(state&&state.assignment_hash!==config.assignment_hash)throw new Error('已保存数据属于另一个 Assignment 版本。请保留数据并联系组织者，不要继续。');
    state??={schema_version:2,data_kind:qa?'engineering_qa':preview?'preview':'human',study_id:config.study_id,assignment_hash:config.assignment_hash,records:[],active:null,revision:0};
    revision=Number(state.revision??0);
    if(state.records.length&&state.schema_version!==2)throw new Error('此浏览器有旧格式记录，请联系组织者保留备份，不要覆盖。');
    state.schema_version=2;state.data_kind=qa?'engineering_qa':preview?'preview':'human';
    state.device_type=$('device').value;state.control_method=$('control').value;
    if(state.active&&!state.active.end_utc)interrupted(state,now());
    save();render();
  }catch(err){release();error(err);}
});
$('start').addEventListener('click',async()=>{
  hideError();$('start').disabled=true;
  try {
    if(state.active||fatalStorage)return;
    claim();const row=currentCondition(state,schedule);if(!row)return;
    await clearGame(row.game);
    const alias=preview?'PREVIEW':qa?'QA-'+pid:pid;
    state.active={...row,schema_version:2,data_kind:state.data_kind,study_id:config.study_id,assignment_hash:config.assignment_hash,participant_id:alias,
      trial_id:`${alias}-${row.global_order}`,attempt_id:crypto.randomUUID(),
      device_type:state.device_type,control_method:state.control_method,viewport_width:innerWidth,viewport_height:innerHeight,
      start_utc:now(),end_utc:null,status:'playing',action_count:0,action_count_method:'no_input_observed',protocol_deviation:false,notes:''};
    loadCount=0;loaded=false;save();render();
    $('playing-title').textContent=`${config.games[row.game].name} · Version ${row.version_code}`;
    frame=document.createElement('iframe');frame.title=$('playing-title').textContent;frame.referrerPolicy='no-referrer';
    frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-modals allow-downloads');
    frame.addEventListener('load',()=>{
      try {
        const expected=new URL(row.entry,location.href),actual=new URL(frame.contentWindow.location.href);
        if(actual.origin!==expected.origin||actual.pathname!==expected.pathname){state.active.protocol_deviation=true;finish('technical_issue');return;}
        if(++loadCount>1)state.active.protocol_deviation=true;
        state.active.game_viewport_width=frame.contentWindow.innerWidth;state.active.game_viewport_height=frame.contentWindow.innerHeight;
        save();
        observe(frame.contentWindow,row.game);loaded=true;frame.focus();
      }catch(err){finish('technical_issue');error('游戏未能在试玩框中打开，请记录技术问题。');}
    });
    frame.src=new URL(row.entry,location.href).href;$('game-host').replaceChildren(frame);
    $('finish').disabled=true;clock=setInterval(poll,500);poll();
  }catch(err){release();error(err);render();}
});
$('finish').addEventListener('click',()=>{poll();if(state.active&&!state.active.end_utc)finish('participant_stopped');});
$('report-problem').addEventListener('click',()=>{if(state.active)state.active.protocol_deviation=true;finish('technical_issue');});
$('rating-form').addEventListener('input',()=>{
  if(!state?.active)return;
  const values=Object.fromEntries(new FormData($('rating-form')));values.protocol_deviation=$('rating-form').elements.protocol_deviation.checked;values.played_confirmation=$('rating-form').elements.played_confirmation.checked;
  state.active.draft=values;save();
});
$('rating-form').addEventListener('submit',e=>{
  e.preventDefault();hideError();
  try {
    const values=Object.fromEntries(new FormData(e.currentTarget));
    values.protocol_deviation=Boolean(state.active.protocol_deviation||e.currentTarget.elements.protocol_deviation.checked);
    values.played_confirmation=e.currentTarget.elements.played_confirmation.checked;
    if(!values.stop_reason)throw new Error('请选择停止原因。');
    if(state.active.stop_reason==='time_cap'||state.active.stop_reason==='action_cap')values.stop_reason=state.active.stop_reason;
    values.observed_stop_reason=state.active.stop_reason;
    values.stop_verification=['time_cap','action_cap'].includes(state.active.stop_reason)?'controller_cap':
      ['goal_completed','out_of_moves','game_over'].includes(state.active.stop_reason)?'dom_observed':'participant_confirmation';
    if(values.stop_reason!==state.active.stop_reason)values.protocol_deviation=true;
    addRating(state,state.active,values);save();release();e.currentTarget.reset();render();scrollTo({top:0,behavior:'smooth'});
    if(completed()===8)download();
  }catch(err){error(err);}
});
function download(){
  if(preview||!state||!completed())return;
  const rows=state.records.filter(r=>r.status==='completed');
  const blob=new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=`${qa?'QA-':''}${config.study_id}-${pid}${rows.length===8?'':'-partial'}.csv`;a.hidden=true;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
$('export').addEventListener('click',download);$('download-complete').addEventListener('click',download);
for(const m of METRICS){const el=$('rating-form').elements[m];el.add(new Option('Select / 请选择',''));for(let i=1;i<=10;i++)el.add(new Option(String(i),String(i)));}
$('preview-note').hidden=!preview&&!qa;
if(qa)$('preview-note').textContent='ENGINEERING QA ONLY：测试保存 / 下载，使用 QA 专属存储及 QA 文件名。不是 Human Results，合并工具会拒绝这些文件。';
window.addEventListener('beforeunload',()=>{if(state)save();release();});
window.addEventListener('pagehide',()=>{if(state){if(state.active&&!state.active.end_utc)interrupted(state,now());closeGame();save();}release();});
window.addEventListener('pageshow',event=>{if(event.persisted&&state)render();});
