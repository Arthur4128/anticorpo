# WooCommerce

The first real app tested with Anticorpo: WooCommerce 11.4.2 on WordPress 7.2, in a local copy with fake data (January 1, 2027).

There are two maps because there are two ways in. [shopper.json](shopper.json) opens a cart, adds the product and checks out, each buyer with their own cart. [admin.json](admin.json) uses the store management API.

| Vaccine | Shopper | Admin |
|---|---|---|
| cents-drift | immune | immune |
| negative-quantity | immune | **infected**: an order for -3 was accepted and stock went from 5 to 8 |
| oversell | immune in 5 rounds of 8 buyers | not tested |
| double-cancel | no role | immune |
| double-refund | no role | immune |
| email-case | no role | immune |

**Control:** with WooCommerce's own stock reservation turned off, oversell was found at once: 4 buyers got the last unit. So the "immune" above comes from that protection, not from a blind test.

**How to read the infected one:** it needs the permission to manage the store, so it is not something a customer can do. It matters to integrations that send orders through that API.

**Limits:** it ran on SQLite through WordPress Playground, not on MySQL as most stores do. Races may behave differently there.

To repeat, use a disposable store on this computer, enable bank transfer, set `WOO_AUTH` to the value of an `Authorization` header accepted for an administrator, and review the map. In our run, a small test-only plugin did the login instead.
