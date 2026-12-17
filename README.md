# PayShield

PayShield is a TypeScript and Next.js sandbox for payment operations and API security. Customers simulate USD payments, merchants monitor and refund their own transactions, and administrators see the whole workspace. PostgreSQL stores payment and security state. Redis limits sign-in attempts. Every transaction is simulated. The application accepts an amount, merchant and reference as payment input.

## Start locally

Requirements are Node.js 22+, npm, Docker with the Compose plugin, and OpenSSL.

```sh
npm ci
cp .env.example .env
printf 'MFA_KEY=%s\nWEBHOOK_SECRET=%s\nDEMO_SEED=true\nDEMO_PREVIEW=true\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >> .env
docker compose up -d --wait db redis
npm run db:migrate
npm run db:seed
npm run dev
```

Visit <http://localhost:3000>. The optional read-only preview shows 70 generated transactions from an in-memory dataset. Sign in to operate on PostgreSQL records. Demo seeding is opt-in. Use demo accounts only in an isolated sandbox.

| Role | Email | Permissions |
| --- | --- | --- |
| Customer | customer@payshield.test | Create payments and view own activity |
| Merchant | merchant@payshield.test | View and refund payments assigned to this merchant |
| Administrator | admin@payshield.test | View all payments and issue full refunds |
| Alternate customer / merchant | second@payshield.test / other@payshield.test | Verify record isolation across accounts |

The demo password is `Sandbox-PayShield-24!`. Run `npm run demo:code -- customer` to generate the current TOTP, substituting the email prefix for another role. Each account can use a code once per 30-second step. The seed leaves existing rows and their operational state intact.

### Provision non-demo accounts

Leave `DEMO_SEED` and `DEMO_PREVIEW` disabled on shared instances. An operator with database access creates accounts and transfers the enrollment URI securely to the account owner. Configure a TOTP authenticator with the URI (SHA-1, six digits, 30-second period). Retain the encryption key securely with database backups.

```bash
read -rsp 'Account password: ' payshield_password
printf '\n'
printf '%s\n' "$payshield_password" | npm run account:create -- operator@example.test admin 'Workspace Operator'
unset payshield_password
```

### Run the application in Docker

After creating `.env` as above:

```sh
docker compose up -d --wait db redis
docker compose --profile app run --rm app npm run db:migrate
docker compose --profile app run --rm app npm run db:seed  # Optional sandbox fixtures
docker compose --profile app up -d app
```

Compose binds the app and datastore ports to loopback. Use an HTTPS reverse proxy for a shared instance, set `APP_ORIGIN` to the full external origin and leave `COOKIE_SECURE=true`. Set `POSTGRES_PASSWORD` before the first database startup if changing the Compose password. For the host-run variant also update `DATABASE_URL`. Use an isolated network for PostgreSQL and Redis.

## API

All routes are under `/api`. Browser mutations require an exact `Origin` match with `APP_ORIGIN`, except the signed webhook. JSON bodies must be UTF-8 and at most 8 KiB. Use integer amounts in USD cents.

| Method and path | Contract |
| --- | --- |
| GET /health | Checks PostgreSQL and Redis availability |
| GET /preview | Generated dashboard dataset, available with `DEMO_PREVIEW=true` |
| POST /auth/login | JSON `{email,password,code}`, returns the session cookie |
| POST /auth/logout | Revokes the presented session |
| GET /overview | Actor, scoped totals, daily approved volume, latest 100 payments and customer merchant options |
| POST /payments | Customer creates a simulation with `{merchantId,amount,reference}` and an `Idempotency-Key` |
| POST /payments/:id/refund | Owning merchant or admin issues a full refund with an `Idempotency-Key` |
| POST /webhooks/provider | Signed `payment.observed` event records a receipt for an existing payment |

A new payment or refund returns 201. Matching retries return 200 with the original response payload and `replayed: true`. A key reused with different input returns 409. Keys are 8–128 ASCII letters, digits, hyphens or underscores, scoped by actor and operation. A declined payment is a successful simulation with status `declined`.

### Check that a payment retry creates only one record

Use a signed-in customer in the local sandbox. Choose a merchant from `GET /api/overview` and a fresh `Idempotency-Key` such as `demo-retry-001`. Keep the same customer, merchant, reference and key for all three requests to `POST /api/payments`.

| Request | Amount in cents | Expected response |
| --- | ---: | --- |
| Initial submission | 1250 | `201` with a new simulated payment |
| Retry after a lost response | 1250 | `200` with the original result and `replayed: true` |
| Accidental edit during retry | 1300 | `409` because the input changed |

Check the customer's payment history for a single new record with that reference. A declined simulation still counts as a record. If the first request returns a replay or conflict, choose an unused key and repeat the exercise.

### Webhook receipts

Webhook JSON is `{id,paymentId,type:"payment.observed"}` with UUIDs. Send the Unix epoch seconds in `X-PayShield-Timestamp` and lowercase hex HMAC-SHA256 of `timestamp + "." + exact UTF-8 body bytes` in `X-PayShield-Signature`. The configured webhook secret is used as text. The receiver accepts timestamps within 300 seconds and persists event IDs in PostgreSQL. A receipt records observation across retries and does not affect payment state. Duplicate or unknown-payment events return 409.

## Test and release

```sh
npm run typecheck
npm run test:security
npx playwright install chromium
npm test
npm run build
TEST_PRODUCTION=true npm test
```

Run tests against the isolated local services. Playwright starts the app on port 3100. The API tests create temporary database accounts and cover mandatory MFA, session revocation, origin enforcement, role and record-level access, strict validation, idempotency under concurrency, fraud decisions, refund races, and signed webhook replay protection. Chromium checks responsive preview browsing and the customer-to-merchant payment/refund flow. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use locally installed Chromium.

GitHub Actions verifies pull requests, main pushes, and version tags. The workflow checks types, builds Next.js, runs the Playwright suite against production mode and builds Docker. Version tags matching `v*` publish an image to GitHub Container Registry after verification. The workflow configures delivery to the registry. Runtime hosting and secret management belong to the deployment environment.

See [Architecture](docs/architecture.md) for the transaction model, rules and operational scope. See [Implementation plan](PLAN.md) for the build milestones.
