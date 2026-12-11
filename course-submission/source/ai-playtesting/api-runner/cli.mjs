import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MODEL, PRICE, SPENDING_POLICY, LOCAL_REVIEW_THRESHOLD_MICROUSD, fail, save, sha, utc, safeError, stagedSchedule, validRatings } from './guard.mjs';
import { clientFromTeacherEnvironment, TeacherAPI, ledgerAt, listAvailableModels } from './api.mjs';
import { launchBrowser, isolatedPage, screenshot, execute } from './browser.mjs';
import { SYSTEM, ACTION_SCHEMA, RATING_SCHEMA, CONNECTION_SCHEMA } from './evaluator.mjs';
import { reconcile, requireReconciliation, loadRecords, nextAttempt } from './recovery.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DATA = path.join(ROOT, 'data/ai');
const STATE = path.join(DATA, 'teacher-api-state');
const key = process.env.OPENAI_API_KEY; // Never serialized, printed, copied to a browser, or read from another account.
let lock = false;
const args = process.argv.slice(2), command = args[0] ?? 'preflight';
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const write = (p, obj) => save(p, obj, key);
const budgets = read(path.join(ROOT, 'ai-playtesting/planning/formal-budget-lock.json')).budgets;

function spendingPolicy() {
  write(path.join(STATE, 'spending-policy.json'), { ...SPENDING_POLICY, recorded_utc: utc() });
  return LOCAL_REVIEW_THRESHOLD_MICROUSD;
}
function schedule() {
  const source = fs.readFileSync(path.join(ROOT, 'ai-playtesting/planning/formal-schedule-draft.csv'), 'utf8');
  const lines = source.trim().split(/\r?\n/), names = lines.shift().split(',');
  const rows = lines.map(line => Object.fromEntries(line.split(',').map((v, i) => [names[i], v])));
  const result = stagedSchedule(rows);
  const manifest = { source_sha256: sha(source), rows: result, amendment: 'Before data: take first occurrence of each game-version for stages 1/2; remainder retains original relative order. Required because original first 8 do not cover all 8 conditions.' };
  const file = path.join(STATE, 'staged-schedule.json');
  if (fs.existsSync(file) && sha(JSON.stringify(read(file))) !== sha(JSON.stringify(manifest))) fail('SCHEDULE_CHANGED_STOP');
  write(file, manifest); return result;
}
const endpoint = row => {
  const base = { 'water-sort': 8101, 'gem-match': 8102, '2048': 8103, sokoban: 8104 }[row.game_id];
  const port = base + (row.controller_version === 'modified' ? 100 : 0);
  return `http://localhost:${port}/${row.game_id === 'water-sort' ? 'water-sort/' : row.game_id === 'sokoban' ? '#collection=LearningSokoban;level=1' : ''}`;
};
async function localServers() {
  const conditions = ['water-sort','gem-match','2048','sokoban'].flatMap(game_id=>
    ['original','modified'].map(controller_version=>({game_id,controller_version})));
  const reachable = async row => {
    try { const response = await fetch(endpoint(row),{signal:AbortSignal.timeout(1200)});return response.ok; }
    catch { return false; }
  };
  const alive = await Promise.all(conditions.map(reachable)), children=[];
  const stop = () => { for (const child of children) if (child.exitCode===null) child.kill('SIGTERM'); };
  // Static-server subprocesses need no credential. Never pass the teacher key through their environment.
  const env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  try {
    for (const [i,row] of conditions.entries()) if (!alive[i]) {
      const child=spawn(process.execPath,[path.join(ROOT,'scripts/serve.mjs'),row.game_id,row.controller_version],
        {cwd:ROOT,env,stdio:'ignore'});
      child.on('error',()=>{});children.push(child);
    }
    for(let attempt=0;attempt<8;attempt++) {
      if((await Promise.all(conditions.map(reachable))).every(Boolean)) {
        console.log(JSON.stringify({utc:utc(),local_origins_reachable:8,servers_started_by_runner:children.length}));
        return stop;
      }
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    fail('LOCAL_GAME_SERVERS_UNREACHABLE_STOP');
  } catch(e) { stop();throw e; }
}
function naturalEnd(game, state) {
  return game === 'water-sort' ? state.completed_levels >= 2 : game === 'gem-match' ? state.terminal === 'out_of_moves' :
    game === 'sokoban' ? state.terminal === 'level_complete' || state.terminal === 'win' : ['win', 'loss'].includes(state.terminal);
}
function evidenceFields(frame) { const { image, ...evidence } = frame; return evidence; }
function boundedVisualHistory(history) {
  // Keep every textual observation/action, but only the latest three actual images in API context.
  // All PNGs remain in the immutable trial trace. Same policy for every condition.
  const visual = history.filter(m => Array.isArray(m.content) && m.content.some(c => c.type === 'input_image'));
  const retained = new Set(visual.slice(-3));
  return history.map(m => !Array.isArray(m.content) || retained.has(m) ? m :
    { ...m, content: m.content.filter(c => c.type !== 'input_image') });
}
function assertFrozenGames() {
  const baseline = read(path.join(ROOT, 'data/ai/pilot/phase3a/game-file-hashes.json')).sha256_by_path;
  for (const [file, hash] of Object.entries(baseline)) if (sha(fs.readFileSync(path.join(ROOT, file))) !== hash) fail('FROZEN_GAME_CHANGED_STOP');
}

async function preflight(testGeneration) {
  const directory = path.join(DATA, 'api-preflight', utc().replaceAll(':', '-'));
  fs.mkdirSync(directory, { recursive: true });
  write(path.join(directory, 'environment.json'), { utc: utc(), key_available: Boolean(key), key_source: 'current process OPENAI_API_KEY only',
    codex_subscription_is_not_teacher_api: true, generation_test_completed: false });
  if (!key) fail('OPENAI_API_KEY_NOT_IN_THIS_PROCESS');
  const { client } = await clientFromTeacherEnvironment();
  await listAvailableModels(client, directory, key);
  if (!testGeneration) return { directory, generation_test: 'not_requested', authorization: 'quota not inferred from model listing' };
  const cap = spendingPolicy(), ledger = ledgerAt(STATE, cap, key);
  const api = new TeacherAPI(client, key, ledger, directory);
  const result = await api.json([{ role: 'user', content: 'Return {"ok":true} for this minimal connection test.' }],
    'Minimal API connection check, not gameplay or a trial.', CONNECTION_SCHEMA, 'connection-test', 512);
  if (result.value.ok !== true) fail('CONNECTION_RESPONSE_INVALID');
  write(path.join(STATE, 'connection-pass.json'), { utc: utc(), provider: 'OpenAI', api_endpoint: 'https://api.openai.com/v1', model: result.receipt.model,
    request_id: result.receipt.request_id, response_id: result.receipt.response_id, usage: result.receipt.usage,
    receipt_directory: directory, price: PRICE, connection_test_completed: true });
  write(path.join(directory, 'environment.json'), { utc: utc(), key_available: true,
    key_source: 'current process OPENAI_API_KEY only', codex_subscription_is_not_teacher_api: true,
    generation_test_completed: true, provider: 'OpenAI', actual_model: result.receipt.model });
  return { directory, connection_test_completed: true, provider: 'OpenAI', actual_model: result.receipt.model,
    usage: result.receipt.usage, estimated_cost_usd: result.receipt.estimated_cost_microusd/1e6,
    cumulative_estimated_cost_usd: ledger.used()/1e6, local_review_threshold_usd: cap/1e6 };
}

async function trial(browser, client, ledger, runDirectory, row, attempt, lockedModel) {
  const id = `formal-${row.neutral_version_id}-a${attempt}`, directory = path.join(runDirectory, id);
  if (fs.existsSync(directory)) fail('TRIAL_DIRECTORY_ALREADY_EXISTS');
  fs.mkdirSync(directory, { recursive: true });
  const budget = budgets[row.game_id], contextId = crypto.randomUUID();
  const record = { trial_id: id, game_id: row.game_id, neutral_version_id: row.neutral_version_id,
    dataset: 'formal', status: 'running', valid: false, llm_context_id: contextId,
    llm_context_id_kind: 'client-generated stateless Responses context; actual response IDs retained separately',
    provider: 'OpenAI', api_endpoint: 'https://api.openai.com/v1', model_requested: MODEL,
    settings: { reasoning_effort: 'medium', service_tier: 'default', store: false }, setup_start_utc: utc(),
    screenshots: [], api_receipts: [], events: [], ratings: null, errors: [], stop_reason: null, budget,
    gameplay_start_utc: null, gameplay_end_utc: null, browser_context: null };
  const checkpoint = () => write(path.join(directory, 'record.json'), record);
  const api = new TeacherAPI(client, key, ledger, directory);
  let browserState, phase = 'browser_setup', units = 0;
  try {
    browserState = await isolatedPage(browser, endpoint(row), directory, key);
    record.browser_context = browserState.identity; checkpoint();
    if (row.game_id === 'gem-match') {
      const before = utc();
      await browserState.page.getByRole('button', { name: 'New Board', exact: true }).click();
      record.events.push({ phase: 'setup', actor: 'controller_initialization_only', action: 'New Board once', utc_before: before, utc_after: utc() });
    }
    // New client-only message history per attempt; no previous_response_id, shared conversation, previous scores or repository data.
    const history = [];
    const instructions = `${SYSTEM}\nGame ${row.game_id}; neutral version ${row.neutral_version_id}. Budget: ${JSON.stringify(budget)}.\n`;
    write(path.join(directory, 'evaluator-instructions.json'), { instructions, sha256: sha(instructions), no_controller_mapping_supplied: true });
    let auxiliary = 0, frameNumber = 0, finalState = null;
    record.gameplay_start_utc = utc(); const started = Date.now();
    while (units < budget.max_actions && (Date.now() - started) / 1000 < budget.max_active_seconds) {
      phase = 'screenshot';
      const frame = await screenshot(browserState.page, directory, frameNumber++);
      record.screenshots.push(evidenceFields(frame));
      history.push({ role: 'user', content: [{ type: 'input_text', text: `Actual current frame ${frame.file}; attempts ${units}/${budget.max_actions}; elapsed ${Math.floor((Date.now()-started)/1000)} seconds. Choose next input from this screenshot.` }, frame.image] });
      phase = 'api_decision';
      const result = await api.json(boundedVisualHistory(history), instructions, ACTION_SCHEMA, id + ':decision');
      if (result.receipt.model !== lockedModel) fail('ACTUAL_MODEL_LABEL_CHANGED_STOP');
      record.api_receipts.push(result.receipt); finalState = result.value.state;
      history.push({ role: 'assistant', content: JSON.stringify(result.value) });
      const event = { utc_before: utc(), frame: frame.file, api_response_id: result.receipt.response_id,
        model_observation: result.value.observation, model_reported_state: finalState, action: result.value.action };
      record.events.push(event); phase = 'checkpoint_before_input'; checkpoint();
      if ((Date.now() - started) / 1000 >= budget.max_active_seconds) {
        event.execution = { executed: false, reason: 'Time cap reached during API response' };
        record.stop_reason = 'time_safety_cap'; break;
      }
      if (result.value.action.kind === 'finish') {
        if (!naturalEnd(row.game_id, finalState)) fail('PREMATURE_MODEL_FINISH_INVALID_TRIAL');
        record.stop_reason = 'model_observed_natural_terminal'; break;
      }
      if (['click', 'scroll'].includes(result.value.action.kind) && ++auxiliary > 12) fail('EXCESS_AUXILIARY_ACTIONS_INVALID_TRIAL');
      phase = 'browser_input';event.input_dispatches = [];
      const execution = await execute(browserState.page, result.value.action, row.game_id, dispatch => {
        event.input_dispatches.push({...dispatch}); checkpoint();
      });
      units += execution.budget_units; event.execution = execution; event.utc_after = utc();
      record.actual_budget_units = units;
      // Rendering response is genuinely observed in the next screenshot, not simulated by the script.
      await browserState.page.waitForTimeout(180);
      const u = new URL(browserState.page.url()), expected = new URL(endpoint(row));
      if (u.origin !== expected.origin || u.pathname !== expected.pathname || (row.game_id === 'sokoban' && u.hash !== expected.hash)) fail('LEFT_ASSIGNED_GAME_INVALID_TRIAL');
      checkpoint();
    }
    record.stop_reason ??= units >= budget.max_actions ? 'action_safety_cap' : 'time_safety_cap';
    const finalFrame = await screenshot(browserState.page, directory, frameNumber);
    record.screenshots.push(evidenceFields(finalFrame)); record.gameplay_end_utc = utc(); record.actual_budget_units = units;
    record.full_round_observed = row.game_id === 'gem-match' ? finalState?.terminal === 'out_of_moves' &&
      await browserState.page.getByText('Out of moves! Press New Board.', { exact: true }).isVisible() : null;
    if (units === 0 || record.screenshots.length < 2 || (row.game_id === 'gem-match' && !record.full_round_observed)) {
      fail('INSUFFICIENT_GAMEPLAY_EXPOSURE_NO_FORMAL_RATING');
    }
    history.push({ role: 'user', content: [{ type: 'input_text', text: `Final actual screenshot ${finalFrame.file}. Stop reason ${record.stop_reason}; ${units} gameplay attempts. Give your three experience ratings and evidence frame filenames now. Do not pretend safety-cap means victory.` }, finalFrame.image] });
    phase = 'api_ratings';
    const ratings = await api.json(boundedVisualHistory(history), instructions, RATING_SCHEMA, id + ':ratings');
    record.api_receipts.push(ratings.receipt);
    if (ratings.receipt.model !== lockedModel || !validRatings(ratings.value)) fail('RATINGS_OR_MODEL_INVALID_STOP');
    for (const name of ['engagement', 'functionality', 'willingness_to_continue']) {
      if (!ratings.value[name].evidence_frame_files.every(f => record.screenshots.some(s => s.file === f))) fail('RATING_REFERENCES_UNOBSERVED_SCREENSHOT');
    }
    record.ratings = ratings.value;
    record.browser_issues = browserState.issues;
    record.estimated_cost_microusd = record.api_receipts.reduce((n, r) => n + r.estimated_cost_microusd, 0);
    record.valid = units > 0 && record.screenshots.length >= 2 && (row.game_id !== 'gem-match' || record.full_round_observed);
    record.status = record.valid ? 'completed' : 'invalid_insufficient_full_exposure';
    record.counts_toward_formal_40 = record.valid; checkpoint(); return record;
  } catch (e) {
    e.runner_phase ??= phase;record.failure_phase = phase;
    record.actual_budget_units = units;
    record.estimated_cost_microusd = record.api_receipts.reduce((n,r)=>n+r.estimated_cost_microusd,0);
    record.status = 'failed'; record.errors.push({ utc: utc(), error: safeError(e) });
    if (record.gameplay_start_utc && !record.gameplay_end_utc) record.gameplay_end_utc = utc();
    record.browser_issues = browserState?.issues ?? [];
    record.counts_toward_formal_40 = false; checkpoint(); throw e;
  } finally { if (browserState) { await browserState.context.close(); record.cleanup_end_utc = utc(); checkpoint(); } }
}

async function run({resume=false,stopAfter=40}={}) {
  if (!key) fail('OPENAI_API_KEY_NOT_IN_THIS_PROCESS');
  const recovery = resume ? requireReconciliation(ROOT) : null;
  const cap = spendingPolicy(); assertFrozenGames();
  if (!fs.existsSync(path.join(STATE, 'connection-pass.json'))) fail('MINIMAL_CONNECTION_TEST_REQUIRED');
  const connection = read(path.join(STATE, 'connection-pass.json'));
  if (!resume && Date.now() - Date.parse(connection.utc) > 3600_000) fail('CONNECTION_TEST_EXPIRED_REPEAT_PREFLIGHT');
  const { client } = await clientFromTeacherEnvironment(), ledger = ledgerAt(STATE, cap, key);
  if (!resume && fs.existsSync(path.join(STATE, 'active-run.json'))) fail('EXISTING_FORMAL_RUN_REQUIRES_RECONCILIATION');
  const rows = recovery?.rows ?? schedule(), runDirectory = recovery?.directory ?? path.join(DATA, 'formal', `teacher-api-${utc().replaceAll(':','-')}`);
  if (!resume) {
    fs.mkdirSync(runDirectory, { recursive: true });
    write(path.join(STATE, 'active-run.json'), { run_directory: runDirectory, created_utc: utc(),
    note: 'Do not delete to restart blindly. Reconcile retained attempts and valid slots before any continuation.' });
  write(path.join(runDirectory, 'controller-mapping.json'), { rows, local_review_threshold_usd: cap/1e6,
    spending_policy: SPENDING_POLICY, funding_note: 'Local spending control only; no assertion of teacher dollar allocation or API balance' });
  }
  let browser;
  const completed = [...(recovery?.completed ?? [])], usedContexts = new Set((recovery?.records ?? [])
    .map(r=>r.browser_context?.actual_context_id).filter(Boolean));
  if (resume && !fs.existsSync(path.join(runDirectory,'first-complete-trial-gate.json'))) stopAfter=Math.min(stopAfter,completed.length+1);
  if(stopAfter<=completed.length)fail('STOP_AFTER_MUST_EXCEED_CURRENT_VALID_COUNT');
  try {
    browser = await launchBrowser();
    for (let i = 0; i < rows.length; i++) {
      if(completed.length>=stopAfter)break;
      const planned=nextAttempt(rows,loadRecords(runDirectory),i);
      if(planned.skip)continue;
      assertFrozenGames();
      let result;
      for (let attempt = planned.number; attempt <= 2; attempt++) {
        try {
          result = await trial(browser, client, ledger, runDirectory, rows[i], attempt, connection.model);
          if (!result.valid) fail('EXPOSURE_GATE_FAILED_STOP');
          break;
        } catch (e) {
          // Any API/budget/identity/protocol error stops. Only a single browser timeout retry is permitted.
          if (attempt === 2 || !(e?.name === 'TimeoutError')) throw e;
        }
      }
      if (usedContexts.has(result.browser_context.actual_context_id)) fail('BROWSER_CONTEXT_REUSED_STOP');
      if (!result.api_receipts.length || result.api_receipts.some(r => !r.response_id || !r.usage || r.model !== connection.model)) fail('API_EVIDENCE_GATE_FAILED_STOP');
      if (!result.events.some(e=>e.api_response_id && e.execution?.budget_units === 1)) fail('NO_API_DECIDED_GAMEPLAY_STOP');
      for (const frame of result.screenshots) {
        if (sha(fs.readFileSync(path.join(runDirectory,result.trial_id,frame.file))) !== frame.sha256) fail('SCREENSHOT_EVIDENCE_CHANGED_STOP');
      }
      usedContexts.add(result.browser_context.actual_context_id); completed.push(result);
      write(path.join(runDirectory, 'progress.json'), { utc: utc(), valid_trials: completed.length,
        valid_trial_ids: completed.map(r => r.trial_id), estimated_model_cost_usd: ledger.used()/1e6 });
      summarize(runDirectory);
      console.log(JSON.stringify({ utc: utc(), valid_trials: completed.length, trial_id: result.trial_id,
        cumulative_estimated_cost_usd: ledger.used()/1e6, local_review_threshold_usd: cap/1e6 }));
      const averageCost = completed.reduce((n,r)=>n+r.estimated_cost_microusd,0)/completed.length;
      const projectedRemaining = Math.ceil(averageCost*(40-completed.length)*1.25);
      write(path.join(runDirectory, 'remaining-budget-forecast.json'), { utc: utc(), measured_trials: completed.length,
        method: 'Actual completed-trial mean × remaining slots × 1.25; not a guarantee across different games',
        projected_remaining_microusd: projectedRemaining, remaining_cap_microusd: ledger.data.cap-ledger.used() });
      if (ledger.used()+projectedRemaining > ledger.data.cap) fail('PROJECTED_REMAINING_BUDGET_INSUFFICIENT_STOP');
      if (completed.length === 1 || completed.length === 2 || completed.length === 8) {
        const coverage = new Set(completed.map(r => `${r.game_id}/${rows.find(x=>x.neutral_version_id===r.neutral_version_id).controller_version}`));
        if (completed.length === 8 && coverage.size !== 8) fail('STAGE_2_COVERAGE_FAILED_STOP');
        const avg = completed.reduce((n,r)=>n+r.estimated_cost_microusd,0)/completed.length;
        const forecast = Math.ceil(avg*(40-completed.length)*1.25);
        const pass = ledger.used()+forecast <= ledger.data.cap;
        write(path.join(runDirectory, completed.length===1 ? 'first-complete-trial-gate.json' : `stage-${completed.length===2?1:2}-gate.json`), {
          utc: utc(), pass, expected_remaining_cost_microusd: forecast, remaining_cap_microusd: ledger.data.cap-ledger.used(),
          evidence: 'API receipts/usage; fresh contexts; saved PNGs; actual API-decided inputs and independent ratings; no source access' });
        if (!pass) fail('PROJECTED_REMAINING_BUDGET_INSUFFICIENT_STOP');
      }
    }
    const conditions = summarize(runDirectory).conditions;
    if(completed.length===40) {
      if (conditions.length !== 8 || conditions.some(c=>c.valid_trials!==5)) fail('FINAL_CONDITION_COUNTS_NOT_FIVE_STOP');
      write(path.join(runDirectory,'completion.json'),{ utc: utc(), valid_trials: 40, conditions, all_stages_passed: true });
    } else write(path.join(runDirectory,`controlled-pause-${crypto.randomUUID()}.json`),{
      utc:utc(),valid_trials:completed.length,reason:'Requested full-trial recovery checkpoint; per-game gameplay budget unchanged'});
  } finally { if (browser) await browser.close(); summarize(runDirectory); }
}

function summarize(directory) {
  const mapping = read(path.join(directory, 'controller-mapping.json')).rows;
  const records = fs.readdirSync(directory, { withFileTypes: true }).filter(e => e.isDirectory())
    .map(e => path.join(directory, e.name, 'record.json')).filter(fs.existsSync).map(file => ({ file, ...read(file) }));
  const metrics = ['engagement', 'functionality', 'willingness_to_continue'];
  const rows = [];
  for (const game of ['water-sort', 'gem-match', '2048', 'sokoban']) for (const version of ['original', 'modified']) {
    const ids = new Set(mapping.filter(r => r.game_id === game && r.controller_version === version).map(r => r.neutral_version_id));
    const valid = records.filter(r => r.valid && r.counts_toward_formal_40 && ids.has(r.neutral_version_id));
    rows.push({ game_id: game, controller_version: version, valid_trials: valid.length,
      means: Object.fromEntries(metrics.map(k => [k, valid.length ? valid.reduce((n,r)=>n+r.ratings[k].score,0)/valid.length : null])) });
  }
  const summary = { utc: utc(), conditions: rows,
    records: records.map(r => ({ trial_id: r.trial_id, file: r.file, status: r.status, valid: r.valid, ratings: r.ratings,
      errors: r.errors, api_usage: r.api_receipts.map(a => a.usage), estimated_cost_microusd: r.estimated_cost_microusd ?? null })),
    pilot_data_included: false, cost_is_estimate_not_invoice: true };
  const file=path.join(directory,'summaries',`summary-${crypto.randomUUID()}.json`);
  write(file, summary);write(path.join(directory,'latest-summary.json'),{file});return summary;
}

async function main() {
  fs.mkdirSync(STATE, { recursive: true });
  try { fs.mkdirSync(path.join(STATE, 'process.lock')); lock = true; } catch { fail('ANOTHER_PROCESS_OR_STALE_LOCK_STOP'); }
  const allowed = command === 'preflight' ? ['--test-generation'] : [];
  let stopAfter=40;
  if(command==='resume' && args.length>1) {
    if(args.length!==3||args[1]!=='--stop-after'||!/^\d+$/.test(args[2])||Number(args[2])<1||Number(args[2])>40)fail('RESUME_EXPECTS_STOP_AFTER_TOTAL_VALID_1_TO_40');
    stopAfter=Number(args[2]);
  } else if (args.slice(1).some(a => !allowed.includes(a))) fail('UNSUPPORTED_CLI_ARGUMENT');
  if (command === 'preflight') console.log(JSON.stringify(await preflight(args.includes('--test-generation'))));
  else if (command === 'run') await run();
  else if (command === 'reconcile') {assertFrozenGames();console.log(JSON.stringify(reconcile(ROOT,key)));}
  else if (command === 'resume') {
    if(!key)fail('OPENAI_API_KEY_NOT_IN_THIS_PROCESS');
    requireReconciliation(ROOT);assertFrozenGames();
    const stopServers=await localServers();
    try {await run({resume:true,stopAfter});}finally{stopServers();}
    console.log(JSON.stringify(reconcile(ROOT,key)));
  }
  else if (command === 'start') {
    // One inherited-key process: minimal generation, then full first trial, then 2/8/40 gates.
    if (fs.existsSync(path.join(STATE, 'active-run.json'))) fail('EXISTING_FORMAL_RUN_REQUIRES_RECONCILIATION');
    console.log(JSON.stringify(await preflight(true)));
    const stopServers=await localServers();
    try { await run(); } finally { stopServers(); }
  }
  else fail('COMMAND_MUST_BE_PREFLIGHT_RUN_START_RECONCILE_OR_RESUME');
}
try { await main(); }
catch (e) {
  const report = { utc: utc(), status: 'blocked_or_stopped', command, error: safeError(e),
    teacher_key_available_in_this_process: Boolean(key), no_secret_logged: true };
  write(path.join(DATA, 'api-preflight', `stop-${crypto.randomUUID()}.json`), report);
  console.error(JSON.stringify(report)); process.exitCode = 2;
} finally { if (lock) fs.rmdirSync(path.join(STATE, 'process.lock')); }
