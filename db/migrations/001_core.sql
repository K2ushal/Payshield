CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('customer','merchant','admin')),
  password_hash text NOT NULL,
  mfa_secret text NOT NULL,
  last_mfa_step bigint NOT NULL DEFAULT -1
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users(id),
  merchant_id uuid NOT NULL REFERENCES users(id),
  amount integer NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  reference text NOT NULL,
  status text NOT NULL CHECK (status IN ('approved','declined','refunded')),
  risk integer NOT NULL CHECK (risk BETWEEN 0 AND 100),
  reasons text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_customer_time ON payments(customer_id, created_at DESC);
CREATE INDEX payments_merchant_time ON payments(merchant_id, created_at DESC);
CREATE TABLE refunds (
  payment_id uuid PRIMARY KEY REFERENCES payments(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE idempotency (
  actor_id uuid NOT NULL REFERENCES users(id),
  operation text NOT NULL,
  key text NOT NULL,
  fingerprint text NOT NULL,
  response jsonb,
  PRIMARY KEY (actor_id, operation, key)
);
CREATE TABLE webhook_receipts (
  id uuid PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES payments(id),
  received_at timestamptz NOT NULL DEFAULT now()
);
