-- Sniff Test accounts, scan quota and payments.
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run. Safe to re-run.
-- Only the server (service-role key) touches these tables; row-level security blocks everyone else.

create table if not exists public.accounts (
  user_id         uuid primary key references auth.users (id) on delete cascade,
  email           text,
  free_used       integer not null default 0,          -- free scans used so far
  credits         integer not null default 0,          -- scans bought in packs, never expire
  plan            text not null default 'free',        -- 'free' | 'pro'
  plan_interval   text,                                -- 'monthly' | 'yearly'
  plan_currency   text,                                -- 'USD' | 'INR'
  plan_until      timestamptz,                         -- Pro is active while now() < plan_until
  subscription_id text,                                -- Razorpay subscription id
  subscription_status text,                            -- Razorpay status, e.g. active, cancelled
  day             date,                                -- fair-use counter for Pro
  day_count       integer not null default 0,
  scans_total     integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- One row per completed scan, for support and abuse checks (no review text is stored).
create table if not exists public.scans (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  place_name  text,
  place_url   text,
  reviews     integer not null,
  trust_score integer,
  paid_with   text not null,                           -- 'free' | 'credit' | 'pro'
  created_at  timestamptz not null default now()
);
create index if not exists scans_user_idx on public.scans (user_id, created_at desc);

-- Razorpay webhook events already handled (Razorpay retries, so handlers must be idempotent).
create table if not exists public.payment_events (
  id          text primary key,                        -- x-razorpay-event-id
  event       text not null,
  user_id     uuid,
  payload     jsonb,
  created_at  timestamptz not null default now()
);

alter table public.accounts enable row level security;
alter table public.scans enable row level security;
alter table public.payment_events enable row level security;

-- Spend one scan, atomically. Order: active Pro plan (with a daily fair-use cap), then free scans,
-- then pack credits. Returns the updated account plus `allowed` and `paid_with`.
create or replace function public.consume_scan(p_user uuid, p_email text, p_free integer, p_daily_cap integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.accounts;
  paid text;
begin
  insert into public.accounts (user_id, email) values (p_user, p_email)
  on conflict (user_id) do update set email = coalesce(excluded.email, accounts.email);

  select * into a from public.accounts where user_id = p_user for update;

  if a.day is distinct from current_date then
    a.day := current_date;
    a.day_count := 0;
  end if;

  if a.plan = 'pro' and a.plan_until > now() and a.day_count < p_daily_cap then
    paid := 'pro';
  elsif a.free_used < p_free then
    paid := 'free';
    a.free_used := a.free_used + 1;
  elsif a.credits > 0 then
    paid := 'credit';
    a.credits := a.credits - 1;
  else
    return to_jsonb(a) || jsonb_build_object('allowed', false);
  end if;

  update public.accounts
     set free_used = a.free_used, credits = a.credits, day = a.day,
         day_count = a.day_count + case when paid = 'pro' then 1 else 0 end, -- the fair-use cap counts Pro scans only
         scans_total = scans_total + 1, updated_at = now()
   where user_id = p_user
  returning * into a;

  return to_jsonb(a) || jsonb_build_object('allowed', true, 'paid_with', paid);
end;
$$;

-- Give back a scan when the analysis fails after it was spent.
create or replace function public.refund_scan(p_user uuid, p_paid_with text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.accounts
     set free_used = case when p_paid_with = 'free' then greatest(free_used - 1, 0) else free_used end,
         credits   = case when p_paid_with = 'credit' then credits + 1 else credits end,
         day_count = case when p_paid_with = 'pro' then greatest(day_count - 1, 0) else day_count end,
         scans_total = greatest(scans_total - 1, 0),
         updated_at = now()
   where user_id = p_user;
$$;

-- Add pack credits once per payment (the event id guards against Razorpay retries).
create or replace function public.add_credits(p_event text, p_event_name text, p_user uuid, p_credits integer, p_payload jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.payment_events (id, event, user_id, payload) values (p_event, p_event_name, p_user, p_payload);
  insert into public.accounts (user_id) values (p_user) on conflict (user_id) do nothing;
  update public.accounts set credits = credits + p_credits, updated_at = now() where user_id = p_user;
  return true;
exception when unique_violation then
  return false; -- already processed
end;
$$;

revoke all on function public.consume_scan(uuid, text, integer, integer) from public, anon, authenticated;
revoke all on function public.refund_scan(uuid, text) from public, anon, authenticated;
revoke all on function public.add_credits(text, text, uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.consume_scan(uuid, text, integer, integer) to service_role;
grant execute on function public.refund_scan(uuid, text) to service_role;
grant execute on function public.add_credits(text, text, uuid, integer, jsonb) to service_role;
