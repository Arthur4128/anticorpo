// Sample shop for Anticorpo. Node, in memory, decimal numbers, REST.
// SICK=oversell,cents-drift turns bugs on. They are here on purpose: never copy them.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const sick = new Set((process.env.SICK ?? '').split(',').filter(Boolean));
const products = new Map(), orders = new Map(), payments = new Map(), accounts = new Map(), coupons = new Map(), deposits = new Set();
const gap = () => new Promise((r) => setTimeout(r, 5)); // the time a database would take

const locks = new Map();
function lock(key, fn) {
  const next = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
  locks.set(key, next);
  return next;
}
const guard = (bug, key, fn) => (sick.has(bug) ? fn() : lock(key, fn));
const fail = (status, error) => { throw Object.assign(new Error(error), { status }); };
const get = (map, id) => map.get(id) ?? fail(404, 'not found');

const routes = {
  'GET /health': () => [200, {}],
  'POST /products': (b) => {
    const p = { id: randomUUID(), price: b.price, stock: b.stock };
    products.set(p.id, p);
    return [201, p];
  },
  'GET /products/:id': (_, id) => [200, get(products, id)],
  'POST /orders': (b) => {
    const p = get(products, b.productId);
    const valid = Number.isInteger(b.quantity) && (b.quantity > 0 || sick.has('negative-quantity'));
    if (!valid) fail(422, 'invalid quantity');
    return guard('oversell', `product ${p.id}`, async () => {
      const { stock } = p;
      if (stock < b.quantity) fail(409, 'out of stock');
      await gap();
      p.stock = stock - b.quantity;
      const total = sick.has('cents-drift') ? p.price * b.quantity : (Math.round(p.price * 100) * b.quantity) / 100;
      const o = { id: randomUUID(), productId: p.id, quantity: b.quantity, total, status: 'pending', eventAt: '' };
      orders.set(o.id, o);
      return [201, o];
    });
  },
  'GET /orders/:id': (_, id) => [200, get(orders, id)],
  'POST /orders/:id/cancel': (_, id) => {
    const o = get(orders, id);
    if (o.status === 'cancelled' && !sick.has('double-cancel')) fail(409, 'already cancelled');
    o.status = 'cancelled';
    get(products, o.productId).stock += o.quantity;
    return [200, o];
  },
  'POST /orders/:id/payments': (b, id, req) => {
    const o = get(orders, id);
    return guard('double-click-charge', `order ${id}`, async () => {
      const key = req.headers['idempotency-key'];
      const earlier = [...payments.values()].find((p) => p.orderId === id);
      if (earlier && !sick.has('retry-charge')) return earlier.key === key ? [200, earlier] : fail(409, 'already paid');
      if (b.amount !== o.total) fail(422, 'wrong amount');
      await gap();
      const p = { id: randomUUID(), orderId: id, key, amount: b.amount, refunded: 0 };
      payments.set(p.id, p);
      return [201, p];
    });
  },
  'GET /orders/:id/payments': (_, id) => [200, { items: [...payments.values()].filter((p) => p.orderId === id) }],
  'GET /payments/:id': (_, id) => [200, get(payments, id)],
  'POST /payments/:id/refunds': (b, id) => {
    const p = get(payments, id);
    if (p.refunded + b.amount > p.amount && !sick.has('double-refund')) fail(409, 'already refunded');
    p.refunded += b.amount;
    return [201, p];
  },
  'POST /webhooks/payments': (b) => {
    const o = get(orders, b.orderId);
    if (b.occurredAt > o.eventAt || sick.has('late-event')) Object.assign(o, { status: b.type, eventAt: b.occurredAt });
    return [200, {}];
  },
  'POST /webhooks/deposits': (b) => {
    const a = get(accounts, b.accountId);
    if (!deposits.has(b.id) || sick.has('duplicate-deposit')) a.balance += b.amount;
    deposits.add(b.id);
    return [200, {}];
  },
  'POST /accounts': (b) => {
    const email = sick.has('email-case') ? b.email : b.email.toLowerCase();
    if ([...accounts.values()].some((a) => a.email === email)) fail(409, 'already registered');
    const a = { id: randomUUID(), email, balance: 0 };
    accounts.set(a.id, a);
    return [201, a];
  },
  'GET /accounts/:id': (_, id) => [200, get(accounts, id)],
  'POST /transfers': (b) => {
    const from = get(accounts, b.from), to = get(accounts, b.to);
    return guard('overdraw', `account ${b.from}`, async () => {
      if (!(b.amount > 0) || from.balance < b.amount) fail(409, 'not enough money');
      await gap();
      from.balance -= b.amount;
      to.balance += b.amount;
      return [201, {}];
    });
  },
  'POST /coupons': (b) => {
    const c = { id: randomUUID(), left: b.uses };
    coupons.set(c.id, c);
    return [201, c];
  },
  'POST /coupons/:id/redeem': (_, id) => {
    const c = get(coupons, id);
    return guard('coupon-reuse', `coupon ${id}`, async () => {
      if (c.left < 1) fail(409, 'already used');
      await gap();
      c.left -= 1;
      return [200, c];
    });
  },
};

createServer(async (req, res) => {
  let status, body;
  try {
    let text = '';
    for await (const chunk of req) text += chunk;
    const [, first, id, last] = req.url.split('/');
    const byId = routes[`${req.method} /${first}/:id${last ? `/${last}` : ''}`];
    const exact = routes[`${req.method} ${req.url}`];
    const handler = exact ?? byId ?? fail(404, 'no such route');
    [status, body] = await handler(text ? JSON.parse(text) : {}, id, req);
  } catch (e) { status = e.status ?? 500; body = { error: e.message }; }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}).listen(Number(process.env.PORT ?? 4101), '127.0.0.1');
