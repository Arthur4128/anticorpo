"""Sample shop for Anticorpo. Python, SQLite on disk, money in cents, every write is a POST.

SICK=oversell,cents-drift turns bugs on. They are here on purpose: never copy them.
"""
import json
import os
import sqlite3
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SICK = set(filter(None, os.environ.get("SICK", "").split(",")))
FILE = os.path.join(tempfile.mkdtemp(prefix="anticorpo-lab-"), "shop.db")
SCHEMA = """
PRAGMA journal_mode = WAL;
CREATE TABLE product (id INTEGER PRIMARY KEY, price TEXT, stock INTEGER);
CREATE TABLE orders (id INTEGER PRIMARY KEY, product INTEGER, quantity INTEGER, total INTEGER, state TEXT, event_at INTEGER);
CREATE TABLE charge (id INTEGER PRIMARY KEY, order_id INTEGER, idem TEXT, amount INTEGER, refunded INTEGER DEFAULT 0);
CREATE TABLE account (id INTEGER PRIMARY KEY, email TEXT, balance INTEGER DEFAULT 0);
CREATE TABLE deposit (event TEXT);
CREATE TABLE coupon (id INTEGER PRIMARY KEY, uses_left INTEGER);
"""


class Refused(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def connect():
    db = sqlite3.connect(FILE, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA synchronous = OFF")
    return db


def one(db, sql, *args):
    row = db.execute(sql, args).fetchone()
    if row is None:
        raise Refused(404, "not found")
    return row


def gap():
    time.sleep(0.01)


def insert(db, sql, *args):
    return db.execute(sql, args).lastrowid


def product_new(db, b):
    return {"id": insert(db, "INSERT INTO product (price, stock) VALUES (?, ?)", b["unit_price"], b["stock"])}


def product_get(db, b):
    return dict(one(db, "SELECT * FROM product WHERE id = ?", b["id"]))


def order_new(db, b):
    qty = b["qty"]
    if not isinstance(qty, int) or (qty < 1 and "negative-quantity" not in SICK):
        raise Refused(400, "invalid quantity")
    p = one(db, "SELECT * FROM product WHERE id = ?", b["product_id"])
    if p["stock"] < qty:
        raise Refused(409, "out of stock")
    gap()
    db.execute("UPDATE product SET stock = stock - ? WHERE id = ?", (qty, p["id"]))
    if "cents-drift" in SICK:
        cents = int(float(p["price"]) * 100)  # 1.15 becomes 114
    else:
        units, _, rest = p["price"].partition(".")
        cents = int(units) * 100 + int((rest + "00")[:2])
    total = cents * qty
    oid = insert(db, "INSERT INTO orders (product, quantity, total, state, event_at) VALUES (?, ?, ?, 'open', 0)", p["id"], qty, total)
    return {"id": oid, "total_cents": total}


def order_get(db, b):
    o = dict(one(db, "SELECT * FROM orders WHERE id = ?", b["id"]))
    o["charges"] = [dict(r) for r in db.execute("SELECT * FROM charge WHERE order_id = ?", (b["id"],))]
    return o


def order_cancel(db, b):
    o = one(db, "SELECT * FROM orders WHERE id = ?", b["id"])
    if o["state"] == "cancelled" and "double-cancel" not in SICK:
        return {"state": "cancelled"}  # unlike the Node shop, repeating is fine and changes nothing
    db.execute("UPDATE orders SET state = 'cancelled' WHERE id = ?", (o["id"],))
    db.execute("UPDATE product SET stock = stock + ? WHERE id = ?", (o["quantity"], o["product"]))
    return {"state": "cancelled"}


def charge_new(db, b):
    o = one(db, "SELECT * FROM orders WHERE id = ?", b["order_id"])
    old = db.execute("SELECT * FROM charge WHERE order_id = ?", (o["id"],)).fetchone()
    if old and "retry-charge" not in SICK:
        if old["idem"] == b["idempotency_key"]:
            return {"id": old["id"]}
        raise Refused(409, "already paid")
    if b["amount_cents"] != o["total"]:
        raise Refused(400, "wrong amount")
    gap()
    return {"id": insert(db, "INSERT INTO charge (order_id, idem, amount) VALUES (?, ?, ?)", o["id"], b["idempotency_key"], o["total"])}


def charge_get(db, b):
    return dict(one(db, "SELECT * FROM charge WHERE id = ?", b["id"]))


def charge_refund(db, b):
    c = one(db, "SELECT * FROM charge WHERE id = ?", b["id"])
    if c["refunded"] + b["amount_cents"] > c["amount"] and "double-refund" not in SICK:
        raise Refused(409, "already refunded")
    db.execute("UPDATE charge SET refunded = refunded + ? WHERE id = ?", (b["amount_cents"], c["id"]))
    return {}


def hook(db, b):
    if b["type"] == "deposit":
        one(db, "SELECT id FROM account WHERE id = ?", b["account_id"])
        seen = db.execute("SELECT 1 FROM deposit WHERE event = ?", (b["event_id"],)).fetchone()
        if not seen or "duplicate-deposit" in SICK:
            db.execute("INSERT INTO deposit VALUES (?)", (b["event_id"],))
            db.execute("UPDATE account SET balance = balance + ? WHERE id = ?", (b["amount_cents"], b["account_id"]))
        return {}
    o = one(db, "SELECT * FROM orders WHERE id = ?", b["order_id"])
    if b["created"] > o["event_at"] or "late-event" in SICK:
        state = {"charge.succeeded": "paid", "charge.pending": "awaiting"}[b["type"]]
        db.execute("UPDATE orders SET state = ?, event_at = ? WHERE id = ?", (state, b["created"], o["id"]))
    return {}


def account_new(db, b):
    email = b["email"] if "email-case" in SICK else b["email"].lower()
    old = db.execute("SELECT id FROM account WHERE email = ?", (email,)).fetchone()
    return {"id": old["id"] if old else insert(db, "INSERT INTO account (email) VALUES (?)", email)}


def account_get(db, b):
    return dict(one(db, "SELECT * FROM account WHERE id = ?", b["id"]))


def transfer(db, b):
    a = one(db, "SELECT * FROM account WHERE id = ?", b["from"])
    if b["cents"] < 1 or a["balance"] < b["cents"]:
        raise Refused(409, "not enough money")
    gap()
    db.execute("UPDATE account SET balance = balance - ? WHERE id = ?", (b["cents"], b["from"]))
    db.execute("UPDATE account SET balance = balance + ? WHERE id = ?", (b["cents"], b["to"]))
    return {}


def coupon_new(db, b):
    return {"code": insert(db, "INSERT INTO coupon (uses_left) VALUES (?)", b["max_uses"])}


def coupon_use(db, b):
    if one(db, "SELECT * FROM coupon WHERE id = ?", b["code"])["uses_left"] < 1:
        raise Refused(409, "already used")
    gap()
    db.execute("UPDATE coupon SET uses_left = uses_left - 1 WHERE id = ?", (b["code"],))
    return {}


# path: (function, the bug that removes its transaction)
ROUTES = {
    "/api/product/new": (product_new, None), "/api/product/get": (product_get, None),
    "/api/order/new": (order_new, "oversell"), "/api/order/get": (order_get, None), "/api/order/cancel": (order_cancel, None),
    "/api/charge/new": (charge_new, "double-click-charge"), "/api/charge/get": (charge_get, None), "/api/charge/refund": (charge_refund, None),
    "/api/hook": (hook, None),
    "/api/account/new": (account_new, None), "/api/account/get": (account_get, None),
    "/api/transfer": (transfer, "overdraw"),
    "/api/coupon/new": (coupon_new, None), "/api/coupon/use": (coupon_use, "coupon-reuse"),
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path not in ROUTES:
            return self.reply(404, {"error": "no such route"})
        run, race = ROUTES[self.path]
        db = connect()
        try:
            atomic = race not in SICK
            if atomic:
                db.execute("BEGIN IMMEDIATE")  # one writer at a time, from the check to the write
            try:
                result = run(db, body)
            except BaseException:
                if atomic:
                    db.execute("ROLLBACK")
                raise
            if atomic:
                db.execute("COMMIT")
            self.reply(200, {"data": result})
        except Refused as e:
            self.reply(e.status, {"error": str(e)})
        except Exception as e:
            self.reply(500, {"error": repr(e)})
        finally:
            db.close()

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    request_queue_size = 64


if __name__ == "__main__":
    setup = connect()
    setup.executescript(SCHEMA)
    setup.close()
    Server(("127.0.0.1", int(os.environ.get("PORT", "4102"))), Handler).serve_forever()
