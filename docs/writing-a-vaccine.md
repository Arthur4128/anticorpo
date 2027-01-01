# Writing a vaccine

A vaccine is one JSON file in `vaccines/`, with the same name as its `id`. It describes what people do, never routes or code. Start from a short one, such as [negative-quantity](../vaccines/negative-quantity.json).

## Fields

| Field | Meaning |
|---|---|
| `title` | The bug in one sentence, as the user of the app would see it |
| `story` | How it happens |
| `fix` | What usually cures it |
| `cwe` | Related [CWE](https://cwe.mitre.org) entries, if any |
| `rounds` | Repeat with new data, 1 to 20. Use 5 when the bug depends on timing |
| `crossReacts` | Other vaccines that also fire when this bug is present |
| `steps` | What to do and what to check |

## Steps

```json
{ "do": "order.create", "with": { "product": "$product.product", "quantity": 1 }, "save": "order" }
```

- `do` is a role from [roles.json](../roles.json). `with` needs all of its arguments.
- `save` keeps the answer. Later, `$order.total` reads it. `$order.ok` is 1 when the app accepted and 0 when it refused.
- `${run}` inside a text is a new random value in each round. Use it in emails and keys.
- A single step must be accepted by the app. Add `"mayFail": true` when a refusal is fine.
- `"times": 6, "parallel": true` sends the same request 6 times together. `"each": [{...}, {...}]` sends different ones. What they save has `ok`, `failed` and `distinct`, for example `$signups.distinct.account`.

There are two kinds of check, both written as `[left, operation, right]` with `equals`, `differs`, `atMost` or `atLeast`:

- `require`: the normal path works. If not, the result is *unsure*.
- `expect`: the bug is absent. If not, the result is *infected*.

Always `require` the normal path before you `expect`. Otherwise a broken app looks immune.

## Prove it

1. Add the bug to the three apps in `lab/`, turned on by `SICK=<your id>`.
2. If you need a new role, add it to `roles.json` and to the three `anticorpo.json` files.
3. Run `node bin/anticorpo.js verify --only <your id>`, then `npm run verify` and `npm test`.

Missing one of the languages? Open the pull request anyway: the checks on GitHub run all three.
