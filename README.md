# n8n-nodes-dolibarr

An [n8n](https://n8n.io) community node for the [Dolibarr](https://www.dolibarr.org) ERP/CRM REST API, plus a production-style workflow that chases overdue invoices with AI-drafted, human-approved reminders.

![Overdue invoices follow-up workflow](docs/overdue-invoices-follow-up.png)

## The node

| Resource | Operations |
|---|---|
| Third party | Create, Get, Get many, Update |
| Invoice | Create (with lines, optional validation), Get many (status, customer, SQL filters), Validate, Get PDF (download or regenerate) |
| Product | Get, Get many |
| Ticket | Create (customer notification off by default), Get, Get many |

- Credential: Dolibarr URL + API key (sent as the `DOLAPIKEY` header), with a built-in connection test.
- "Return all" pages through results with a fixed page size, because Dolibarr computes the offset as `page * limit`. Empty pages, which Dolibarr returns as 404, end the list instead of failing.
- Errors show Dolibarr's own message without the Restler status prefix.
- IDs are validated before they are used in a URL path.
- `usableAsTool`: an AI Agent node can call it directly.

## Example: overdue invoices follow-up

[`examples/overdue-invoices-follow-up.json`](examples/overdue-invoices-follow-up.json) runs every weekday at 9:00 (Europe/Madrid):

1. **Collect.** It fetches unpaid invoices, open follow-up tickets and customers from Dolibarr.
2. **Classify.** Each overdue invoice gets a stage:
   - *watch* under 7 days;
   - *reminder* from 7 days;
   - *escalation* from 30 days, or when the customer has no email.
3. **Daily summary.** The team gets one email with every overdue invoice, grouped by customer.
4. **Reminder.** Claude drafts a polite email for the customer. The team approves or rejects it from their inbox (n8n *Send and Wait*). If approved, the customer receives it with the invoice PDF attached. Either way, a ticket records what happened.
5. **Escalation.** A high-priority ticket is opened for the customer.
6. **No duplicates.** An invoice with an open follow-up ticket is skipped, so the daily run never repeats a reminder or a ticket. Closing the ticket re-enables it.
7. **Errors.** Dolibarr calls retry 3 times. If the run still fails, [`examples/error-alert.json`](examples/error-alert.json), set as the error workflow, emails the team the failing node, the error and a link to the execution.

The thresholds and email addresses live in the *Config* node.

## Try it locally

Requires Node 20+ and Docker.

```bash
npm install
npm test                      # builds and runs the property tests
cd dev && docker compose up -d
```

| Service | URL |
|---|---|
| Dolibarr 22 | http://127.0.0.1:8089 (admin / admin1234, local only) |
| n8n, with this node loaded | http://127.0.0.1:5679 |
| Mailpit (catches every email) | http://127.0.0.1:8025 |
| Anthropic API mock | `http://anthropic-mock:8080` inside the Docker network |

Setup:

1. In Dolibarr, generate an API key for the admin user.
2. In n8n, create these credentials:
   - **Dolibarr**: URL `http://dolibarr`, plus the key from step 1.
   - **SMTP**: host `mailpit`, port `1025`, no TLS.
   - **Anthropic**: point it at the mock, or use a real key.
3. Import the two example workflows.

`dev/build_examples.py` regenerates the example JSON files.

## Tests

- **Property tests** ([fast-check](https://fast-check.dev)) cover:
  - URL handling;
  - error cleaning;
  - ID validation;
  - date conversion;
  - pagination, compared with a naive slice for any page size and limit.
- **End-to-end:** `dev/e2e/workflow.json` exercises every operation against the Dockerised Dolibarr.
- **Follow-up workflow:** tested against the same environment. The runs covered approve and reject, a second run producing no duplicates, and the error alert.

## License

MIT
