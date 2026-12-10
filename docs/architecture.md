# PayShield architecture

## Request paths

| Component | Responsibility |
| --- | --- |
| Next.js dashboard | Role-aware payment and refund workflows, filtered transactions, CSV, volume and outcome charts |
| Next.js Node.js API | Strict request schemas, session checks, record-scoped authorization and webhook verification |
| PostgreSQL | Accounts, sessions, signed event receipts, payments, refunds and idempotency responses |
| Redis | Atomic fixed-window sign-in throttling |
| Playwright and GitHub Actions | API regression checks, browser workflows, build validation and tagged image delivery |

Public preview data is computed in memory from synthetic fixtures. Signed-in dashboard reads use server-selected PostgreSQL filters and real sandbox state. The ledger shows at most 100 recent payments and exports the filtered rows within that window. Aggregate tiles include the actor’s complete scope. The dashboard uses the current payment status for volume and outcome totals.

## Identity and authorization

An operator provisions an account role, a scrypt password hash and a random TOTP secret. TOTP secrets use AES-256-GCM with the account email bound as associated data. Login verifies both factors, accepts one step of clock skew, and atomically advances the account’s last accepted counter before issuing a session. The server stores a SHA-256 digest of the random cookie token and enforces an eight-hour expiry. Cookies use HttpOnly, SameSite=Strict and Secure by default. Origin checks protect cookie-authenticated mutations.

The API derives the acting role from the current account record. A customer can create payments against existing merchant accounts and read their own payments. A merchant’s reads and row locks are limited to the merchant’s account ID. Administrators can view and refund throughout the workspace. The webhook uses a separate HMAC credential and can only create an observational receipt.

## Simulation and consistency

The server assigns a base risk score of 5. Payments at or above $500 add 30. Payments at or above $2,000 add 55 instead. Three or more prior payment attempts in ten minutes add 35. A score of 60 or higher creates a declined payment. The API persists the score and the reasons with each payment.

Each payment mutation reserves its idempotency key in the same transaction that changes payment state and stores the response. The uniqueness constraint serializes concurrent requests for the same actor, operation and key. The customer row lock serializes risk evaluation for distinct keys from that customer. Refunds lock the payment row and allow only an approved-to-refunded transition. The refund table’s payment ID is unique and records the actor and time. Refunds are full and terminal.

The webhook verifies the timestamp and HMAC over raw bytes before decoding JSON. The PostgreSQL primary key on the event ID rejects duplicate deliveries across restarts and Redis loss. Redis is required to accept sign-ins, with a per-account and global cap. Database and Redis failures surface as service errors.

## MVP operational scope

The app covers a payment sandbox with USD amounts, operator-provisioned accounts, TOTP MFA, refunds and observational webhooks. Use synchronized clocks, managed keys, and isolated datastores. Account recovery, account lifecycle administration, per-provider key rotation, an immutable audit ledger and record-retention jobs require additional implementation for a wider deployment. Idempotency records and webhook receipts stay in PostgreSQL for the lifetime of the sandbox database.
