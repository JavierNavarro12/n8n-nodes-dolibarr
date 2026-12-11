"""Builds the example workflows in ../examples. Run: python3 dev/build_examples.py"""
import json
from pathlib import Path

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"
DOLIBARR = {"dolibarrApi": {"id": "dolibarrLocal", "name": "Dolibarr local"}}
SMTP = {"smtp": {"id": "mailpitSmtp", "name": "SMTP"}}
ANTHROPIC = {"anthropicApi": {"id": "anthropicMock", "name": "Anthropic"}}
RETRY = {"retryOnFail": True, "maxTries": 3, "waitBetweenTries": 5000}


def node(name, type_, version, x, y, parameters, **extra):
    return {"id": name.lower().replace(" ", "-"), "name": name, "type": type_, "typeVersion": version,
            "position": [x, y], "parameters": parameters, **extra}


def cond(left, op, right=None, type_="string"):
    c = {"id": f"{left}-{op}", "leftValue": left, "operator": {"type": type_, "operation": op}}
    if right is not None:
        c["rightValue"] = right
    else:
        c["operator"]["singleValue"] = True
    return {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict", "version": 2},
            "conditions": [c], "combinator": "and"}


def dolibarr(name, x, y, parameters, **extra):
    return node(name, "CUSTOM.dolibarr", 1, x, y, parameters, credentials=DOLIBARR, **extra)


CLASSIFY = """// One item per overdue invoice, with its stage and whether a follow-up ticket is already open.
const cfg = $('Config').first().json;
const DAY = 86400;
const today = $today.toSeconds();
const openSubjects = new Set($('Open follow-up tickets').all().map((t) => t.json.subject).filter(Boolean));
const customers = new Map($('Customers').all().map((c) => [Number(c.json.id), c.json]));

const out = [];
for (const { json: inv } of $('Unpaid invoices').all()) {
  const due = Number(inv.date_lim_reglement);
  if (!due || due >= today) continue;
  const daysOverdue = Math.round((today - due) / DAY);
  const customer = customers.get(Number(inv.socid)) ?? {};
  let stage = 'watch';
  if (daysOverdue >= cfg.escalateAfterDays) stage = 'escalation';
  else if (daysOverdue >= cfg.remindAfterDays) stage = customer.email ? 'reminder' : 'escalation';
  const ticketSubject = `Overdue ${stage}: ${inv.ref}`;
  out.push({
    json: {
      invoiceId: Number(inv.id),
      ref: inv.ref,
      customerId: Number(inv.socid),
      customerName: customer.name ?? `#${inv.socid}`,
      customerEmail: customer.email || null,
      dueDate: DateTime.fromSeconds(due).toISODate(),
      daysOverdue,
      remaining: Number(inv.remaintopay ?? inv.total_ttc),
      stage,
      ticketSubject,
      alreadyHandled: openSubjects.has(ticketSubject),
    },
  });
}
return out;"""

SUMMARY = """// One email-ready summary: overdue amount per customer, oldest first.
const rows = $input.all().map((i) => i.json);
const byCustomer = new Map();
for (const r of rows) {
  const c = byCustomer.get(r.customerName) ?? { invoices: 0, remaining: 0, oldest: 0 };
  c.invoices += 1;
  c.remaining += r.remaining;
  c.oldest = Math.max(c.oldest, r.daysOverdue);
  byCustomer.set(r.customerName, c);
}
const eur = (n) => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const lines = [...byCustomer.entries()]
  .sort((a, b) => b[1].oldest - a[1].oldest)
  .map(([name, c]) => `<tr><td>${name}</td><td>${c.invoices}</td><td style="text-align:right">${eur(c.remaining)}</td><td>${c.oldest} days</td></tr>`)
  .join('');
const total = rows.reduce((s, r) => s + r.remaining, 0);
return [{
  json: {
    count: rows.length,
    total: eur(total),
    html: `<p>${rows.length} overdue invoices, ${eur(total)} pending.</p>
<table border="1" cellpadding="6" cellspacing="0"><tr><th>Customer</th><th>Invoices</th><th>Pending</th><th>Oldest</th></tr>${lines}</table>`,
  },
}];"""

PARSE_DRAFT = """// Claude answers with {"subject", "body"}; anything else stops this item with a clear error.
const text = $json.merged_response ?? '';
let draft;
try {
  draft = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim());
} catch (e) {
  throw new Error(`The model did not return JSON: ${text.slice(0, 200)}`);
}
if (!draft.subject || !draft.body) throw new Error('The draft needs a subject and a body');
return { json: { ...$('Classify').item.json, draftSubject: draft.subject, draftBody: draft.body } };"""

DRAFT_PROMPT = """Invoice: {{ $json.ref }}
Customer: {{ $json.customerName }}
Amount pending: {{ $json.remaining.toFixed(2) }} EUR
Due date: {{ $json.dueDate }} ({{ $json.daysOverdue }} days ago)"""

