#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadVaccines, neededRoles } from '../src/catalog.js';
import { exitCode, runAll } from '../src/engine.js';
import { labMap, verify, withLab, withTools } from '../src/lab.js';
import { checkTarget, mapProblems } from '../src/map.js';
import { agentPrompt } from '../src/prompt.js';

const HELP = `Anticorpo: portable bug tests for any app, in any language.

  anticorpo demo              see it find 12 bugs in a sample shop
  anticorpo prompt            text for your coding agent to write anticorpo.json
  anticorpo check             read the map: what is linked and what can run
  anticorpo run               test your app, running on this computer
  anticorpo list              list the vaccines
  anticorpo verify            prove the vaccines against the sick and healthy apps

Options
  --map <file>          map to use (default: anticorpo.json)
  --only <id,id>        only these vaccines
  --target <url>        use another address than the one in the map
  --allow-host <host>   allow a disposable test server that is not this computer
  --json <file>         also save the result as JSON (includes requests and answers)
  --require <a,b>       verify: fail if one of these languages is missing

Exit codes: 0 immune, 1 bug found, 2 inconclusive or wrong usage`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (n, s) => (color ? `\x1b[${n}m${s}\x1b[0m` : s);
const LOOK = { immune: [32, 'IMMUNE  '], infected: [31, 'INFECTED'], inconclusive: [33, 'UNSURE  '], skipped: [90, 'SKIPPED '] };
const split = (s) => s?.split(',').map((x) => x.trim()).filter(Boolean);

/** The same request repeated in a row becomes one line with a count. */
function traceLines(trace) {
  const lines = [];
  for (const t of trace) {
    const ask = `${t.request}${t.body ? ` ${JSON.stringify(t.body)}` : ''} -> ${t.status ?? t.error}`;
    const last = lines.at(-1);
    if (last?.ask === ask) last.n++; else lines.push({ ask, n: 1, answer: t.answer ?? '' });
  }
  return lines.map(({ ask, n, answer }) => (n > 1 ? `${n} times: ${ask}` : `${ask} ${answer}`));
}

function print(results, { trace = true } = {}) {
  for (const r of results) {
    console.log(`${paint(...LOOK[r.result])}  ${r.id}${r.rounds > 1 ? paint(90, ` (${r.rounds} rounds)`) : ''}`);
    if (r.reason) console.log(`          ${r.reason}`);
    if (r.trace && trace) {
      console.log(paint(90, '          What happened:'));
      for (const line of traceLines(r.trace)) console.log(paint(90, `            ${line}`));
    }
    if (r.fix) console.log(`          Fix: ${r.fix}`);
  }
  const n = (k) => results.filter((r) => r.result === k).length;
  console.log(`\n${n('infected')} infected, ${n('immune')} immune, ${n('inconclusive')} unsure, ${n('skipped')} skipped`);
}

function readMap(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { throw new Error(`I did not find ${file}. To create it: anticorpo prompt`); }
  let map;
  try { map = JSON.parse(text); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
  const { problems, warnings } = mapProblems(map);
  if (problems.length) throw new Error(`${file} needs changes:\n  ${problems.join('\n  ')}`);
  return { map, warnings };
}

async function main() {
  const { values: o, positionals: [cmd, ...extra] } = parseArgs({
    allowPositionals: true,
    options: {
      map: { type: 'string', default: 'anticorpo.json' }, only: { type: 'string' }, target: { type: 'string' },
      'allow-host': { type: 'string' }, json: { type: 'string' }, require: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (o.help || !cmd) { console.log(HELP); return 0; }
  if (extra.length) throw new Error(`Unexpected: ${extra.join(' ')}. See: anticorpo --help`);
  const vaccines = loadVaccines(split(o.only));

  if (cmd === 'list') {
    for (const v of vaccines) console.log(`${v.id.padEnd(20)} ${v.title}`);
    return 0;
  }
  if (cmd === 'prompt') { console.log(agentPrompt()); return 0; }
  if (cmd === 'demo') {
    await withTools(async (tool) => {
      for (const [title, sick] of [['A sample shop with bugs', vaccines.map((v) => v.id)], ['The same shop, cured', []]]) {
        console.log(`\n${paint(1, title)}\n`);
        print(await withLab(tool('node'), sick, (origin) => runAll(vaccines, labMap('node'), origin)), { trace: false });
      }
    });
    console.log('\nNow your app: anticorpo prompt');
    return 0;
  }
  if (cmd === 'verify') {
    const { failures, tested } = await verify(vaccines, { require: split(o.require), say: console.log });
    for (const f of failures) console.log(paint(31, `FAILED  ${f}`));
    if (!failures.length) console.log(`All vaccines proved in: ${tested.join(', ')}`);
    return failures.length ? 1 : 0;
  }
  if (cmd === 'check') {
    const { map, warnings } = readMap(o.map);
    console.log('Is this right? Each role should be the request that really does it.\n');
    for (const [name, m] of Object.entries(map.roles)) console.log(`  ${name.padEnd(16)} ${m.method} ${m.path}`);
    if (warnings.length) console.log(`\nWorth a look:\n  ${warnings.join('\n  ')}`);
    const ready = vaccines.filter((v) => neededRoles(v).every((r) => map.roles[r]));
    console.log(`\n${ready.length} of ${vaccines.length} vaccines can run${ready.length ? `: ${ready.map((v) => v.id).join(', ')}` : ''}`);
    if (map.confirmed !== true) console.log('\nIf it is right, change "confirmed" to true in the map.');
    return 0;
  }
  if (cmd === 'run') {
    const { map } = readMap(o.map);
    if (map.confirmed !== true) throw new Error('Nobody confirmed this map yet. Read it with: anticorpo check\nThen change "confirmed" to true.');
    const origin = checkTarget(o.target ?? map.target, o['allow-host']);
    const results = await runAll(vaccines, map, origin);
    print(results);
    if (o.json) writeFileSync(o.json, `${JSON.stringify({ target: origin, results }, null, 2)}\n`);
    return exitCode(results);
  }
  throw new Error(`I do not know "${cmd}". See: anticorpo --help`);
}

main().then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 2; });
