import { roles } from './catalog.js';

export function agentPrompt() {
  const list = Object.entries(roles).map(([name, r]) => {
    const fmt = (o) => Object.entries(o).map(([k, d]) => `${k} (${d})`).join('; ') || 'nothing';
    return `- ${name}: ${r.means}\n    slots: ${fmt(r.args)}\n    returns: ${fmt(r.returns)}`;
  }).join('\n');
  return `Create a file called anticorpo.json in the root of this project. It tells a testing
tool which HTTP request of this app plays each role below. Read the routes and the
handlers in the source code. Do not guess and do not change the app.

Rules
1. Include a role only when the app really has it. Leave the others out.
2. "target" is the address of the app running locally, for example http://127.0.0.1:3000.
3. Use {slot} in "path", "body" (JSON), "form" (form fields) or the "headers" of a role,
   such as "Idempotency-Key": "{key}". Filters: {price|cents},
   {at|unix}, {quantity|string}, {quantity|number}.
4. "returns" says where each value is in the JSON answer: "$.data.id", "$.items.length",
   "$.total_cents|from_cents", "$.refunds.*.amount|sum".
5. If the app answers HTTP 200 even for errors, add "okWhen": {"$.success": true}.
6. If a role takes several requests, such as opening a cart and then paying, list the
   first ones in "before". Each can "save" values for the next ones to use as slots:
   "before": [{ "method": "POST", "path": "/carts", "save": { "cart": "$.id" } }].
   "header.x-token" saves an answer header.
7. Put login headers in "headers" using variables, such as
   "Bearer \${env.TEST_TOKEN}". Never write a real secret in the file.
8. Keep "confirmed": false. A person changes it after reading the file.
9. At the end, list the roles you left out and anything you were not sure about.

Shape
{
  "target": "http://127.0.0.1:3000",
  "confirmed": false,
  "headers": {},
  "roles": {
    "order.create": {
      "method": "POST",
      "path": "/orders",
      "body": { "productId": "{product}", "quantity": "{quantity}" },
      "returns": { "order": "$.id", "total": "$.total" }
    }
  }
}

Roles
${list}
`;
}
