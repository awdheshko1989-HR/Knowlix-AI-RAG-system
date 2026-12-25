-- =============================================================================
-- KNOWLIX AI — Idempotent Supabase PostgreSQL + pgvector + RLS Setup Script
-- =============================================================================
-- Safe to run more than once in Supabase SQL Editor.
-- Enables pgcrypto, pgvector, and pg_trgm; creates tenant-isolated workspace
-- tables with RBAC (owner, admin, editor, viewer), versioned sources, pages,
-- chunks with embedding model/version metadata, citations, background jobs,
-- audit events, hybrid retrieval RPC, Row-Level Security, and private Storage.
-- =============================================================================

create extension if not exists pgcrypto;
create extension if not exists vector;
create extension if not exists pg_trgm;

-- 1. Profiles & User Preferences
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  occupation text not null default 'general',
  organization text not null default '',
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'hinglish')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  selected_model text not null default 'gemini-helium',
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'hinglish')),
  citation_style text not null default 'inline-compact' check (citation_style in ('inline-compact', 'footnote')),
  theme text not null default 'light' check (theme in ('light', 'dark', 'system')),
  locale text not null default 'en-GB',
  timezone text not null default 'UTC',
  currency text not null default 'USD',
  unit_system text not null default 'metric' check (unit_system in ('metric', 'imperial')),
  date_format text not null default 'iso' check (date_format in ('iso', 'locale')),
  analytics_enabled boolean not null default false,
  crash_diagnostics_enabled boolean not null default false,
  acknowledged_terms_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 2. Multi-Occupation Workspaces & RBAC Memberships
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text not null default '',
  workspace_type text not null default 'personal' check (workspace_type in ('personal', 'team', 'organization')),
  occupation text not null default 'general',
  region text not null default 'Global',
  department text not null default '',
  reference_code text not null default '',
  retention_days integer not null default 0 check (retention_days >= 0 and retention_days <= 3650),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'viewer' check (role in ('owner', 'admin', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- Helper membership functions for strict tenant RLS
create or replace function public.is_workspace_member(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = target_workspace
      and wm.user_id = auth.uid()
  );
$$;

create or replace function public.is_workspace_editor(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = target_workspace
      and wm.user_id = auth.uid()
      and wm.role in ('owner', 'admin', 'editor')
  );
$$;

create or replace function public.is_workspace_admin(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = target_workspace
      and wm.user_id = auth.uid()
      and wm.role in ('owner', 'admin')
  );
$$;

-- Auto-insert workspace owner as member
create or replace function public.handle_new_workspace_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (workspace_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_workspace_owner on public.workspaces;
create trigger trg_workspace_owner
  after insert on public.workspaces
  for each row execute function public.handle_new_workspace_owner();

-- 3. Collections, Sources, Versions, Pages, Chunks & Embeddings
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  collection_id uuid references public.collections(id) on delete set null,
  uploaded_by uuid references auth.users(id) on delete set null,
  title text not null,
  file_name text not null,
  source_kind text not null check (source_kind in ('pdf','scanned_pdf','docx','txt','md','spreadsheet','image','text','web','audio','video')),
  doc_category text not null default 'reference_note',
  mime_type text not null default 'text/plain',
  file_size bigint not null default 0,
  sha256_hash text not null default '',
  storage_path text,
  source_url text,
  region text not null default 'Global',
  document_date date,
  tags text[] not null default '{}',
  current_version integer not null default 1,
  status text not null default 'queued' check (status in ('queued','extracting','ocr_review','embedding','ready','failed','deleted')),
  progress_pct integer not null default 0,
  error_message text,
  is_selected boolean not null default true,
  approval_status text not null default 'unverified' check (approval_status in ('verified','draft','unverified')),
  has_uncertain_fields boolean not null default false,
  uncertain_notes jsonb not null default '[]'::jsonb,
  page_count integer not null default 0,
  chunk_count integer not null default 0,
  embedding_model text,
  embedding_version text,
  duplicate_of uuid references public.sources(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sources_workspace_status on public.sources(workspace_id, status) where deleted_at is null;
create index if not exists idx_sources_hash on public.sources(workspace_id, sha256_hash) where deleted_at is null;

create table if not exists public.source_versions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version_number integer not null,
  file_name text not null,
  file_size bigint not null default 0,
  sha256_hash text not null default '',
  storage_path text,
  change_note text not null default '',
  created_at timestamptz not null default now(),
  unique (source_id, version_number)
);

create table if not exists public.source_pages (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version_number integer not null default 1,
  page_number integer not null,
  sheet_name text,
  section_path text not null default '',
  raw_text text not null default '',
  cleaned_text text not null default '',
  ocr_used boolean not null default false,
  low_confidence boolean not null default false,
  quality_score real not null default 1.0,
  suppressed_noise jsonb not null default '[]'::jsonb,
  uncertain_spans jsonb not null default '[]'::jsonb,
  media_start_sec real,
  media_end_sec real,
  width real,
  height real,
  text_boxes jsonb not null default '[]'::jsonb,
  user_corrected boolean not null default false,
  unique (source_id, version_number, page_number)
);

create table if not exists public.source_chunks (
  id uuid primary key default gen_random_uuid(),
  evidence_id text not null,
  source_id uuid not null references public.sources(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version_number integer not null default 1,
  page_number integer not null default 1,
  chunk_index integer not null default 0,
  sheet_name text,
  section_path text not null default '',
  section_ref text not null default '',
  doc_category text not null default 'reference_note',
  region text not null default 'Global',
  document_date date,
  approval_status text not null default 'unverified',
  raw_excerpt text not null default '',
  cleaned_excerpt text not null default '',
  start_offset integer not null default 0,
  end_offset integer not null default 0,
  bbox jsonb,
  media_start_sec real,
  media_end_sec real,
  has_exception boolean not null default false,
  has_negation boolean not null default false,
  embedding_model text default 'gemini-embedding-2',
  embedding_version text default 'v1-768d',
  embedding vector(768),
  tsv tsvector generated always as (to_tsvector('english', coalesce(section_ref, '') || ' ' || coalesce(cleaned_excerpt, ''))) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_chunks_workspace on public.source_chunks(workspace_id, source_id);
create index if not exists idx_chunks_tsv on public.source_chunks using gin (tsv);
create index if not exists idx_chunks_embedding_hnsw on public.source_chunks using hnsw (embedding vector_cosine_ops);

-- 4. Background Ingestion Jobs
create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_id uuid not null references public.sources(id) on delete cascade,
  requested_by_user_id uuid references auth.users(id) on delete set null,
  job_type text not null check (job_type in ('ingest','reprocess','reindex_embeddings','web_refresh','transcribe')),
  status text not null default 'queued' check (status in ('queued','running','paused','completed','failed','cancelled')),
  current_step text not null default 'queued',
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  cursor_page integer not null default 0,
  total_pages integer not null default 0,
  batch_size integer not null default 5,
  last_error text,
  updated_at timestamptz not null default now()
);

-- 5. Website Sources & Snapshots
create table if not exists public.website_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_id uuid references public.sources(id) on delete set null,
  url text not null,
  is_sitemap boolean not null default false,
  title text not null,
  refresh_interval_hours integer not null default 168,
  approved boolean not null default false,
  last_fetched_at timestamptz,
  last_status text not null default 'pending',
  created_at timestamptz not null default now()
);

create table if not exists public.website_snapshots (
  id uuid primary key default gen_random_uuid(),
  website_source_id uuid not null references public.website_sources(id) on delete cascade,
  snapshot_number integer not null,
  content_hash text not null,
  cleaned_text text not null default '',
  diff_summary text not null default '',
  approved boolean not null default false,
  fetched_at timestamptz not null default now()
);

-- 6. Conversations, Messages, Citations, Saved Items, Templates, Reports & Audit Events
create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New Chat',
  selected_source_ids uuid[] not null default '{}',
  scope_mode text not null default 'selected_sources' check (scope_mode in ('whole_workspace', 'selected_sources')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  mode text not null default 'gemini' check (mode in ('gemini','local_search')),
  language text not null default 'en',
  model_used text,
  citations jsonb not null default '[]'::jsonb,
  verification_notes jsonb not null default '[]'::jsonb,
  suggested_questions jsonb not null default '[]'::jsonb,
  contrary_evidence_count integer not null default 0,
  weak_evidence boolean not null default false,
  ai_generated_label boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.citations (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_id uuid references public.sources(id) on delete set null,
  evidence_id text not null,
  page_number integer not null default 1,
  section_ref text not null default '',
  quote text not null,
  verified boolean not null default true,
  precision text not null default 'page_text',
  created_at timestamptz not null default now()
);

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid references public.chat_messages(id) on delete set null,
  title text not null,
  question text not null default '',
  answer text not null,
  citations jsonb not null default '[]'::jsonb,
  notes text not null default '',
  shared_with_workspace boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.saved_prompts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  prompt text not null,
  occupation text not null default 'general',
  shared_with_workspace boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  category text not null default 'custom',
  occupations text[] not null default '{general}',
  description text not null default '',
  prompt_template text not null,
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  report_type text not null default 'knowledge_brief',
  format text not null check (format in ('pdf','docx','md')),
  file_name text not null,
  storage_path text not null,
  citation_count integer not null default 0,
  ai_generated boolean not null default true,
  created_at timestamptz not null default now()
);

-- Non-sensitive audit trail (never stores passwords, secrets, or document contents)
create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  resource_type text not null,
  resource_id text,
  summary text not null default '',
  created_at timestamptz not null default now()
);

-- 7. Hybrid Semantic + Full-Text Search RPC (strict workspace & source pre-filter)
create or replace function public.match_workspace_chunks(
  p_workspace_id uuid,
  p_query_text text,
  p_query_embedding vector(768) default null,
  p_source_ids uuid[] default null,
  p_region text default null,
  p_limit integer default 12
)
returns table (
  id uuid,
  evidence_id text,
  source_id uuid,
  version_number integer,
  page_number integer,
  sheet_name text,
  section_ref text,
  cleaned_excerpt text,
  semantic_score double precision,
  keyword_score double precision,
  combined_score double precision
)
language sql
stable
security invoker
as $$
  with permitted as (
    select sc.*
    from public.source_chunks sc
    join public.sources s on s.id = sc.source_id
    where sc.workspace_id = p_workspace_id
      and public.is_workspace_member(p_workspace_id)
      and s.deleted_at is null
      and s.status = 'ready'
      and sc.version_number = s.current_version
      and (p_source_ids is null or cardinality(p_source_ids) = 0 or sc.source_id = any(p_source_ids))
      and (p_region is null or lower(sc.region) = lower(p_region))
  ),
  scored as (
    select
      p.id,
      p.evidence_id,
      p.source_id,
      p.version_number,
      p.page_number,
      p.sheet_name,
      p.section_ref,
      p.cleaned_excerpt,
      case
        when p_query_embedding is not null and p.embedding is not null
          then 1 - (p.embedding <=> p_query_embedding)
        else 0
      end as semantic_score,
      coalesce(ts_rank_cd(p.tsv, plainto_tsquery('english', coalesce(p_query_text, ''))), 0) as keyword_score
    from permitted p
  )
  select
    id,
    evidence_id,
    source_id,
    version_number,
    page_number,
    sheet_name,
    section_ref,
    cleaned_excerpt,
    semantic_score,
    keyword_score,
    (case when p_query_embedding is not null then 0.62 * semantic_score + 0.38 * least(keyword_score, 1.0) else least(keyword_score, 1.0) end) as combined_score
  from scored
  order by combined_score desc
  limit least(greatest(p_limit, 4), 24);
$$;

-- 8. Row Level Security on EVERY Table (Idempotent drop + create)
alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.collections enable row level security;
alter table public.sources enable row level security;
alter table public.source_versions enable row level security;
alter table public.source_pages enable row level security;
alter table public.source_chunks enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.website_sources enable row level security;
alter table public.website_snapshots enable row level security;
alter table public.chat_threads enable row level security;
alter table public.chat_messages enable row level security;
alter table public.citations enable row level security;
alter table public.saved_answers enable row level security;
alter table public.saved_prompts enable row level security;
alter table public.templates enable row level security;
alter table public.reports enable row level security;
alter table public.audit_events enable row level security;

drop policy if exists "profiles_self" on public.profiles;
create policy "profiles_self" on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "settings_self" on public.user_settings;
create policy "settings_self" on public.user_settings for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "workspaces_select_member" on public.workspaces;
create policy "workspaces_select_member" on public.workspaces for select using (public.is_workspace_member(id));
drop policy if exists "workspaces_insert_owner" on public.workspaces;
create policy "workspaces_insert_owner" on public.workspaces for insert with check (owner_id = auth.uid());
drop policy if exists "workspaces_update_admin" on public.workspaces;
create policy "workspaces_update_admin" on public.workspaces for update using (public.is_workspace_admin(id));
drop policy if exists "workspaces_delete_owner" on public.workspaces;
create policy "workspaces_delete_owner" on public.workspaces for delete using (owner_id = auth.uid());

drop policy if exists "workspace_members_select" on public.workspace_members;
create policy "workspace_members_select" on public.workspace_members for select using (public.is_workspace_member(workspace_id));
drop policy if exists "workspace_members_admin_write" on public.workspace_members;
create policy "workspace_members_admin_write" on public.workspace_members for all using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));

