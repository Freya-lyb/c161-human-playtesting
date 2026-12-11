import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fail, save, utc, sha, safeError as safeBrowserError } from './guard.mjs';

export async function launchBrowser() {
  const { chromium } = await import('playwright');
  // Dedicated temporary browser, never attach to the user's signed-in Chrome profile.
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'SHELL', 'DISPLAY', 'XAUTHORITY']
    .filter(k => process.env[k]).map(k => [k, process.env[k]]));
  return chromium.launch({ channel: 'chrome', headless: false, timeout: 20000, env });
}
export async function isolatedPage(browser, url, directory, key) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1, locale: 'en-US', colorScheme: 'light', acceptDownloads: false });
  try {
    await context.clearCookies();
    const baseline = await context.storageState({ indexedDB: true });
    if (baseline.cookies.length || baseline.origins.length) fail('NONEMPTY_BROWSER_CONTEXT');
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const { targetInfo } = await cdp.send('Target.getTargetInfo'); await cdp.detach();
    if (!targetInfo.browserContextId) fail('BROWSER_CONTEXT_ID_UNAVAILABLE');
    const identity = { generated_profile_label: crypto.randomUUID(), actual_context_id: targetInfo.browserContextId,
      context_id_source: 'Chromium CDP Target.getTargetInfo', browser_version: browser.version(),
      baseline, baseline_utc: utc(), new_context_without_storageState: true,
      session_storage: 'Fresh new page and storage partition, no previous origin visited; not individual API readback' };
    save(path.join(directory, 'browser-isolation.json'), identity, key);
    const allowed = new URL(url).origin;
    await context.route('**/*', route => {
      const u = new URL(route.request().url());
      return u.origin === allowed || ['data:', 'blob:'].includes(u.protocol) ? route.continue() : route.abort('blockedbyclient');
    });
    const issues = [];
    const disconnected = () => issues.push({ utc: utc(), type: 'browser_disconnected' });
    browser.on('disconnected', disconnected);
    context.once('close', () => { issues.push({ utc: utc(), type: 'context_closed' }); browser.off('disconnected', disconnected); });
    page.on('close', () => issues.push({ utc: utc(), type: 'page_closed' }));
    page.on('pageerror', e => issues.push({ utc: utc(), type: 'pageerror', name: e.name }));
    page.on('console', m => { if (m.type() === 'error') issues.push({ utc: utc(), type: 'console_error', text: m.text().slice(0, 1000) }); });
    page.on('requestfailed', r => issues.push({ utc: utc(), type: 'request_failed', url: r.url().split('?')[0] }));
    context.on('page', extra => { if (extra !== page) extra.close().catch(() => {}); });
    await page.goto(url, { waitUntil: 'load', timeout: 20000 });
    return { context, page, identity, issues };
  } catch (e) { await context.close(); throw e; }
}
export async function screenshot(page, directory, sequence) {
  const filename = `frame-${String(sequence).padStart(4, '0')}.png`;
  const bytes = await page.screenshot({ type: 'png', animations: 'allow', timeout: 15000 });
  fs.writeFileSync(path.join(directory, filename), bytes, { mode: 0o600 });
  return { file: filename, sha256: sha(bytes), utc: utc(),
    image: { type: 'input_image', image_url: `data:image/png;base64,${bytes.toString('base64')}`, detail: 'high' } };
}
export async function execute(page, action, game, onDispatch = () => {}) {
  if (page.isClosed?.()) fail('BROWSER_PAGE_CLOSED_BEFORE_INPUT');
  const dispatch = async (kind, values, operation) => {
    const event = { kind, values, utc_before: utc(), status: 'attempted' };
    onDispatch(event);
    try { await operation();event.status = 'completed';event.utc_after = utc();onDispatch(event); }
    catch(e) { e.runner_phase = 'browser_input';event.status = 'failed';event.error = safeBrowserError(e);onDispatch(event);throw e; }
  };
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= 0 && p[0] < 1280 && p[1] >= 0 && p[1] < 900;
  if (action.kind === 'click' && action.points.length === 1 && point(action.points[0])) {
    await dispatch('click',action.points[0],()=>page.mouse.click(...action.points[0])); return { budget_units: 0, setup_or_navigation_click: true };
  }
  if (['swap', 'pour'].includes(action.kind) && action.points.length === 2 && action.points.every(point)) {
    if ((game === 'gem-match' ? 'swap' : game === 'water-sort' ? 'pour' : null) !== action.kind) fail('WRONG_ACTION_FOR_GAME');
    for (const p of action.points) await dispatch('click',p,()=>page.mouse.click(...p));
    return { budget_units: 1 };
  }
  if (action.kind === 'key' && ['2048', 'sokoban'].includes(game) && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(action.key)) {
    await dispatch('key',[action.key],()=>page.keyboard.press(action.key)); return { budget_units: 1 };
  }
  if (action.kind === 'scroll' && Number.isFinite(action.dy) && Math.abs(action.dy) <= 900) {
    await dispatch('scroll',[0,action.dy],()=>page.mouse.wheel(0, action.dy)); return { budget_units: 0 };
  }
  fail('INVALID_MODEL_ACTION');
}
