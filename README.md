# n8n-nodes-fotoconnect

n8n community nodes for the FotoConnect public API v1 (work package INT-7 of
`docs/app-integrations.md` in the platform monorepo).

- **FotoConnect** (action node): reads and writes a FotoConnect account.
- **FotoConnect Trigger**: starts a workflow on an event. It creates a webhook
  subscription when the workflow is activated, deletes it when the workflow is
  deactivated, and checks the signature of every delivery.

## What is supported

Only operations of the API contract (`contract/public-api-v1.json`, copied
from `docs/contracts/public-api-v1.json` of the monorepo at commit `b43fd41`).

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
- Create client, create project or request, create invoice draft: the
  contract has no such operations yet (section 8.4 of the concept lists them;
  the API v1 does not).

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
messages:read calendar:read calendar:write webhooks:manage`. The user enters
the client id and secret of a registered client (see below). Always the
production hosts; staging is reached with a personal token.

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

FotoConnect delivers only to `https` on port 443 of a public host. The n8n
instance therefore needs `WEBHOOK_URL` set to such an address (behind a
reverse proxy for a self-hosted instance).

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
`contract/webhook-samples.json` holds the sample delivery of each event, built
from the contract the way `services/public_api/samples.py` builds them.

## What the owner has to do

1. Choose where this repository lives and add a remote. `repository` and
   `homepage` in `package.json` should then point there. `author.email` is
   the address of the npm account that owns the package: the n8n Creator
   Portal verifies ownership by matching the two.
2. For OAuth2 in n8n, register one client per n8n instance (the redirect URI
   is instance-specific), in the monorepo:

   ```bash
   cd fotoconnect-backend
   python -m scripts.register_api_client --name "n8n (<instance>)" \
     --redirect-uri https://<n8n-host>/rest/oauth2-credential/callback \
     --scopes bookings:read bookings:write clients:read quotes:read quotes:write \
       invoices:read payments:read galleries:read reviews:read messages:read \
       calendar:read calendar:write webhooks:manage
   ```

   The script prints client id and secret once; they go into the n8n
   credential, never into this repository. With personal access tokens no
   registration is needed.
3. Publishing: n8n requires community nodes to be published from GitHub
   Actions with npm provenance (`.github/workflows/publish.yml`, run by a
   version tag; set up npm Trusted Publishing for the repository first). Then
   apply for verification in the n8n Creator Portal for n8n Cloud. Nothing
   has been published.
4. One end-to-end run against a staging account (acceptance of INT-7):
   activate a trigger on `booking.confirmed`, confirm a booking, check the
   item; deactivate and check that the subscription is gone.
