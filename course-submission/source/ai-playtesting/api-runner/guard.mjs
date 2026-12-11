import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

export const MODEL = 'gpt-6.1-sol';
export const LOCAL_REVIEW_THRESHOLD_MICROUSD = 100_000_000;
export const SPENDING_POLICY = {
  version: 'local-review-100-v1',
  local_review_threshold_usd: 100,
  basis: 'User requested local pause/review safeguard; not a professor allocation, account balance, spending target or provider limit',
  teacher_testing_permission: 'User confirmed normal course gameplay testing is permitted',
  provider_account_limits: 'Unknown until reported by provider; any explicit permission/quota/rate-limit error stops execution'
};
export const PRICE = { inputMicrousdPerToken: 2, outputMicrousdPerToken: 10,
  source: 'https://developers.openai.com/api/docs/pricing', checked: '2026-12-09',
  basis: 'Standard short-context; estimates, not an invoice' };
export const sha = data => crypto.createHash('sha256').update(data).digest('hex');
export const utc = () => new Date().toISOString();
export class Stop extends Error { constructor(code) { super(code); this.code = code; } }
export function fail(code) { throw new Stop(code); }
export function safeError(e) {
  const safe = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(v) ? v : null;
  // Only allowlisted diagnoses and local source positions: never emit a raw exception message/stack.
  const message = String(e?.message ?? '');
  const diagnosis = /Target.*(?:page|context|browser).*closed|Target closed|Browser closed/i.test(message) ? 'browser_target_closed' :
    /Executable doesn.t exist|Could not find.*(?:Chrome|browser)/i.test(message) ? 'browser_executable_missing' :
    /Operation not permitted|No usable sandbox|sandbox.*failed/i.test(message) ? 'browser_launch_permission_or_sandbox' :
    /Timeout|timed out/i.test(message) ? 'timeout' :
    /position|coordinates|expected.*number/i.test(message) ? 'invalid_browser_input' : 'unclassified';
  const source_frames = [];
  for (const line of String(e?.stack ?? '').split('\n').slice(1)) {
    const match = line.match(/[/\\](cli|browser|api|guard|recovery)\.mjs:(\d+):(\d+)\)?$/);
    if (match) source_frames.push(`${match[1]}.mjs:${match[2]}:${match[3]}`);
  }
  return { name: safe(e?.name), code: safe(e?.code), status: Number.isInteger(e?.status) ? e.status : null,
    request_id: safe(e?.request_id), diagnosis, source_frames,
    runner_phase: safe(e?.runner_phase), message: 'Raw exception withheld; see safe diagnosis, phase and source positions' };
}
export function save(file, value, secret) {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (secret && text.includes(secret)) fail('SECRET_OUTPUT_BLOCKED');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, text, { mode: 0o600 }); fs.renameSync(temp, file);
}
export class Ledger {
  constructor(file, cap, secret) {
    this.file = file; this.secret = secret;
    this.data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { cap, entries: [] };
    if (this.data.entries.some(e => e.status === 'reserved')) fail('UNRECONCILED_API_REQUEST_STOP');
    if (!Number.isSafeInteger(cap) || cap <= 0) fail('INVALID_LOCAL_REVIEW_THRESHOLD');
    if (this.data.cap !== cap) {
      (this.data.cap_changes ??= []).push({ utc: utc(), previous_microusd: this.data.cap, new_microusd: cap,
        reason: 'Explicit user revision of local spending safeguard; no assertion about provider credit or teacher dollar allocation' });
    }
    this.data.cap = cap; this.data.spending_policy_kind = 'local_pause_review_threshold'; this.persist();
  }
  persist() { save(this.file, this.data, this.secret); }
  used() { return this.data.entries.reduce((n, e) => n + (e.actual ?? e.reserved), 0); }
  reserve(inputTokens, maxOutputTokens, purpose) {
    if (!Number.isSafeInteger(inputTokens) || inputTokens < 0 || inputTokens > 64000) fail('INPUT_TOKEN_LIMIT_OR_COUNT_UNAVAILABLE');
    // Reserve exact counted input + capped output, with additional 25%/$0.01 margin.
    const amount = Math.ceil((inputTokens * PRICE.inputMicrousdPerToken + maxOutputTokens * PRICE.outputMicrousdPerToken) * 1.25) + 10000;
    if (this.used() + amount > this.data.cap) fail('BUDGET_RESERVATION_WOULD_EXCEED_CAP');
    const item = { id: crypto.randomUUID(), utc: utc(), purpose, reserved: amount, actual: null, status: 'reserved',
      counted_input_tokens: inputTokens, max_output_tokens: maxOutputTokens };
    this.data.entries.push(item); this.persist(); return item;
  }
  settle(item, response) {
    const u = response.usage;
    if (!u || !Number.isSafeInteger(u.input_tokens) || u.input_tokens < 0 || !Number.isSafeInteger(u.output_tokens) || u.output_tokens < 0) fail('ACTUAL_USAGE_MISSING_STOP');
    if (typeof response.model !== 'string' || !response.model.startsWith(MODEL)) fail('RESPONSE_MODEL_CHANGED_STOP');
    if (response.service_tier !== 'default') fail('UNVERIFIED_SERVICE_TIER_STOP');
    const cost = u.input_tokens * PRICE.inputMicrousdPerToken + u.output_tokens * PRICE.outputMicrousdPerToken; // Cached input at full rate: conservative estimate.
    if (cost > item.reserved) fail('COST_EXCEEDED_RESERVATION_STOP');
    Object.assign(item, { status: 'settled', actual: cost, response_id: response.id, model: response.model, usage: u,
      cost_status: 'estimated_from_actual_usage_at_verified_list_rates' }); this.persist();
  }
}
export function stagedSchedule(rows) {
  const selected = [], seen = new Set();
  for (const row of rows) {
    const key = `${row.game_id}/${row.controller_version}`;
    if (!seen.has(key)) { selected.push(row); seen.add(key); }
  }
  if (selected.length !== 8 || selected[0].game_id !== selected[1].game_id) fail('INVALID_STAGED_SCHEDULE');
  return [...selected, ...rows.filter(r => !selected.includes(r))].map((r, i) => ({ ...r,
    original_planned_position: Number(r.planned_position), execution_position: i + 1, stage: i < 2 ? 1 : i < 8 ? 2 : 3 }));
}
export function validRatings(r) {
  return ['engagement', 'functionality', 'willingness_to_continue'].every(k =>
    Number.isInteger(r?.[k]?.score) && r[k].score >= 1 && r[k].score <= 10 && typeof r[k].reason === 'string' && r[k].reason.trim());
}
