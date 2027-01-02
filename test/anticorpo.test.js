import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { loadVaccines, vaccineProblems } from '../src/catalog.js';
import { compare, exitCode, runAll } from '../src/engine.js';
import { labMap, labNames } from '../src/lab.js';
import { checkTarget, fill, fillPath, mapProblems, pick } from '../src/map.js';

const bin = fileURLToPath(new URL('../bin/anticorpo.js', import.meta.url));
const cli = (args, cwd) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', cwd, env: { ...process.env, NO_COLOR: '1' } });

async function serve(handler, use) {
  const s = createServer(handler);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try { return await use(`http://127.0.0.1:${s.address().port}`); } finally { s.closeAllConnections(); s.close(); }
}
const send = (res, status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
const accountMap = { roles: { 'account.create': { method: 'POST', path: '/a', body: { email: '{email}' }, returns: { account: '$.id' } } } };
const email = loadVaccines(['email-case']);

test('every vaccine and every lab map is valid', () => {
  assert.equal(loadVaccines().length, 12);
  for (const n of labNames) assert.deepEqual(mapProblems(labMap(n)).problems, [], n);
  for (const n of ['admin', 'shopper']) {
    const map = JSON.parse(readFileSync(new URL(`../examples/woocommerce/${n}.json`, import.meta.url), 'utf8'));
    assert.deepEqual(mapProblems(map).problems, [], n);
  }
});

test('a vaccine with a mistake is refused', () => {
  const bad = { id: 'x1', title: 't', story: 's', fix: 'f', steps: [{ do: 'order.read', with: { order: '$nope.order' } }, { do: 'hack', with: {} }] };
  const text = vaccineProblems(bad).join('\n');
  for (const part of ['before it is saved', 'unknown role "hack"', 'no "expect"']) assert.match(text, new RegExp(part));
});

test('slots keep types, filters convert and paths are escaped', () => {
  assert.deepEqual(fill({ a: '{price|cents}', b: '{price|string}', c: 'n {price}' }, { price: 1.15 }), { a: 115, b: '1.15', c: 'n 1.15' });
  assert.equal(fillPath('/x/{order}', { order: '../admin?a=1' }), '/x/..%2Fadmin%3Fa%3D1');
  assert.equal(pick({ a: [{ b: 345 }] }, '$.a.0.b|from_cents'), 3.45);
  assert.equal(pick({ a: [1, 2] }, '$.a.length'), 2);
  assert.equal(pick({}, '$.constructor'), undefined);
});

test('amounts written as text compare by value, other text does not', () => {
  assert.ok(compare('10', 'equals', '10.00'));
  assert.ok(compare('3.45', 'equals', 3.45));
  assert.ok(!compare('3.4499999999999997', 'equals', 3.45));
  assert.ok(compare('007', 'differs', '7'));
  assert.ok(compare('paid', 'differs', 'pending'));
  assert.throws(() => compare('paid', 'atMost', 3));
});

test('only this computer is allowed, unless the exact host is given', () => {
  for (const ok of ['http://localhost:1', 'http://127.0.0.1:1', 'http://[::1]:1']) checkTarget(ok);
  for (const no of ['https://shop.com', 'http://localhost.evil.com', 'http://127.0.0.1@evil.com', 'file:///etc']) assert.throws(() => checkTarget(no));
  checkTarget('https://test.shop.com', 'test.shop.com');
  assert.throws(() => checkTarget('https://shop.com', 'test.shop.com'));
});

test('a path to another server is refused', () => {
  for (const path of ['//evil.com/x', 'http://evil.com', '/\\evil.com']) {
    assert.ok(mapProblems({ roles: { 'account.create': { ...accountMap.roles['account.create'], path } } }).problems.length, path);
  }
});

test('an app that refuses everything is unsure, never immune', async () => {
  await serve((_, res) => send(res, 404, {}), async (origin) => {
    const map = labMap('node');
    const results = await runAll(loadVaccines(), map, origin);
    assert.deepEqual([...new Set(results.map((r) => r.result))], ['inconclusive']);
    assert.equal(exitCode(results), 2);
  });
});

test('a wrong "returns" in the map is unsure, never infected', async () => {
  await serve((_, res) => send(res, 201, { other: 1 }), async (origin) => {
    const [r] = await runAll(email, accountMap, origin);
    assert.equal(r.result, 'inconclusive');
    assert.match(r.reason, /Check "returns"/);
  });
});

test('an app that is off is unsure', async () => {
  const [r] = await runAll(email, accountMap, 'http://127.0.0.1:1');
  assert.equal(r.result, 'inconclusive');
});

test('redirects are not followed', async () => {
  let reached = false;
  await serve((_, res) => { reached = true; send(res, 200, { id: 1 }); }, (other) =>
    serve((_, res) => send(res, 307, {}, { location: other }), (origin) => runAll(email, accountMap, origin)));
  assert.equal(reached, false);
});

test('login headers are sent and stay out of the result', async () => {
  process.env.ANTICORPO_TEST = 'very-secret';
  let got;
  await serve((req, res) => { got = req.headers.authorization; send(res, 201, { id: Math.random() }); }, async (origin) => {
    const results = await runAll(email, { ...accountMap, headers: { Authorization: 'Bearer ${env.ANTICORPO_TEST}' } }, origin);
    assert.equal(got, 'Bearer very-secret');
    assert.equal(results[0].result, 'infected');
    assert.doesNotMatch(JSON.stringify(results), /very-secret/);
    const inRole = { roles: { 'account.create': { ...accountMap.roles['account.create'], headers: { Authorization: 'Role ${env.ANTICORPO_TEST}' } } } };
    await runAll(email, inRole, origin);
    assert.equal(got, 'Role very-secret');
  });
});

test('a role can take several requests and carry values between them', async () => {
  const seen = [];
  await serve(async (req, res) => {
    let text = ''; for await (const c of req) text += c;
    seen.push([req.url, req.headers['x-cart'], text]);
    if (req.url === '/cart') return send(res, 200, { deep: { n: 7 } }, { 'cart-token': 'tok' });
    send(res, 201, { id: seen.length });
  }, async (origin) => {
    const map = { roles: { 'account.create': {
      before: [{ method: 'POST', path: '/cart', save: { cart: 'header.cart-token', num: '$.deep.n' } }],
      method: 'POST', path: '/done/{num}', headers: { 'X-Cart': '{cart}' }, body: { email: '{email}' }, returns: { account: '$.id' } } } };
    assert.deepEqual(mapProblems(map), { problems: [], warnings: [] });
    await runAll(email, map, origin);
    assert.deepEqual(seen[1].slice(0, 2), ['/done/7', 'tok']);
    map.roles['account.create'].before = [];
    assert.match(mapProblems(map).problems.join(), /there is no \{num\}/);
  });
});

test('lists can be added up', () => {
  const data = { refunds: [{ total: '-10.10' }, { total: '-0.20' }], none: [] };
  assert.equal(pick(data, '$.refunds.*.total|sum|abs'), 10.3);
  assert.equal(pick(data, '$.none.*.total|sum'), 0);
  assert.equal(pick(data, '$.refunds.*.other|sum'), undefined);
});

test('roles that are not in the map skip the vaccine', async () => {
  const results = await runAll(loadVaccines(['oversell']), accountMap, 'http://127.0.0.1:1');
  assert.equal(results[0].result, 'skipped');
  assert.equal(exitCode(results), 2);
});

test('the command line asks for a person to confirm the map', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anticorpo-test-'));
  try {
    const file = join(dir, 'anticorpo.json');
    assert.match(cli(['run'], dir).stderr, /anticorpo prompt/);
    writeFileSync(file, JSON.stringify({ target: 'http://127.0.0.1:1', ...accountMap }));
    const no = cli(['run'], dir);
    assert.equal(no.status, 2);
    assert.match(no.stderr, /Nobody confirmed/);
    assert.match(cli(['check'], dir).stdout, /1 of 12 vaccines can run/);
    writeFileSync(file, JSON.stringify({ target: 'https://shop.com', confirmed: true, ...accountMap }));
    assert.match(cli(['run'], dir).stderr, /not this computer/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('the README tells the real number of vaccines', () => {
  for (const f of ['README.md', 'README.pt-BR.md']) {
    const text = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const v of loadVaccines()) assert.ok(text.includes(`vaccines/${v.id}.json`), `${f}: ${v.id}`);
  }
});
