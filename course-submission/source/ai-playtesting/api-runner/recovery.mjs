// Controller-only recovery: never pass these records or other trials' ratings into an evaluator context.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fail, sha, save, utc, validRatings } from './guard.mjs';

const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
export function loadRecords(directory) {
  return fs.readdirSync(directory,{withFileTypes:true}).filter(e=>e.isDirectory())
    .map(e=>path.join(directory,e.name,'record.json')).filter(fs.existsSync).map(file=>({file,...read(file)}));
}
export function nextAttempt(rows, records, position) {
  const row=rows[position], attempts=records.filter(r=>r.neutral_version_id===row.neutral_version_id);
  const valid=attempts.filter(r=>r.valid && r.counts_toward_formal_40);
  if(valid.length>1) fail('DUPLICATE_VALID_SLOT_STOP');
  if(valid.length===1) return {skip:true,record:valid[0]};
  if(attempts.some(r=>!['failed','invalid_insufficient_full_exposure'].includes(r.status))) fail('UNFINISHED_ATTEMPT_REQUIRES_RECONCILIATION');
  const numbers=attempts.map(r=>Number(r.trial_id.match(/-a(\d+)$/)?.[1]));
  if(numbers.some(n=>!Number.isSafeInteger(n)||n<1)) fail('INVALID_ATTEMPT_NUMBER');
  const number=Math.max(0,...numbers)+1;
  if(number>2) fail('RETRY_LIMIT_REACHED_STOP');
  return {skip:false,number};
}
function evidenceFiles(directory,state) {
  const paths=[...fs.readdirSync(state).filter(f=>['active-run.json','connection-pass.json','staged-schedule.json','teacher-budget-ledger.json'].includes(f)).map(f=>path.join(state,f))];
  const walk=dir=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})) {
    const file=path.join(dir,e.name);if(e.isDirectory()) walk(file);else paths.push(file);
  }};
  walk(directory);
  return Object.fromEntries(paths.sort().map(file=>[file,sha(fs.readFileSync(file))]));
}
export function inspectRun(root) {
  const state=path.join(root,'data/ai/teacher-api-state');
  const directory=read(path.join(state,'active-run.json')).run_directory;
  const formal=path.resolve(root,'data/ai/formal')+path.sep;
  if(!path.resolve(directory).startsWith(formal)) fail('ACTIVE_RUN_OUTSIDE_FORMAL_DIRECTORY');
  const rows=read(path.join(directory,'controller-mapping.json')).rows;
  const staged=read(path.join(state,'staged-schedule.json')).rows;
  if(sha(JSON.stringify(rows))!==sha(JSON.stringify(staged))) fail('RUN_SCHEDULE_MISMATCH');
  if(rows.length!==40 || new Set(rows.map(r=>r.neutral_version_id)).size!==40) fail('INVALID_LOCKED_SCHEDULE');
  const records=loadRecords(directory),ledger=read(path.join(state,'teacher-budget-ledger.json'));
  if(ledger.entries.some(e=>e.status!=='settled')) fail('UNRECONCILED_API_REQUEST_STOP');
  const receiptFiles=[];
  for(const directoryRoot of [path.join(root,'data/ai/api-preflight'),directory]) {
    const walk=dir=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})) {
      const file=path.join(dir,e.name);if(e.isDirectory())walk(file);
      else if(/^api-.*\.json$/.test(e.name)&&!e.name.endsWith('-error.json'))receiptFiles.push(file);
    }};walk(directoryRoot);
  }
  const receipts=new Map();
  for(const file of receiptFiles){const receipt=read(file);if(receipts.has(receipt.id)) fail('DUPLICATE_API_RECEIPT');receipts.set(receipt.id,{file,...receipt});}
  const used=new Set();let input=0,output=0,cached=0,cacheWrite=0,cost=0;
  for(const entry of ledger.entries) {
    const r=receipts.get(entry.response_id);
    if(!r||used.has(entry.response_id)||r.model!==entry.model||sha(JSON.stringify(r.usage))!==sha(JSON.stringify(entry.usage)))fail('LEDGER_RECEIPT_MISMATCH');
    used.add(entry.response_id);
    if(!Number.isSafeInteger(entry.actual)||entry.actual<0)fail('INVALID_LEDGER_COST');
    input+=r.usage.input_tokens;output+=r.usage.output_tokens;
    cached+=r.usage.input_tokens_details?.cached_tokens??0;cacheWrite+=r.usage.input_tokens_details?.cache_write_tokens??0;
    cost+=entry.actual;
  }
  if(receipts.size!==used.size)fail('API_RECEIPT_NOT_IN_LEDGER');
  for(const record of records) {
    if(!rows.some(r=>r.neutral_version_id===record.neutral_version_id&&r.game_id===record.game_id))fail('UNKNOWN_TRIAL_SLOT');
    for(const frame of record.screenshots) if(sha(fs.readFileSync(path.join(path.dirname(record.file),frame.file)))!==frame.sha256)fail('SCREENSHOT_HASH_MISMATCH');
    for(const r of record.api_receipts) {
      const receipt=receipts.get(r.response_id);
      if(!used.has(r.response_id)||!receipt.purpose.startsWith(record.trial_id+':')||receipt.model!==r.model||sha(JSON.stringify(receipt.usage))!==sha(JSON.stringify(r.usage)))fail('TRIAL_RECEIPT_NOT_IN_LEDGER');
    }
    if(record.valid) {
      if(record.status!=='completed'||!record.counts_toward_formal_40||!validRatings(record.ratings)||!record.browser_context?.actual_context_id||!record.api_receipts.length)fail('INCOMPLETE_VALID_RECORD');
      if(!record.events.some(e=>e.api_response_id&&e.execution?.budget_units===1))fail('VALID_RECORD_WITHOUT_API_GAMEPLAY');
      if(record.game_id==='gem-match'&&!record.full_round_observed)fail('INCOMPLETE_GEM_ROUND');
      const ratingReceipts=record.api_receipts.map(r=>receipts.get(r.response_id)).filter(r=>r.purpose===record.trial_id+':ratings');
      if(ratingReceipts.length!==1)fail('RATING_RECEIPT_REQUIRED');
      const text=ratingReceipts[0].output.filter(o=>o.type==='message').flatMap(o=>o.content).filter(c=>c.type==='output_text').map(c=>c.text).join('');
      if(sha(JSON.stringify(JSON.parse(text)))!==sha(JSON.stringify(record.ratings)))fail('RATINGS_DO_NOT_MATCH_API_RECEIPT');
    } else if(record.counts_toward_formal_40)fail('INVALID_RECORD_COUNTED');
  }
  const valid=records.filter(r=>r.valid&&r.counts_toward_formal_40);
  const contexts=records.map(r=>r.browser_context?.actual_context_id).filter(Boolean);
  if(new Set(contexts).size!==contexts.length) fail('REUSED_VALID_CONTEXT');
  const llmContexts=records.map(r=>r.llm_context_id).filter(Boolean);
  if(new Set(llmContexts).size!==llmContexts.length)fail('REUSED_LLM_CONTEXT');
  const completed=[],pending=[];let gap=false;
  for(const [i,row] of rows.entries()) {
    const attempt=nextAttempt(rows,records,i);
    if(attempt.skip){if(gap)fail('NONPREFIX_COMPLETED_SLOTS_REQUIRE_REVIEW');completed.push(attempt.record);}
    else {gap=true;pending.push({neutral_version_id:row.neutral_version_id,next_attempt:attempt.number});}
  }
  return {directory,rows,records,completed,pending,source_hashes:evidenceFiles(directory,state),
    usage:{generation_responses:used.size,input_tokens:input,output_tokens:output,total_tokens:input+output,cached_input_tokens:cached,cache_write_tokens:cacheWrite},
    historical_estimated_cost_microusd:cost,actual_billed_cost_usd:null,
    estimate_limitation:'Historical runner estimate is not an invoice; full-price cached input and cache-write premiums may differ from actual billing',
    failed_attempts:records.filter(r=>!r.valid).map(r=>({trial_id:r.trial_id,status:r.status,
      confirmed_gameplay_actions:r.events.filter(e=>e.execution?.budget_units===1).length,
      unconfirmed_actions:r.events.filter(e=>e.api_response_id&&!e.execution).length,ratings:r.ratings,errors:r.errors}))};
}
export function reconcile(root,secret) {
  const inspected=inspectRun(root);
  const report={utc:utc(),id:crypto.randomUUID(),run_directory:inspected.directory,
    source_hashes:inspected.source_hashes,valid_trials:inspected.completed.length,pending_slots:inspected.pending,
    usage:inspected.usage,historical_estimated_cost_usd:inspected.historical_estimated_cost_microusd/1e6,
    actual_billed_cost_usd:null,estimate_limitation:inspected.estimate_limitation,failed_attempts:inspected.failed_attempts,
    resume_policy:'Keep valid prefix; retry incomplete slot once in fresh LLM/browser contexts. First resume limited to one full valid trial; no API calls during reconciliation.'};
  const file=path.join(root,'data/ai/reconciliation',`reconciliation-${report.id}.json`);
  save(file,report,secret);
  save(path.join(root,'data/ai/teacher-api-state/recovery-approved.json'),{report_file:file,report_sha256:sha(fs.readFileSync(file))},secret);
  return {report_file:file,valid_trials:report.valid_trials,usage:report.usage,historical_estimated_cost_usd:report.historical_estimated_cost_usd,
    actual_billed_cost_usd:null,next_pending:report.pending_slots[0]??null,paid_requests_made:0};
}
export function requireReconciliation(root) {
  const pointer=read(path.join(root,'data/ai/teacher-api-state/recovery-approved.json'));
  if(sha(fs.readFileSync(pointer.report_file))!==pointer.report_sha256)fail('RECONCILIATION_REPORT_CHANGED');
  const report=read(pointer.report_file),current=inspectRun(root);
  if(report.run_directory!==current.directory||sha(JSON.stringify(report.source_hashes))!==sha(JSON.stringify(current.source_hashes)))fail('RUN_CHANGED_REPEAT_RECONCILE');
  return current;
}