DRAFT_SYSTEM = """You write payment reminders for a small company. Write in Spanish, in a friendly and brief tone (under 120 words), \
mention the invoice reference, amount and due date, say the invoice is attached, and offer to help if there is a problem. \
Do not invent bank details or penalties. Answer only with JSON: {"subject": "...", "body": "..."}."""

cfg = node("Config", "n8n-nodes-base.set", 3.4, 220, 300, {
    "assignments": {"assignments": [
        {"id": "team", "name": "teamEmail", "value": "finance@demo.test", "type": "string"},
        {"id": "from", "name": "fromEmail", "value": "billing@demo.test", "type": "string"},
        {"id": "remind", "name": "remindAfterDays", "value": 7, "type": "number"},
        {"id": "escalate", "name": "escalateAfterDays", "value": 30, "type": "number"},
    ]},
    "options": {},
})

nodes = [
    node("Every weekday at 9:00", "n8n-nodes-base.scheduleTrigger", 1.2, 0, 300,
         {"rule": {"interval": [{"field": "cronExpression", "expression": "0 9 * * 1-5"}]}}),
    cfg,
    dolibarr("Unpaid invoices", 440, 300,
             {"resource": "invoice", "operation": "getMany", "returnAll": True, "filters": {"status": "unpaid"}}, **RETRY),
    dolibarr("Open follow-up tickets", 660, 300,
             {"resource": "ticket", "operation": "getMany", "returnAll": True,
              "filters": {"sqlfilters": "(t.fk_statut:<:8) and (t.subject:like:'Overdue %')"}},
             executeOnce=True, alwaysOutputData=True, **RETRY),
    dolibarr("Customers", 880, 300,
             {"resource": "thirdParty", "operation": "getMany", "returnAll": True, "filters": {"mode": 1}},
             executeOnce=True, alwaysOutputData=True, **RETRY),
    node("Classify", "n8n-nodes-base.code", 2, 1100, 300, {"jsCode": CLASSIFY}),
    node("Summary by customer", "n8n-nodes-base.code", 2, 1320, 100, {"jsCode": SUMMARY}),
    node("Email summary to team", "n8n-nodes-base.emailSend", 2.1, 1540, 100, {
        "fromEmail": "={{ $('Config').first().json.fromEmail }}",
        "toEmail": "={{ $('Config').first().json.teamEmail }}",
        "subject": "=Overdue invoices: {{ $json.count }} ({{ $json.total }})",
        "emailFormat": "html",
        "html": "={{ $json.html }}",
        "options": {"appendAttribution": False},
    }, credentials=SMTP),
    node("Needs action", "n8n-nodes-base.filter", 2.2, 1320, 400, {
        "conditions": {
            "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict", "version": 2},
            "conditions": [
                {"id": "stage", "leftValue": "={{ $json.stage }}", "rightValue": "watch",
                 "operator": {"type": "string", "operation": "notEquals"}},
                {"id": "handled", "leftValue": "={{ $json.alreadyHandled }}",
                 "operator": {"type": "boolean", "operation": "false", "singleValue": True}},
            ],
            "combinator": "and",
        },
        "options": {},
    }),
    node("Stage", "n8n-nodes-base.switch", 3.2, 1540, 400, {
        "rules": {"values": [
            {"conditions": cond("={{ $json.stage }}", "equals", "reminder"), "renameOutput": True, "outputKey": "Reminder"},
            {"conditions": cond("={{ $json.stage }}", "equals", "escalation"), "renameOutput": True, "outputKey": "Escalation"},
        ]},
        "options": {},
    }),
    node("Draft reminder with Claude", "@n8n/n8n-nodes-langchain.anthropic", 1, 1760, 300, {
        "resource": "text", "operation": "message",
        "modelId": {"__rl": True, "mode": "id", "value": "claude-sonnet-5-5"},
        "messages": {"values": [{"content": "=" + DRAFT_PROMPT, "role": "user"}]},
        "options": {"system": DRAFT_SYSTEM, "maxTokens": 600, "includeMergedResponse": True},
    }, credentials=ANTHROPIC, **RETRY),
    node("Parse draft", "n8n-nodes-base.code", 2, 2040, 300, {"mode": "runOnceForEachItem", "jsCode": PARSE_DRAFT}),
    node("Ask team to approve", "n8n-nodes-base.emailSend", 2.1, 2260, 300, {
        "operation": "sendAndWait",
        "fromEmail": "={{ $('Config').first().json.fromEmail }}",
        "toEmail": "={{ $('Config').first().json.teamEmail }}",
        "subject": "=Approve reminder for {{ $json.ref }} ({{ $json.customerName }})",
        "message": "=To: {{ $json.customerEmail }}\nSubject: {{ $json.draftSubject }}\n\n{{ $json.draftBody }}",
        "approvalOptions": {"values": {"approvalType": "double", "approveLabel": "Send it", "disapproveLabel": "Don't send"}},
        "options": {"limitWaitTime": {"values": {"limitType": "afterTimeInterval", "resumeAmount": 1, "resumeUnit": "days"}},
                    "appendAttribution": False},
    }, credentials=SMTP),
    node("Approved?", "n8n-nodes-base.if", 2.2, 2480, 300, {
        "conditions": cond("={{ $json.data?.approved }}", "true", type_="boolean"), "options": {},
    }),
    dolibarr("Invoice PDF", 2700, 200,
             {"resource": "invoice", "operation": "getPdf", "id": "={{ $('Parse draft').item.json.invoiceId }}", "generate": True},
             **RETRY),
    node("Email customer", "n8n-nodes-base.emailSend", 2.1, 2920, 200, {
        "fromEmail": "={{ $('Config').first().json.fromEmail }}",
        "toEmail": "={{ $('Parse draft').item.json.customerEmail }}",
        "subject": "={{ $('Parse draft').item.json.draftSubject }}",
        "emailFormat": "text",
        "text": "={{ $('Parse draft').item.json.draftBody }}",
        "options": {"attachments": "data", "appendAttribution": False},
    }, credentials=SMTP),
    dolibarr("Log reminder in Dolibarr", 3140, 300, {
        "resource": "ticket", "operation": "create",
        "subject": "={{ $('Parse draft').item.json.ticketSubject }}",
        "message": "={{ $('Ask team to approve').item.json.data?.approved ? 'Reminder emailed to ' + $('Parse draft').item.json.customerEmail + ' with the invoice attached.' : 'Reminder drafted but not approved by the team. No email was sent.' }}\n\n{{ $('Parse draft').item.json.draftSubject }}\n{{ $('Parse draft').item.json.draftBody }}",
        "additionalFields": {"fk_soc": "={{ $('Parse draft').item.json.customerId }}", "type_code": "COM", "severity_code": "LOW"},
    }, **RETRY),
    dolibarr("Escalation ticket", 1760, 520, {
        "resource": "ticket", "operation": "create",
        "subject": "={{ $json.ticketSubject }}",
        "message": "=Invoice {{ $json.ref }} ({{ $json.customerName }}) is {{ $json.daysOverdue }} days overdue. Pending: {{ $json.remaining.toFixed(2) }} EUR, due on {{ $json.dueDate }}.{{ $json.customerEmail ? '' : ' The customer has no email address, so no reminder could be sent.' }}",
        "additionalFields": {"fk_soc": "={{ $json.customerId }}", "type_code": "COM", "severity_code": "HIGH"},
    }, **RETRY),
]


