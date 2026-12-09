-- Framore customer accounts for Supabase. NOT LIVE YET: the site uses the
-- same tables in Cloudflare D1 (migrations/0006_customers.sql). Switched
-- together with orders by ORDERS_BACKEND = "supabase" (see the orders file).
-- Service role only: row level security on, no policies.

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null default '',
  phone text not null default '',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists public.login_codes (
  email text primary key,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  sent_at timestamptz not null,
  window_start timestamptz not null,
  sends integer not null default 1
);

create table if not exists public.sessions (
  token_hash text primary key,
  customer_id uuid not null references public.customers (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_customer on public.sessions (customer_id);
create index if not exists sessions_expiry on public.sessions (expires_at);
create index if not exists orders_email on public.orders (email, created_at);

alter table public.customers enable row level security;
alter table public.login_codes enable row level security;
alter table public.sessions enable row level security;