drop policy if exists "collections_read" on public.collections;
create policy "collections_read" on public.collections for select using (public.is_workspace_member(workspace_id));
drop policy if exists "collections_write" on public.collections;
create policy "collections_write" on public.collections for all using (public.is_workspace_editor(workspace_id)) with check (public.is_workspace_editor(workspace_id));

drop policy if exists "sources_read" on public.sources;
create policy "sources_read" on public.sources for select using (public.is_workspace_member(workspace_id));
drop policy if exists "sources_write" on public.sources;
create policy "sources_write" on public.sources for all using (public.is_workspace_editor(workspace_id)) with check (public.is_workspace_editor(workspace_id));

drop policy if exists "source_versions_read" on public.source_versions;
create policy "source_versions_read" on public.source_versions for select using (public.is_workspace_member(workspace_id));
drop policy if exists "source_versions_write" on public.source_versions;
create policy "source_versions_write" on public.source_versions for all using (public.is_workspace_editor(workspace_id)) with check (public.is_workspace_editor(workspace_id));

drop policy if exists "source_pages_read" on public.source_pages;
create policy "source_pages_read" on public.source_pages for select using (public.is_workspace_member(workspace_id));
drop policy if exists "source_pages_write" on public.source_pages;
create policy "source_pages_write" on public.source_pages for all using (public.is_workspace_editor(workspace_id)) with check (public.is_workspace_editor(workspace_id));

