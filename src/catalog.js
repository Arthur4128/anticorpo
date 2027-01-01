import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
export const roles = JSON.parse(readFileSync(new URL('roles.json', root), 'utf8'));
export const OPS = ['equals', 'differs', 'atMost', 'atLeast'];

const TOP = ['id', 'title', 'story', 'cwe', 'fix', 'rounds', 'crossReacts', 'steps'];
const STEP = ['do', 'with', 'each', 'times', 'parallel', 'mayFail', 'save', 'require', 'expect', 'because'];

/** Every problem found in a vaccine, as readable sentences. */
export function vaccineProblems(v) {
  const out = [];
  for (const k of Object.keys(v)) if (!TOP.includes(k)) out.push(`unknown field "${k}"`);
  if (!/^[a-z][a-z0-9-]+$/.test(v.id ?? '')) out.push('id must use lowercase letters, digits and hyphens');
  for (const k of ['title', 'story', 'fix']) if (typeof v[k] !== 'string' || !v[k]) out.push(`missing ${k}`);
  if (v.rounds !== undefined && !(Number.isInteger(v.rounds) && v.rounds >= 1 && v.rounds <= 20)) out.push('rounds must be 1 to 20');
  if (!Array.isArray(v.steps) || !v.steps.length) return [...out, 'missing steps'];
  const saved = new Set();
  const checkRefs = (value, n) => {
    if (typeof value === 'string' && value.startsWith('$') && !value.startsWith('${')) {
      const name = value.slice(1).split('.')[0];
      if (!saved.has(name)) out.push(`step ${n}: ${value} is used before it is saved`);
    }
  };
  v.steps.forEach((s, i) => {
    const n = i + 1;
    for (const k of Object.keys(s)) if (!STEP.includes(k)) out.push(`step ${n}: unknown field "${k}"`);
    const check = s.require ?? s.expect;
    if (check) {
      if (!Array.isArray(check) || check.length !== 3 || !OPS.includes(check[1])) out.push(`step ${n}: a check is [left, ${OPS.join('|')}, right]`);
      else { checkRefs(check[0], n); checkRefs(check[2], n); }
      if (!s.because) out.push(`step ${n}: a check needs "because"`);
      return;
    }
    const role = roles[s.do];
    if (!role) { out.push(`step ${n}: unknown role "${s.do}"`); return; }
    if (s.times !== undefined && !(Number.isInteger(s.times) && s.times >= 1 && s.times <= 20)) out.push(`step ${n}: times must be 1 to 20`);
    if (s.each !== undefined && (!Array.isArray(s.each) || !s.each.length || s.each.length > 20)) { out.push(`step ${n}: each must be a list of 1 to 20 inputs`); return; }
    for (const input of s.each ?? [s.with ?? {}]) {
      for (const k of Object.keys(input)) if (!role.args[k]) out.push(`step ${n}: ${s.do} has no argument "${k}"`);
      for (const k of Object.keys(role.args)) if (!(k in input)) out.push(`step ${n}: ${s.do} needs "${k}"`);
      Object.values(input).forEach((x) => checkRefs(x, n));
    }
    if (s.save) saved.add(s.save);
  });
  if (!v.steps.some((s) => s.expect)) out.push('no "expect" step, so it can never find anything');
  return out;
}

export const neededRoles = (v) => [...new Set(v.steps.filter((s) => s.do).map((s) => s.do))];

export function loadVaccines(only) {
  const dir = new URL('vaccines/', root);
  const all = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const v = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    const bad = vaccineProblems(v);
    if (f !== `${v.id}.json`) bad.push(`file must be named ${v.id}.json`);
    if (bad.length) throw new Error(`vaccines/${f}:\n  ${bad.join('\n  ')}`);
    return v;
  });
  if (!only?.length) return all;
  const missing = only.filter((id) => !all.some((v) => v.id === id));
  if (missing.length) throw new Error(`No vaccine called ${missing.join(', ')}. See: anticorpo list`);
  return all.filter((v) => only.includes(v.id));
}
