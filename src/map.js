import { roles } from './catalog.js';

const FILTERS = {
  cents: (v) => Math.round(Number(v) * 100),
  string: (v) => String(v),
  number: (v) => Number(v),
  unix: (v) => Math.floor(Date.parse(v) / 1000),
};
const OUT_FILTERS = {
  from_cents: (v) => Number(v) / 100,
  number: (v) => Number(v),
  abs: (v) => Math.abs(Number(v)),
  sum: (v) => (Array.isArray(v) ? v.reduce((t, x) => t + Math.round(Number(x) * 100), 0) / 100 : NaN),
};
const SLOT = /\{([a-z_]+)(?:\|([a-z_]+))?\}/g;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const walk = (x, fn) => {
  if (typeof x === 'string') return fn(x);
  if (Array.isArray(x)) return x.map((y) => walk(y, fn));
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y, fn)]));
  return x;
};

/** Fill {slots}. A string that is only one slot keeps the type of the value. */
export function fill(template, args) {
  return walk(template, (s) => {
    const whole = s.match(/^\{([a-z_]+)(?:\|([a-z_]+))?\}$/);
    const get = (name, f) => (f ? FILTERS[f](args[name]) : args[name]);
    return whole ? get(whole[1], whole[2]) : s.replace(SLOT, (_, name, f) => String(get(name, f)));
  });
}

export const fillPath = (path, args) =>
  path.replace(SLOT, (_, name, f) => encodeURIComponent(f ? FILTERS[f](args[name]) : args[name]));

function follow(x, parts) {
  if (!parts.length) return x;
  const [part, ...rest] = parts;
  if (part === '*') {
    if (!Array.isArray(x)) return undefined;
    const all = x.map((y) => follow(y, rest));
    return all.includes(undefined) ? undefined : all;
  }
  return x !== null && typeof x === 'object' && Object.hasOwn(x, part) ? follow(x[part], rest) : undefined;
}

/** Read "$.items.0.id", "$.items.length" or "$.refunds.*.total|sum|abs". */
export function pick(data, expr) {
  const [path, ...filters] = expr.split('|');
  const x = follow(data, path.split('.').slice(1));
  return x === undefined || x === null ? x : filters.reduce((v, f) => OUT_FILTERS[f](v), x);
}

export function fillEnv(headers = {}) {
  return walk(headers, (s) => s.replace(/\$\{env\.([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
    if (process.env[name] === undefined) throw new Error(`The map uses \${env.${name}}, but that variable is not set.`);
    return process.env[name];
  }));
}

export function checkTarget(target, allowHost) {
  let url;
  try { url = new URL(target); } catch { throw new Error(`"${target}" is not a valid address. Example: http://127.0.0.1:3000`); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('The target must use http or https.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!local && url.hostname !== allowHost) {
    throw new Error(`${url.hostname} is not this computer. Anticorpo writes fake orders, charges and accounts, so it only runs on a local copy.\nIf this is a disposable test server that you own, repeat with --allow-host ${url.hostname}`);
  }
  return url.origin;
}

/** Problems stop the run. Warnings are for the person to read. */
export function mapProblems(map) {
  const problems = [], warnings = [];
  if (!map || typeof map !== 'object' || !map.roles || typeof map.roles !== 'object') return { problems: ['the map needs "target" and "roles"'], warnings };
  for (const [name, m] of Object.entries(map.roles)) {
    const role = roles[name];
    if (!role) { problems.push(`unknown role "${name}"`); continue; }
    const used = new Set(), known = new Set(Object.keys(role.args));
    if (m.before !== undefined && !Array.isArray(m.before)) { problems.push(`${name}: "before" must be a list of requests`); continue; }
    for (const q of [...(m.before ?? []), m]) {
      if (!METHODS.includes(q.method)) problems.push(`${name}: method must be one of ${METHODS.join(', ')}`);
      if (typeof q.path !== 'string' || !q.path.startsWith('/') || /^\/[\/\\]/.test(q.path)) problems.push(`${name}: path must start with a single /`);
      if (q.body && q.form) problems.push(`${name}: use "body" or "form", not both`);
      if (q.method === 'GET' && (q.body || q.form)) problems.push(`${name}: GET cannot have a body`);
      walk([q.path ?? '', q.body ?? null, q.form ?? null, q.headers ?? null], (s) => {
        for (const [, arg, f] of s.matchAll(SLOT)) {
          used.add(arg);
          if (!known.has(arg)) problems.push(`${name}: there is no {${arg}}. Available: ${[...known].join(', ')}`);
          if (f && !FILTERS[f]) problems.push(`${name}: unknown filter "${f}". Available: ${Object.keys(FILTERS).join(', ')}`);
        }
        return s;
      });
      if (q === m) continue;
      for (const [k, e] of Object.entries(q.save ?? {})) {
        if (!/^[a-z_]+$/.test(k) || known.has(k)) problems.push(`${name}: "${k}" cannot be saved. Use a new name with lowercase letters`);
        if (!/^(\$|header\.)/.test(e)) problems.push(`${name}: save "${k}" from "$.field" or "header.name"`);
        known.add(k);
      }
    }
    for (const arg of Object.keys(role.args)) if (!used.has(arg)) warnings.push(`${name} does not send {${arg}} (${role.args[arg]})`);
    for (const r of Object.keys(role.returns)) {
      const e = m.returns?.[r];
      if (typeof e !== 'string' || !e.startsWith('$')) problems.push(`${name}: say where to find "${r}", for example "$.${r}"`);
    }
    const outs = [m.returns, ...(m.before ?? []).map((q) => q.save)].flatMap((o) => Object.values(o ?? {}));
    for (const f of outs.flatMap((e) => String(e).split('|').slice(1))) {
      if (!OUT_FILTERS[f]) problems.push(`${name}: unknown filter "${f}". Available: ${Object.keys(OUT_FILTERS).join(', ')}`);
    }
  }
  return { problems, warnings };
}