drop policy if exists "source_chunks_read" on public.source_chunks;
create policy "source_chunks_read" on public.source_chunks for select using (public.is_workspace_member(workspace_id));
drop policy if exists "source_chunks_write" on public.source_chunks;
create policy "source_chunks_write" on public.source_chunks for all using (public.is_workspace_editor(workspace_id)) with check (public.is_workspace_editor(workspace_id));

drop policy if exists "ingestion_jobs_read" on public.ingestion_jobs;
create policy "ingestion_jobs_read" on public.ingestion_jobs for select using (public.is_workspace_member(workspace_id));
drop policy if exists "ingestion_jobs_write" on public.ingestion_jobs;
create policy "ingestion_jobs_write" on public.ingestion_jobs for all using (public.is_workspace_editor(workspace_id)) with check (public.is_workspace_editor(workspace_id));

drop policy if exists "website_sources_read" on public.website_sources;
create policy "website_sources_read" on public.website_sources for select using (public.is_workspace_member(workspace_id));
drop policy if exists "website_sources_write" on public.website_sources;
create policy "website_sources_write" on public.website_sources for all using (public.is_workspace_editor(workspace_id)) with check (public.is_workspace_editor(workspace_id));

drop policy if exists "website_snapshots_read" on public.website_snapshots;
create policy "website_snapshots_read" on public.website_snapshots
  for select using (exists (select 1 from public.website_sources ws where ws.id = website_source_id and public.is_workspace_member(ws.workspace_id)));

