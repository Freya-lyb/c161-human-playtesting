export const FIELDS = ['schema_version','data_kind','study_id','assignment_hash','participant_id','trial_id','attempt_id','game','version_code','condition_id',
  'global_order','game_order','version_order','first_version_code','device_type','control_method','viewport_width','viewport_height','game_viewport_width','game_viewport_height',
  'start_utc','end_utc','duration_seconds','status','stop_reason','observed_stop_reason','stop_verification','action_count','action_count_method',
  'engagement','functionality','willingness_to_continue','total_score','engagement_reason','functionality_reason','willingness_to_continue_reason','played_confirmation','prior_attempts_json','protocol_deviation','notes'];
export const METRICS = ['engagement','functionality','willingness_to_continue'];
export function participantId(value) {
  const id=String(value).trim().toUpperCase();
  if(!/^P0[1-6]$/.test(id))throw new Error('请输入分配给你的 P01–P06，不能使用别人的 ID。');
  return id;
}
export function checkRatings(value) {
  for(const metric of METRICS) {
    if(!Number.isInteger(Number(value[metric]))||Number(value[metric])<1||Number(value[metric])>10)throw new Error('三个评分都必须为 1–10 的整数。');
    if(!String(value[metric+'_reason']??'').trim()||String(value[metric+'_reason']).length>1000)throw new Error('请为每个评分写一句理由（最多 1000 字）。');
  }
}
export function currentCondition(state, schedule) {
  const done=new Set(state.records.filter(r=>r.status==='completed').map(r=>r.condition_id));
  return schedule.find(row=>!done.has(row.condition_id))??null;
}
export function addRating(state, active, values) {
  if(!active?.end_utc||!active.action_count||values.played_confirmation!==true)throw new Error('请实际操作游戏并确认试玩后再评分；无法操作请报告技术问题。');
  checkRatings(values);
  if(state.records.some(r=>r.status==='completed'&&r.condition_id===active.condition_id))throw new Error('这个条件已经评分，不会覆盖旧数据。');
  const prior=state.records.filter(r=>r.condition_id===active.condition_id&&r.status!=='completed');
  const row={...active,...values,status:'completed',prior_attempts_json:JSON.stringify(prior),protocol_deviation:Boolean(active.protocol_deviation||values.protocol_deviation||prior.length),total_score:METRICS.reduce((n,k)=>n+Number(values[k]),0)};
  for(const k of METRICS) {row[k]=Number(row[k]);row[k+'_reason']=String(row[k+'_reason']).trim();}
  state.records.push(row);state.active=null;return row;
}
export function interrupted(state, now, reason='interrupted') {
  if(!state.active)return false;
  state.records.push({...state.active,status:'interrupted',stop_reason:reason,end_utc:now,
    duration_seconds:Math.max(0,(Date.parse(now)-Date.parse(state.active.start_utc))/1000),
    engagement:'',functionality:'',willingness_to_continue:'',total_score:'',
    protocol_deviation:true,notes:reason==='interrupted'?'页面关闭或刷新导致本次未完成；保留此 Attempt，重试不会继承旧棋盘。':'本次因加载、技术问题或未操作而停止；未填写评分，保留 Attempt。'});
  state.active=null;return true;
}
export function csv(rows) {
  const cell=value=>{
    let text=value===undefined||value===null?'':String(value);
    // Literal prefix prevents spreadsheet formula execution in participant free text.
    if(/^\s*[=+@-]/.test(text))text="'"+text;
    return /[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
  };
  return '\ufeff'+[FIELDS.join(','),...rows.map(r=>FIELDS.map(k=>cell(r[k])).join(','))].join('\r\n')+'\r\n';
}
