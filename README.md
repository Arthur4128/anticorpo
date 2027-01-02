# Anticorpo

**One project catches a bug. Every project can become immune.**

Anticorpo (Portuguese for *antibody*) is an open collection of tests for everyday bugs: the double charge, the last unit sold twice, the refund paid again. Each test, called a **vaccine**, is written once and runs against any app with an HTTP API that answers in JSON, in any language.

[Leia em português](README.pt-BR.md)

## See it work

You need [Node.js](https://nodejs.org) 22 or newer. Nothing else is installed.

```
npx github:Arthur4128/anticorpo demo
```

It starts a sample shop with 12 bugs, finds them, and then tests the cured version:

```
INFECTED  coupon-reuse
          a single-use coupon worked more than once (expected uses.ok to be exactly 1, got 6)
          Fix: Count the use in one atomic statement that also checks the limit, or insert
          the use under a unique constraint.
```

## Test your app

1. **Link it once.** Run `npx github:Arthur4128/anticorpo prompt` and give the text to your coding agent. It reads your routes and writes `anticorpo.json`, which says which request plays each role, such as "create an order". You can also write it by hand: see an [example](lab/node/anticorpo.json).
2. **Read the link.** Run `npx github:Arthur4128/anticorpo check`. If it is right, change `confirmed` to `true`.
3. **Run it** with your app on this computer:

```
npx github:Arthur4128/anticorpo run
```

From then on there is no AI involved. When a bug is found, you get every request that led to it. The exit code is 1, so it also works in CI.

**Use a copy with disposable data.** Anticorpo creates products, orders, charges and accounts, and does not delete them. It refuses addresses outside your computer unless you name the host with `--allow-host`. Keep real payment and email providers disconnected.

## Vaccines

| Vaccine | The bug |
|---|---|
| [cents-drift](vaccines/cents-drift.json) | The total is off by a fraction of a cent |
| [coupon-reuse](vaccines/coupon-reuse.json) | A single-use coupon is used several times |
| [double-cancel](vaccines/double-cancel.json) | Cancelling twice returns the stock twice |
| [double-click-charge](vaccines/double-click-charge.json) | A double click charges the customer twice |
| [double-refund](vaccines/double-refund.json) | A refund is paid out twice |
| [duplicate-deposit](vaccines/duplicate-deposit.json) | The same deposit notice is credited twice |
| [email-case](vaccines/email-case.json) | One person gets two accounts by typing a capital letter |
| [late-event](vaccines/late-event.json) | An old notice undoes a newer one |
| [negative-quantity](vaccines/negative-quantity.json) | An order for minus three units is accepted |
| [overdraw](vaccines/overdraw.json) | Simultaneous transfers spend the same money twice |
| [oversell](vaccines/oversell.json) | The last unit is sold more than once |
| [retry-charge](vaccines/retry-charge.json) | A retry charges the customer twice |

Your app does not need to be a shop. Vaccines whose roles you do not have are skipped.

## Why believe a vaccine

A vaccine only enters the collection if it proves itself in three sample apps that share nothing: Node in memory with REST, Python with SQLite, and Go with a single RPC address. In each one it must:

- find nothing in the healthy app;
- find its own bug when that bug is turned on;
- stay quiet when a different bug is turned on, except for relatives it declares.

Run it yourself with `anticorpo verify`. Each vaccine also tries the normal path first. If a normal order fails, the answer is **unsure**, never "immune".

## Limits

- **Immune means "not found", not "impossible".** Bugs of timing depend on luck, so those vaccines repeat 5 rounds, and can still miss.
- **It is only as right as the link.** A role linked to the wrong request gives a wrong answer. That is why a person confirms it.
- **Several users, with limits.** A role can open its own session in several requests, such as a guest cart. Keeping one person signed in across different roles is not supported yet.
- **It is new.** Outside the sample apps, it was tested on one real app, [WooCommerce](examples/woocommerce/README.md). These 12 are well-known kinds of bug, not copies of specific incidents.

## Had a bug that others could catch?

[Tell the story](https://github.com/Arthur4128/anticorpo/issues/new?template=bug.yml), no code needed, or [write the vaccine](docs/writing-a-vaccine.md). A vaccine is a JSON file with no code inside and cannot choose which address is called.

## Similar projects

[incident2chaos](https://github.com/yogeshramaswamy608/incident2chaos) turns outage reports into infrastructure experiments. [Nuclei](https://github.com/projectdiscovery/nuclei) has community templates for security holes. Anticorpo looks at the logic of the app.

## License

[MIT](LICENSE)