drop policy if exists "threads_owner" on public.chat_threads;
create policy "threads_owner" on public.chat_threads
  for all using (user_id = auth.uid() and public.is_workspace_member(workspace_id))
  with check (user_id = auth.uid() and public.is_workspace_member(workspace_id));

drop policy if exists "messages_owner" on public.chat_messages;
create policy "messages_owner" on public.chat_messages
  for all using (user_id = auth.uid() and public.is_workspace_member(workspace_id))
  with check (user_id = auth.uid() and public.is_workspace_member(workspace_id));

drop policy if exists "citations_read" on public.citations;
create policy "citations_read" on public.citations for select using (public.is_workspace_member(workspace_id));

drop policy if exists "saved_answers_read" on public.saved_answers;
create policy "saved_answers_read" on public.saved_answers
  for select using (public.is_workspace_member(workspace_id) and (user_id = auth.uid() or shared_with_workspace = true));
drop policy if exists "saved_answers_write" on public.saved_answers;
create policy "saved_answers_write" on public.saved_answers
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "saved_prompts_read" on public.saved_prompts;
create policy "saved_prompts_read" on public.saved_prompts
  for select using (public.is_workspace_member(workspace_id) and (user_id = auth.uid() or shared_with_workspace = true));
drop policy if exists "saved_prompts_write" on public.saved_prompts;
create policy "saved_prompts_write" on public.saved_prompts
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "templates_read" on public.templates;
create policy "templates_read" on public.templates for select using (is_system = true or user_id = auth.uid());
drop policy if exists "templates_write" on public.templates;
create policy "templates_write" on public.templates for all using (user_id = auth.uid() and is_system = false) with check (user_id = auth.uid() and is_system = false);

