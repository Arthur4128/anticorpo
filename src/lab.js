import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAll } from './engine.js';

const dir = fileURLToPath(new URL('../lab/', import.meta.url));
const works = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;

const given = new Set();
async function freePort() {
  for (;;) {
    const port = await new Promise((ok, no) => {
      const s = createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); });
    });
    // Labs start side by side: never hand the same port to two of them.
    if (!given.has(port)) { given.add(port); return port; }
  }
}

/** Run jobs side by side, a few at a time so the races stay realistic. */
async function pool(jobs, size = Math.min(4, availableParallelism())) {
  const queue = [...jobs];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await queue.shift()(); }));
}

/** Command that starts each lab app, or null when the language is not installed. */
const languages = {
  node: () => [process.execPath, [join(dir, 'node/app.js')]],
  python: () => {
    const py = ['python3', 'python'].find((c) => works(c, ['-c', 'import sys; sys.exit(sys.version_info < (3, 9))']));
    return py ? [py, [join(dir, 'python/app.py')]] : null;
  },
  go: (tmp) => {
    if (!works('go', ['version'])) return null;
    const exe = join(tmp, process.platform === 'win32' ? 'lab.exe' : 'lab');
    const built = spawnSync('go', ['build', '-o', exe, 'app.go'], { cwd: join(dir, 'go'), encoding: 'utf8' });
    if (built.status !== 0) throw new Error(`lab/go did not compile:\n${built.stderr}`);
    return [exe, []];
  },
};
export const labNames = Object.keys(languages);
export const labMap = (name) => JSON.parse(readFileSync(join(dir, name, 'anticorpo.json'), 'utf8'));

/** Start a lab app with the given bugs, use it, and always stop it. */
export async function withLab([cmd, args], sick, use) {
  const port = await freePort();
  const tmp = mkdtempSync(join(tmpdir(), 'anticorpo-lab-'));
  const child = spawn(cmd, args, { env: { ...process.env, PORT: String(port), SICK: sick.join(','), TMPDIR: tmp, TEMP: tmp, TMP: tmp }, stdio: ['ignore', 'ignore', 'pipe'] });
  let log = '', dead = false;
  child.stderr.on('data', (d) => { log = (log + d).slice(-2000); });
  const gone = new Promise((r) => { child.once('exit', () => { dead = true; r(); }); child.once('error', (e) => { log += e.message; dead = true; r(); }); });
  const origin = `http://127.0.0.1:${port}`;
  try {
    for (const end = Date.now() + 15_000; ;) {
      try { await (await fetch(`${origin}/health`)).text(); break; } catch { /* not up yet */ }
      if (dead || Date.now() > end) throw new Error(`The lab app did not start.\n${log}`);
      await new Promise((r) => setTimeout(r, 40));
    }
    return await use(origin);
  } finally {
    if (!dead) child.kill();
    await gone;
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
}

export async function withTools(use) {
  const tmp = mkdtempSync(join(tmpdir(), 'anticorpo-'));
  try { return await use((name) => languages[name](tmp)); } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
}

/**
 * A vaccine is accepted when, in every language, it
 * finds nothing in the healthy app, finds its own bug, and stays quiet about the others.
 */
export async function verify(vaccines, { require = [], say = () => {} } = {}) {
  const failures = [], tested = [];
  await withTools(async (tool) => {
    const jobs = [], checks = {};
    for (const name of labNames) {
      const cmd = tool(name);
      if (!cmd) {
        say(`${name}: not installed, skipped`);
        if (require.includes(name)) failures.push(`${name} is required but not installed`);
        continue;
      }
      const map = labMap(name);
      checks[name] = 0;
      const expectAll = (results, wanted, label) => {
        for (const r of results) {
          const want = wanted(r.id);
          checks[name]++;
          if (r.result !== want) failures.push(`${name}, ${label}: ${r.id} should be ${want}, was ${r.result}${r.reason ? `: ${r.reason}` : ''}`);
        }
      };
      jobs.push(async () => expectAll(await withLab(cmd, [], (o) => runAll(vaccines, map, o)), () => 'immune', 'healthy app'));
      for (const v of vaccines) jobs.push(async () => {
        const cross = v.crossReacts ?? [];
        const results = await withLab(cmd, [v.id], (o) => runAll(vaccines, map, o));
        expectAll(results, (id) => (id === v.id || cross.includes(id) ? 'infected' : 'immune'), `app with ${v.id}`);
      });
      tested.push(name);
    }
    await pool(jobs);
    for (const name of tested) say(`${name}: ${vaccines.length} vaccines, ${checks[name]} checks`);
  });
  if (!tested.length) failures.push('no language was available to test');
  return { failures, tested };
}
