-- UBP core schema (spike v0)
-- Plain PostgreSQL. Money is stored as integer minor units (bigint) plus a currency code.
-- Every table that holds payment data is service-role only until UBP has its own auth model.

begin;

create extension if not exists pgcrypto;

create table if not exists merchants (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  created_at  timestamptz not null default now()
);

-- A store owns one or more receiving accounts and one or more capture devices.
create table if not exists stores (
  id            uuid primary key default gen_random_uuid(),
  merchant_id   uuid not null references merchants(id) on delete restrict,
  name          text not null,
  slug          text not null unique,
  created_at    timestamptz not null default now()
);

-- Receiving account shown to the payer (Pago Movil destination).
create table if not exists store_accounts (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null references stores(id) on delete cascade,
  bank_code       text not null,          -- e.g. 0102 (BDV), 0134 (Banesco), 0104 (BVC/Ubi)
  bank_name       text not null,
  phone           text not null,
  rif             text not null,
  account_number  text,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (store_id, bank_code, phone)
);

-- Capture devices (Android agent, future iOS shortcut, connectors).
create table if not exists devices (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references stores(id) on delete cascade,
  label         text,
  source        text not null check (source in ('android', 'ios_shortcut', 'bank_connector', 'statement')),
  public_key    text,                    -- base64 SPKI; null for server-side sources
  status        text not null default 'pending' check (status in ('pending', 'active', 'revoked')),
  paired_at     timestamptz,
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists devices_store_idx on devices(store_id, status);

-- One intent per expected payment. The short code ties an intent to a payer's concept field.
create table if not exists payment_intents (
  id                      uuid primary key default gen_random_uuid(),
  store_id                uuid not null references stores(id) on delete restrict,
  store_account_id        uuid not null references store_accounts(id) on delete restrict,
  external_ref            text,          -- e.g. UBW order id
  short_code              text not null,  -- UBP-7F3K2
  amount_minor            bigint not null check (amount_minor > 0),
  currency                text not null default 'VES',
  exchange_rate           numeric(18, 6), -- rate snapshot when the store prices in another currency
  status                  text not null default 'pending'
                          check (status in ('pending', 'matched', 'confirmed', 'review', 'rejected', 'expired')),
  expires_at              timestamptz not null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  unique (store_id, short_code)
);
create index if not exists payment_intents_open_idx
  on payment_intents(store_id, status, expires_at);

-- Raw capture, immutable. Never deleted, never updated.
create table if not exists evidence (
  id                    uuid primary key default gen_random_uuid(),
  store_id              uuid not null references stores(id) on delete restrict,
  device_id             uuid references devices(id) on delete set null,
  source                text not null check (source in ('android', 'ios_shortcut', 'bank_connector', 'statement')),
  event_id              text not null,     -- device generated, used for idempotency
  bank_code             text,
  direction             text check (direction in ('in', 'out', 'unknown')),
  amount_minor          bigint,
  currency              text,
  reference             text,
  concept               text,
  payer_phone           text,
  payer_bank_code       text,
  destination_account   text,
  captured_at           timestamptz,
  received_at           timestamptz not null default now(),
  parser_version        text,
  raw                   jsonb not null,
  payload_sha256        text not null,
  unique (device_id, event_id)
);
create index if not exists evidence_store_idx on evidence(store_id, received_at desc);
create index if not exists evidence_fingerprint_idx on evidence(bank_code, reference, amount_minor);

-- A piece of evidence can be matched to at most one intent.
create table if not exists matches (
  id           uuid primary key default gen_random_uuid(),
  intent_id    uuid not null references payment_intents(id) on delete restrict,
  evidence_id  uuid not null references evidence(id) on delete restrict unique,
  tier         text not null check (tier in ('T1', 'T2', 'T3')),
  score        integer not null,
  rules        jsonb not null default '[]'::jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists matches_intent_idx on matches(intent_id);

create table if not exists decisions (
  id           uuid primary key default gen_random_uuid(),
  intent_id    uuid not null references payment_intents(id) on delete restrict,
  match_id     uuid references matches(id) on delete set null,
  outcome      text not null check (outcome in ('confirmed', 'review', 'rejected')),
  actor        text not null check (actor in ('engine', 'merchant', 'superadmin')),
  actor_id     uuid,
  reason       text,
  created_at   timestamptz not null default now()
);
create index if not exists decisions_intent_idx on decisions(intent_id, created_at desc);

create table if not exists audit_log (
  id          bigserial primary key,
  store_id    uuid,
  entity      text not null,
  entity_id   uuid,
  action      text not null,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

-- Transactional outbox for signed webhooks (UBW and third-party merchants).
create table if not exists outbox_events (
  id               uuid primary key default gen_random_uuid(),
  store_id         uuid not null references stores(id) on delete restrict,
  type             text not null,          -- payment.confirmed, payment.review, payment.rejected
  payload          jsonb not null,
  status           text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts         integer not null default 0,
  next_attempt_at  timestamptz not null default now(),
  delivered_at     timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists outbox_pending_idx on outbox_events(status, next_attempt_at);

commit;
