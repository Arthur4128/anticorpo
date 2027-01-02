import { randomBytes } from 'node:crypto';
import { neededRoles } from './catalog.js';
import { fill, fillEnv, fillPath, pick } from './map.js';

class Inconclusive extends Error {}
class Infected extends Error {}

const short = (x) => {
  const s = typeof x === 'string' ? x : JSON.stringify(x);
  return s === undefined ? '' : s.length > 120 ? `${s.slice(0, 120)}…` : s;
};

async function request(app, name, m, args, trace) {
  const url = new URL(fillPath(m.path, args), app.origin);
  if (url.origin !== app.origin) throw new Inconclusive(`${name} points outside ${app.origin}`);
  const headers = { accept: 'application/json', ...app.headers, ...fill(m.headers ?? {}, args) };
  for (const k of Object.keys(headers)) headers[k] = String(headers[k]);
  let body, shown;
  if (m.form) { shown = fill(m.form, args); body = new URLSearchParams(shown); }
  else if (m.body) { shown = fill(m.body, args); body = JSON.stringify(shown); headers['content-type'] = 'application/json'; }
  const entry = { role: name, request: `${m.method} ${url.pathname}${url.search}`, ...(shown && { body: shown }) };
  trace.push(entry);
  let res, text;
  try {
    // Redirects are not followed: they could lead to another server.
    res = await fetch(url, { method: m.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(app.timeout ?? 10_000) });
    text = await res.text();
  } catch (e) {
    entry.error = e.name === 'TimeoutError' ? 'no answer in time' : (e.cause?.code ?? e.message);
    throw new Inconclusive(`${name}: ${entry.error}`);
  }
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  entry.status = res.status;
  entry.answer = short(data);
  let ok = res.status >= 200 && res.status < 300;
  for (const [path, want] of Object.entries(m.okWhen ?? {})) ok &&= pick(data, path) === want;
  return { ok, res, data };
}

/** Play a role: the requests in "before", such as opening a cart, and then its own. */
async function call(app, name, given, trace) {
  const m = app.roles[name], args = { ...given };
  for (const q of m.before ?? []) {
    const { ok, res, data } = await request(app, name, q, args, trace);
    if (!ok) return { ok: 0, status: res.status };
    for (const [k, e] of Object.entries(q.save ?? {})) {
      args[k] = e.startsWith('header.') ? res.headers.get(e.slice(7)) : pick(data, e);
      if (args[k] === undefined || args[k] === null) throw new Inconclusive(`${name}: the answer of ${q.method} ${q.path} did not contain ${e}`);
    }
  }
  const { ok, res, data } = await request(app, name, m, args, trace);
  const out = { ok: ok ? 1 : 0, status: res.status };
  if (ok) for (const [k, e] of Object.entries(m.returns ?? {})) out[k] = pick(data, e);
  return out;
}

function read(value, memory, run) {
  if (typeof value !== 'string') return value;
  if (!value.startsWith('$') || value.startsWith('${')) return value.replaceAll('${run}', run);
  const x = value.slice(1).split('.').reduce((o, k) => o?.[k], memory);
  if (x === undefined || x === null) throw new Inconclusive(`the app's answer did not contain ${value.slice(1)}. Check "returns" in the map`);
  return x;
}

const decimal = (v) => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v);

export function compare(a, op, b) {
  // Money as text: "10" and "10.00" are the same amount.
  const amounts = decimal(a) && decimal(b) && (a + b).includes('.');
  const numeric = amounts || typeof a === 'number' || typeof b === 'number' || op === 'atMost' || op === 'atLeast';
  if (numeric) {
    const [x, y] = [a, b].map((v) => (typeof v === 'string' && !v.trim() ? NaN : Number(v)));
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Inconclusive(`expected numbers, got ${short(a)} and ${short(b)}`);
    return { equals: x === y, differs: x !== y, atMost: x <= y, atLeast: x >= y }[op];
  }
  return op === 'equals' ? a === b : a !== b;
}

function summarize(results) {
  const good = results.filter((r) => r.ok);
  const distinct = {};
  for (const k of new Set(good.flatMap((r) => Object.keys(r)))) {
    const values = good.map((r) => r[k]);
    if (values.every((v) => v !== undefined && v !== null)) distinct[k] = new Set(values).size;
  }
  return { ok: good.length, failed: results.length - good.length, distinct };
}

async function round(v, app, trace) {
  const memory = {}, run = randomBytes(5).toString('hex');
  const words = { equals: 'exactly', differs: 'something other than', atMost: 'at most', atLeast: 'at least' };
  for (const s of v.steps) {
    const check = s.require ?? s.expect;
    if (check) {
      const a = read(check[0], memory, run), b = read(check[2], memory, run);
      if (!compare(a, check[1], b)) {
        const text = `${s.because} (expected ${check[0].slice(1)} to be ${words[check[1]]} ${short(b)}, got ${short(a)})`;
        throw s.expect ? new Infected(text) : new Inconclusive(text);
      }
      continue;
    }
    const inputs = (s.each ?? Array(s.times ?? 1).fill(s.with ?? {}))
      .map((w) => Object.fromEntries(Object.entries(w).map(([k, x]) => [k, read(x, memory, run)])));
    const many = s.each !== undefined || s.times !== undefined;
    let results = [];
    if (s.parallel) {
      const settled = await Promise.allSettled(inputs.map((i) => call(app, s.do, i, trace)));
      const broken = settled.find((r) => r.status === 'rejected');
      if (broken) throw broken.reason;
      results = settled.map((r) => r.value);
    } else for (const i of inputs) results.push(await call(app, s.do, i, trace));
    if (!many && !s.mayFail && !results[0].ok) throw new Inconclusive(`${s.do} should work in a normal situation, but the app refused it (HTTP ${results[0].status})`);
    if (s.save) memory[s.save] = many ? summarize(results) : results[0];
  }
}

export async function runVaccine(v, app) {
  const missing = neededRoles(v).filter((r) => !app.roles[r]);
  if (missing.length) return { id: v.id, title: v.title, result: 'skipped', reason: `not in the map: ${missing.join(', ')}` };
  const rounds = v.rounds ?? 1;
  for (let i = 1; i <= rounds; i++) {
    const trace = [];
    try { await round(v, app, trace); } catch (e) {
      const result = e instanceof Infected ? 'infected' : e instanceof Inconclusive ? 'inconclusive' : null;
      if (!result) throw e;
      return { id: v.id, title: v.title, result, reason: e.message, round: i, ...(result === 'infected' && { fix: v.fix }), trace };
    }
  }
  return { id: v.id, title: v.title, result: 'immune', rounds };
}

export async function runAll(vaccines, map, origin) {
  const login = (q) => ({ ...q, headers: fillEnv(q.headers), ...(q.before && { before: q.before.map(login) }) });
  const roles = Object.fromEntries(Object.entries(map.roles).map(([k, m]) => [k, login(m)]));
  const app = { origin, roles, headers: fillEnv(map.headers), timeout: map.timeout };
  const out = [];
  for (const v of vaccines) out.push(await runVaccine(v, app));
  return out;
}

export function exitCode(results) {
  if (results.some((r) => r.result === 'infected')) return 1;
  if (results.some((r) => r.result === 'inconclusive') || results.every((r) => r.result === 'skipped')) return 2;
  return 0;
}
