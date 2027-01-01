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

/** Read "$.items.0.id" or "$.items.length", with an optional "|from_cents". */
export function pick(data, expr) {
  const [path, filter] = expr.split('|');
  let x = data;
  for (const part of path.split('.').slice(1)) {
    if (x === null || typeof x !== 'object' || !Object.hasOwn(x, part)) return undefined;
    x = x[part];
  }
  return filter && x !== undefined && x !== null ? OUT_FILTERS[filter](x) : x;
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
    if (!METHODS.includes(m.method)) problems.push(`${name}: method must be one of ${METHODS.join(', ')}`);
    if (typeof m.path !== 'string' || !m.path.startsWith('/') || /^\/[\/\\]/.test(m.path)) problems.push(`${name}: path must start with a single /`);
    if (m.body && m.form) problems.push(`${name}: use "body" or "form", not both`);
    if (m.method === 'GET' && (m.body || m.form)) problems.push(`${name}: GET cannot have a body`);
    const used = new Set();
    walk([m.path ?? '', m.body ?? null, m.form ?? null, m.headers ?? null], (s) => {
      for (const [, arg, f] of s.matchAll(SLOT)) {
        used.add(arg);
        if (!role.args[arg]) problems.push(`${name}: there is no {${arg}}. Available: ${Object.keys(role.args).join(', ')}`);
        if (f && !FILTERS[f]) problems.push(`${name}: unknown filter "${f}". Available: ${Object.keys(FILTERS).join(', ')}`);
      }
      return s;
    });
    for (const arg of Object.keys(role.args)) if (!used.has(arg)) warnings.push(`${name} does not send {${arg}} (${role.args[arg]})`);
    for (const r of Object.keys(role.returns)) {
      const e = m.returns?.[r];
      if (typeof e !== 'string' || !e.startsWith('$')) problems.push(`${name}: say where to find "${r}", for example "$.${r}"`);
    }
    for (const e of Object.values(m.returns ?? {})) {
      const f = String(e).split('|')[1];
      if (f && !OUT_FILTERS[f]) problems.push(`${name}: unknown filter "${f}". Available: ${Object.keys(OUT_FILTERS).join(', ')}`);
    }
  }
  return { problems, warnings };
}
