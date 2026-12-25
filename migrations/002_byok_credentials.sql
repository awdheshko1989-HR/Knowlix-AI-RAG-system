-- =============================================================================
-- KNOWLIX AI — Migration 002: Secure BYOK AI Provider Credentials (Idempotent)
-- =============================================================================
-- Run this script in your Supabase SQL Editor to enable persistent, encrypted
-- Bring Your Own Key (BYOK) storage for Google Gemini API keys.
--
-- Security design:
-- - Ciphertext, IV, and authentication tag are encrypted server-side with
--   AES-256-GCM using the server-only BYOK_ENCRYPTION_KEY.
-- - Row Level Security DENIES direct anon/authenticated reads or writes on
--   encrypted columns; only the server-side service role accesses ciphertext.
-- - A read-only view `user_ai_credential_status` exposes ONLY non-secret
--   status fields to the signed-in owner (auth.uid() = user_id).
-- =============================================================================

create extension if not exists pgcrypto;

-- 1. Track which user initiated each background ingestion/reindexing job
alter table if exists public.ingestion_jobs
  add column if not exists requested_by_user_id uuid references auth.users(id) on delete set null;

-- 2. Private encrypted BYOK credential storage (server service-role only)
create table if not exists public.user_ai_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gemini')),
  encrypted_api_key text not null,
  iv text not null,
  auth_tag text not null,
  masked_key text not null,
  encryption_algorithm text not null default 'aes-256-gcm' check (encryption_algorithm = 'aes-256-gcm'),
  key_version integer not null default 1 check (key_version >= 1),
  status text not null default 'untested' check (status in ('untested','connected','invalid_key','expired_key','quota_exceeded','error')),
  last_tested_at timestamptz,
  last_error_code text,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create index if not exists idx_user_ai_credentials_user on public.user_ai_credentials(user_id);

-- Enforce strict RLS with NO client/authenticated policies on the raw table.
-- Browser clients cannot SELECT, INSERT, UPDATE, or DELETE ciphertext directly;
-- all mutations and decryptions happen exclusively on the authenticated backend.
alter table public.user_ai_credentials enable row level security;
revoke all on table public.user_ai_credentials from anon, authenticated;

drop policy if exists "user_ai_credentials_deny_all_client" on public.user_ai_credentials;
create policy "user_ai_credentials_deny_all_client" on public.user_ai_credentials
  for all to anon, authenticated
  using (false)
  with check (false);

-- Safe status-only view exposing NO secret material to the owning user
create or replace view public.user_ai_credential_status
with (security_invoker = false) as
select
  user_id,
  provider,
  masked_key,
  key_version,
  status,
  last_tested_at,
  last_error_code,
  last_error_message,
  updated_at
from public.user_ai_credentials
where user_id = auth.uid();

revoke all on public.user_ai_credential_status from anon;
grant select on public.user_ai_credential_status to authenticated;

-- Auto-update updated_at timestamp on rotation/status updates
create or replace function public.touch_user_ai_credentials_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_user_ai_credentials_updated_at on public.user_ai_credentials;
create trigger trg_user_ai_credentials_updated_at
  before update on public.user_ai_credentials
  for each row execute function public.touch_user_ai_credentials_updated_at();

-- Immediately refresh PostgREST schema cache to clear PGRST205
notify pgrst, 'reload schema';