def link(*names):
    return {"main": [[{"node": n, "type": "main", "index": 0} for n in names]]}


connections = {
    "Every weekday at 9:00": link("Config"),
    "Config": link("Unpaid invoices"),
    "Unpaid invoices": link("Open follow-up tickets"),
    "Open follow-up tickets": link("Customers"),
    "Customers": link("Classify"),
    "Classify": link("Summary by customer", "Needs action"),
    "Summary by customer": link("Email summary to team"),
    "Needs action": link("Stage"),
    "Stage": {"main": [[{"node": "Draft reminder with Claude", "type": "main", "index": 0}],
                       [{"node": "Escalation ticket", "type": "main", "index": 0}]]},
    "Draft reminder with Claude": link("Parse draft"),
    "Parse draft": link("Ask team to approve"),
    "Ask team to approve": link("Approved?"),
    "Approved?": {"main": [[{"node": "Invoice PDF", "type": "main", "index": 0}],
                           [{"node": "Log reminder in Dolibarr", "type": "main", "index": 0}]]},
    "Invoice PDF": link("Email customer"),
    "Email customer": link("Log reminder in Dolibarr"),
}

follow_up = {
    "name": "Overdue invoices follow-up",
    "nodes": nodes,
    "connections": connections,
    "settings": {"executionOrder": "v1", "timezone": "Europe/Madrid", "errorWorkflow": "errorAlert"},
}

error_alert = {
    "name": "Error alert",
    "nodes": [
        node("On workflow error", "n8n-nodes-base.errorTrigger", 1, 0, 0, {}),
        node("Email the team", "n8n-nodes-base.emailSend", 2.1, 240, 0, {
            "fromEmail": "billing@demo.test",
            "toEmail": "finance@demo.test",
            "subject": "=Workflow failed: {{ $json.workflow.name }}",
            "emailFormat": "text",
            "text": "=Node: {{ $json.execution.lastNodeExecuted }}\nError: {{ $json.execution.error.message }}\n{{ $json.execution.error.description ?? '' }}\n\nExecution: {{ $json.execution.url }}",
            "options": {"appendAttribution": False},
        }, credentials=SMTP),
    ],
    "connections": {"On workflow error": link("Email the team")},
    "settings": {"executionOrder": "v1"},
}

for name, wf in [("overdue-invoices-follow-up.json", follow_up), ("error-alert.json", error_alert)]:
    (EXAMPLES / name).write_text(json.dumps(wf, indent=2, ensure_ascii=False) + "\n")
print("ok")
