# n8n-nodes-fotoconnect

n8n community nodes for the [FotoConnect](https://www.foto-connect.com)
public API v1: bookings, clients, quotes, invoices, calendar, messages and
webhook triggers for photographers and videographers.

- **FotoConnect** (action node): reads and writes a FotoConnect account.
- **FotoConnect Trigger**: starts a workflow on an event. It creates a webhook
  subscription when the workflow is activated, deletes it when the workflow is
  deactivated, and checks the signature of every delivery.

## Installation

In n8n, open **Settings → Community Nodes**, choose **Install**, enter
`n8n-nodes-fotoconnect` and confirm. The nodes "FotoConnect" and
"FotoConnect Trigger" then appear in the node panel. See n8n's
[community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/)
for details.

The trigger needs an n8n instance that FotoConnect can reach: FotoConnect
delivers only to `https` URLs on port 443 of a public host. On a self-hosted
instance set the environment variable `WEBHOOK_URL` to that public address
(for example `https://n8n.example.com/`, usually behind a reverse proxy) and
restart n8n. n8n Cloud needs no setup.

## Usage examples

### Find a client by e-mail address

Node **FotoConnect**, resource **Client**, operation **Get Many**:

| Input | Value |
| --- | --- |
| Credential | FotoConnect API (token with scope `clients:read`) |
| Return All | off |
| Limit | 1 |
| Filters → Email | `anna@example.com` |

Output: one item per client found, for example

```json
{
  "id": "01939a00-0000-7000-8000-000000000001",
  "display_name": "Beispiel GmbH",
  "type": "company",
  "sources": ["booking"]
}
```

No item when no client has this address.

### Post confirmed bookings to Slack

Node **FotoConnect Trigger**, Events **booking.confirmed** (token scopes
`webhooks:manage` and `bookings:read`), followed by a Slack node. Each
confirmed booking starts the workflow with one item:

```json
{
  "id": "01939a00-0000-7000-8000-000000000101",
  "event": "booking.confirmed",
  "sequence": 2,
  "occurred_at": "2027-03-01T09:30:00Z",
  "resource_type": "booking",
  "data": {
    "id": "01939a00-0000-7000-8000-000000000010",
    "status": "confirmed",
    "title": "Firmenportraits",
    "booked_date": "2027-03-15",
    "start_time": "10:00:00",
    "end_time": "14:00:00",
    "location": "Osnabrück",
    "price_total": 720.0,
    "currency": "EUR",
    "client_id": "01939a00-0000-7000-8000-000000000001",
    "project_id": "01939a00-0000-7000-8000-000000000003"
  }
}
```

`data` holds the booking with all fields of Booking → Get (shortened here).
The Slack message can use, for example, `{{ $json.data.title }}` and
`{{ $json.data.booked_date }}`.

### Read the event log since the last run

Node **FotoConnect**, resource **Event**, operation **Get Many**, Return All
on, Filters → After Sequence set to the last `sequence` the workflow
processed and Filters → Event Types to the events of interest. Output: one
item per event in order of `sequence`.

## What is supported

Only operations of the published API contract (`contract/public-api-v1.json`).

| Resource | Operations | API |
| --- | --- | --- |
| Account | Get | `GET /api/v1/me` |
| Booking | Get, Get Many (filters: updated since, booked date) | `/api/v1/bookings` |
| Calendar Block | Create (block whole days), Get, Get Many | `/api/v1/calendar-blocks` |
| Client | Get, Get Many (filter: exact email) | `/api/v1/clients` |
| Event | Get Many (after a sequence number, by type) | `GET /api/v1/events` |
| Gallery | Get, Get Many | `/api/v1/galleries` |
| Invoice | Get, Get Many (filters: updated since, number) | `/api/v1/invoices` |
| Message | Send, Get, Get Many | `/api/v1/messages` |
| Payment | Get, Get Many | `/api/v1/payments` |
| Project | Get, Get Many | `/api/v1/projects` |
| Quote | Create Draft, Get, Get Many | `/api/v1/quotes` |
| Review | Get, Get Many | `/api/v1/reviews` |
| Webhook | Create, Delete, Get, Get Many | `/api/v1/webhooks` |

Trigger events: `booking.requested`, `booking.confirmed`, `booking.cancelled`,
`quote.sent`, `quote.accepted`, `quote.declined`, `invoice.issued`,
`invoice.paid`, `gallery.delivered`, `review.received`, `message.received`,
`client.created`. The output item is the delivery body: `id`, `event`,
`sequence`, `occurred_at`, `resource_type` and `data` (the v1 resource).

Not offered:

- `POST /api/v1/busy-blocks`: only a calendar connection of FotoConnect may
  call it.
- Create client, create project or request, create invoice draft: the API
  v1 has no such operations yet.

Behaviour worth knowing:

- Every create sends an `Idempotency-Key`. Left empty, the key is derived
  from execution id, node id and item index, so "Retry On Fail" inside one
  execution creates nothing twice; a new execution creates a new row. The
  option "Idempotency Key" sets one explicitly (at most 255 characters).
- Get Many follows `next_cursor` (pages of at most 100); the event log follows
  `has_more` and `last_sequence` (pages of at most 500).
- Errors carry the API's stable code, e.g. `insufficient_scope`,
  `plan_upgrade_required`, `rate_limited` (60 requests per minute, 10,000 per
  day per credential).
- The action node is programmatic rather than declarative because creates
  need a computed idempotency key per item and lists follow two different
  paging schemes (cursor and event sequence).

## Credentials

**FotoConnect API** (personal access token): a token `fc_pat_...` from
FotoConnect, Integrations, API access. Scopes as needed; the trigger needs
`webhooks:manage` plus the read scope of each event (`bookings:read`,
`quotes:read`, `invoices:read`, `galleries:read`, `reviews:read`,
`messages:read`, `clients:read`). The field "API Base URL" defaults to
`https://api.foto-connect.com` and exists for a staging system.

**FotoConnect OAuth2 API**: authorization code with PKCE (S256) against
`https://auth.foto-connect.com/oauth/authorize` and
`https://api.foto-connect.com/api/oauth/token`, client authentication with
HTTP Basic. It asks for `bookings:read bookings:write clients:read quotes:read
quotes:write invoices:read payments:read galleries:read reviews:read
messages:read calendar:read calendar:write webhooks:manage`. The credential
takes the client id and secret of an OAuth client that FotoConnect registers
for your n8n instance's redirect URL
(`https://<n8n-host>/rest/oauth2-credential/callback`); ask FotoConnect
support for one. Without such a client, use a personal access token. Always
the production hosts; staging is reached with a personal token.

## Webhook delivery and signature

FotoConnect posts each event to the n8n webhook URL with

```
X-FotoConnect-Timestamp: <unix seconds>
X-FotoConnect-Signature: v1=<hex(hmac_sha256(secret, timestamp + "." + body))>
```

The trigger keeps the subscription's id and signing secret in the workflow's
static data, recomputes the HMAC over the raw request body and refuses with
401 a missing or wrong signature or a timestamp more than 300 seconds off.
The output item is parsed from exactly those verified bytes; n8n's own parse
of the body is never used. An event the node does not listen to is
acknowledged without starting the workflow.

Duplicates are not filtered: the signature stops forged deliveries and the
timestamp stops replays older than 300 seconds, but the same signed delivery
arriving twice within that window, or FotoConnect sending an event again
after a delivery whose 2xx answer it did not receive (same event `id`, also
in `X-FotoConnect-Delivery`), starts the workflow twice. A workflow that must
not act twice deduplicates on the event `id` (for example with n8n's Remove
Duplicates node across executions). A subscription that FotoConnect switched off (after a 410 or 50
failed deliveries in a row) or whose events no longer match the node is
deleted and created again on the next activation.

See [Installation](#installation) for the address n8n needs for deliveries.

## Development

Node 22, npm.

```bash
npm ci
npm run lint        # n8n-node lint (strict, n8n Cloud rules)
npm run build       # n8n-node build into dist/
npm run typecheck   # tsc over sources and tests
npm test            # vitest, HTTP mocked, no network
npm run dev         # n8n with this package linked, for a manual try
```

Pinned dev dependencies: `@n8n/node-cli` 1.4.3, `n8n-workflow` 3.4.2,
`eslint` 9.32.0, `typescript` 5.9.2, `prettier` 3.6.2, `vitest` 5.1.2,
`release-it` 21.2.0. No runtime dependencies (n8n Cloud refuses them).

The tests answer every request from a fake that also fails any request whose
method and path are not in `contract/public-api-v1.json`.
`contract/webhook-samples.json` holds the sample delivery of each event.
