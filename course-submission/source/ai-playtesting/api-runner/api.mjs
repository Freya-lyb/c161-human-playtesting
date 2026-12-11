import fs from 'node:fs';
import path from 'node:path';
import { MODEL, PRICE, Ledger, fail, save, utc, safeError } from './guard.mjs';

export async function clientFromTeacherEnvironment() {
  const key = process.env.OPENAI_API_KEY;
  if (!key) fail('OPENAI_API_KEY_NOT_IN_THIS_PROCESS');
  if (process.env.NODE_DEBUG || process.env.OPENAI_LOG) fail('DISABLE_VERBOSE_HTTP_LOGGING_BEFORE_USING_SECRET');
  // Explicit constructor inputs: no key file, account cache, dotenv, personal-key fallback or alternate endpoint.
  const { default: OpenAI } = await import('openai');
  return { key, client: new OpenAI({ apiKey: key, baseURL: 'https://api.openai.com/v1',
    organization: null, project: null, maxRetries: 0, timeout: 45000,
    logLevel: 'off', logger: { debug() {}, info() {}, warn() {}, error() {} } }) };
}

export class TeacherAPI {
  constructor(client, key, ledger, directory) { Object.assign(this, { client, key, ledger, directory }); this.calls = 0; }
  async json(input, instructions, schema, purpose, maxOutput = 2048) {
    const text = { format: { type: 'json_schema', name: 'playtester', strict: true, schema } };
    const common = { model: MODEL, instructions, input, reasoning: { effort: 'medium' }, text, truncation: 'disabled' };
    // Count the SAME input/schema/instructions before reserving capped output cost.
    const count = await this.client.responses.inputTokens.count(common);
    const reservation = this.ledger.reserve(count.input_tokens, maxOutput, purpose);
    const id = `${String(++this.calls).padStart(4, '0')}-${reservation.id}`;
    try {
      const r = await this.client.responses.create({ ...common, store: false, service_tier: 'default', max_output_tokens: maxOutput });
      save(path.join(this.directory, `api-${id}.json`), { utc: utc(), purpose, request_id: r._request_id ?? null,
        id: r.id, model: r.model, service_tier: r.service_tier, status: r.status, usage: r.usage,
        output: r.output, cost_basis: PRICE, counted_input_tokens: count.input_tokens }, this.key);
      this.ledger.settle(reservation, r);
      if (r.status !== 'completed') fail('API_RESPONSE_INCOMPLETE_STOP');
      const value = JSON.parse(r.output_text);
      return { value, receipt: { response_id: r.id, request_id: r._request_id ?? null, model: r.model,
        usage: r.usage, estimated_cost_microusd: reservation.actual, receipt_file: `api-${id}.json` } };
    } catch (e) {
      save(path.join(this.directory, `api-${id}-error.json`), { utc: utc(), purpose, error: safeError(e),
        reservation_id: reservation.id, usage_unavailable: reservation.status === 'reserved',
        note: 'Unknown-charge reservations are retained; do not automatically retry this API request.' }, this.key);
      throw e;
    }
  }
}

export function ledgerAt(directory, cap, key) { return new Ledger(path.join(directory, 'teacher-budget-ledger.json'), cap, key); }

export async function listAvailableModels(client, directory, key) {
  const ids = [];
  for await (const m of client.models.list()) ids.push(m.id);
  save(path.join(directory, 'model-access.json'), { utc: utc(), provider_endpoint: 'https://api.openai.com/v1',
    available_model_ids: ids.sort(), target: MODEL, target_listed: ids.includes(MODEL),
    quota: { status: 'not_determined_by_model_listing', authorized_amount_usd: null,
      note: 'Model access is not available credit or professor authorization. Standard key provides no verified remaining grant here.' } }, key);
  if (!ids.includes(MODEL)) fail('PROTOCOL_MODEL_NOT_AVAILABLE_NO_AUTOMATIC_MODEL_SWITCH');
  return ids;
}