drop policy if exists "reports_read" on public.reports;
create policy "reports_read" on public.reports for select using (public.is_workspace_member(workspace_id));
drop policy if exists "reports_write" on public.reports;
create policy "reports_write" on public.reports for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "audit_events_admin_read" on public.audit_events;
create policy "audit_events_admin_read" on public.audit_events
  for select using (workspace_id is not null and public.is_workspace_admin(workspace_id));

-- 9. Private Storage Buckets & Tenant Storage Policies
insert into storage.buckets (id, name, public, file_size_limit)
values ('workspace-originals', 'workspace-originals', false, 52428800)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public, file_size_limit)
values ('workspace-exports', 'workspace-exports', false, 26214400)
on conflict (id) do nothing;

drop policy if exists "workspace_originals_member_read" on storage.objects;
create policy "workspace_originals_member_read" on storage.objects
  for select using (
    bucket_id = 'workspace-originals'
    and public.is_workspace_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "workspace_originals_editor_insert" on storage.objects;
create policy "workspace_originals_editor_insert" on storage.objects
  for insert with check (
    bucket_id = 'workspace-originals'
    and public.is_workspace_editor(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "workspace_originals_editor_delete" on storage.objects;
create policy "workspace_originals_editor_delete" on storage.objects
  for delete using (
    bucket_id = 'workspace-originals'
    and public.is_workspace_editor(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "workspace_exports_member_read" on storage.objects;
create policy "workspace_exports_member_read" on storage.objects
  for select using (
    bucket_id = 'workspace-exports'
    and public.is_workspace_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "workspace_exports_editor_insert" on storage.objects;
create policy "workspace_exports_editor_insert" on storage.objects
  for insert with check (
    bucket_id = 'workspace-exports'
    and public.is_workspace_editor(((storage.foldername(name))[1])::uuid)
  );

-- 10. Private BYOK AI Provider Credentials (AES-256-GCM encrypted server-side)
alter table if exists public.ingestion_jobs
  add column if not exists requested_by_user_id uuid references auth.users(id) on delete set null;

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

alter table public.user_ai_credentials enable row level security;
revoke all on table public.user_ai_credentials from anon, authenticated;

drop policy if exists "user_ai_credentials_deny_all_client" on public.user_ai_credentials;
create policy "user_ai_credentials_deny_all_client" on public.user_ai_credentials
  for all to anon, authenticated
  using (false)
  with check (false);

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

-- Immediately refresh PostgREST schema cache so API routes see new tables without PGRST205
notify pgrst, 'reload schema';

-- Note: If upgrading an existing database created with older table names,
-- run a reviewed backup first and copy rows into the new tables above;
-- this script intentionally never drops existing user tables or data.
