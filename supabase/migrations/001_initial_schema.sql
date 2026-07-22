-- Initial schema for the semiconductor yield RAG analysis system.
-- Browser clients can read manufacturing/analysis data without login.
-- Edge Functions use the Supabase service_role key for ingestion, analysis,
-- document indexing, assistant messages, and other privileged writes.

begin;

create extension if not exists pgcrypto;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'risk_level') then
    create type public.risk_level as enum ('low', 'medium', 'high', 'unknown');
  end if;

  if not exists (select 1 from pg_type where typname = 'pass_fail_risk') then
    create type public.pass_fail_risk as enum ('pass', 'fail_risk', 'unknown');
  end if;

  if not exists (select 1 from pg_type where typname = 'job_status') then
    create type public.job_status as enum ('pending', 'running', 'succeeded', 'retryable_failed', 'failed_validation', 'failed_permanent');
  end if;

  if not exists (select 1 from pg_type where typname = 'document_type') then
    create type public.document_type as enum ('yield_report', 'process_manual', 'improvement_guideline', 'analysis_note');
  end if;

  if not exists (select 1 from pg_type where typname = 'message_role') then
    create type public.message_role as enum ('user', 'assistant', 'system');
  end if;
end $$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.is_public_client()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.role() in ('anon', 'authenticated');
$$;

create table if not exists public.wafers (
  id uuid primary key default gen_random_uuid(),
  lot_id text not null,
  wafer_id text not null,
  process_date date not null,
  product_type text,
  technology_node text,
  etch_tool text,
  litho_tool text,
  deposition_tool text,
  implant_tool text,
  source_system text not null default 'mock',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wafers_lot_wafer_date_unique unique (lot_id, wafer_id, process_date)
);

create table if not exists public.process_measurements (
  id uuid primary key default gen_random_uuid(),
  wafer_record_id uuid references public.wafers(id) on delete cascade,
  lot_id text not null,
  wafer_id text not null,
  measurement_date date not null,
  etch_rate numeric,
  pressure numeric,
  temperature numeric,
  exposure_time numeric,
  focus_offset numeric,
  dose numeric,
  deposition_rate numeric,
  thickness_uniformity numeric,
  implant_energy numeric,
  tilt_angle numeric,
  critical_dimension numeric,
  oxide_thickness numeric,
  resistivity numeric,
  vth numeric,
  leakage_current numeric,
  resistance numeric,
  defect_count integer,
  defect_density numeric,
  yield_value numeric,
  data_quality_status text not null default 'complete',
  source_run_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint process_measurements_wafer_date_unique unique (wafer_id, measurement_date),
  constraint process_measurements_source_unique unique (lot_id, wafer_id, measurement_date),
  constraint process_measurements_wafer_fk foreign key (lot_id, wafer_id, measurement_date)
    references public.wafers(lot_id, wafer_id, process_date)
    on update cascade
    on delete cascade,
  constraint process_measurements_yield_range check (yield_value is null or (yield_value >= 0 and yield_value <= 1)),
  constraint process_measurements_defect_count_nonnegative check (defect_count is null or defect_count >= 0),
  constraint process_measurements_defect_density_nonnegative check (defect_density is null or defect_density >= 0)
);

create table if not exists public.yield_risk_results (
  id uuid primary key default gen_random_uuid(),
  process_measurement_id uuid references public.process_measurements(id) on delete cascade,
  wafer_record_id uuid references public.wafers(id) on delete cascade,
  lot_id text not null,
  wafer_id text not null,
  analysis_date date not null,
  risk_score numeric(5, 2) not null,
  risk_level public.risk_level not null default 'unknown',
  pass_fail_risk public.pass_fail_risk not null default 'unknown',
  contributing_variables jsonb not null default '[]'::jsonb,
  evidence_metrics jsonb not null default '{}'::jsonb,
  rule_version text not null default 'rules-v1',
  model_version text,
  analysis_method text not null default 'rule_based',
  data_quality_status text not null default 'complete',
  calculated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint yield_risk_results_measurement_unique unique (process_measurement_id, rule_version),
  constraint yield_risk_results_score_range check (risk_score >= 0 and risk_score <= 100)
);

create table if not exists public.yield_documents (
  id uuid primary key default gen_random_uuid(),
  document_type public.document_type not null,
  title text not null,
  source_path text,
  source_uri text,
  content_hash text,
  summary text,
  metadata jsonb not null default '{}'::jsonb,
  pinecone_namespace text,
  indexed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint yield_documents_source_unique unique nulls not distinct (source_path, content_hash)
);

create table if not exists public.vector_sync_jobs (
  id uuid primary key default gen_random_uuid(),
  document_id uuid references public.yield_documents(id) on delete cascade,
  job_type text not null default 'index_document',
  status public.job_status not null default 'pending',
  pinecone_index_name text,
  pinecone_namespace text,
  chunk_count integer not null default 0,
  processed_chunk_count integer not null default 0,
  retry_count integer not null default 0,
  max_retries integer not null default 3,
  last_error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vector_sync_jobs_chunk_count_nonnegative check (chunk_count >= 0),
  constraint vector_sync_jobs_processed_chunk_count_nonnegative check (processed_chunk_count >= 0),
  constraint vector_sync_jobs_retry_count_nonnegative check (retry_count >= 0)
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  lot_id text,
  wafer_id text,
  report_date date,
  report_type text not null default 'yield_analysis',
  summary text,
  findings jsonb not null default '[]'::jsonb,
  recommended_actions jsonb not null default '[]'::jsonb,
  generated_from_conversation_id uuid,
  generated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  client_session_id text,
  title text not null default 'yield analysis conversation',
  selected_lot_id text,
  selected_wafer_id text,
  selected_process_date date,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_owner_required check (user_id is not null or client_session_id is not null)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  client_session_id text,
  role public.message_role not null,
  content text not null,
  query_type text,
  referenced_lot_id text,
  referenced_wafer_id text,
  referenced_process_date date,
  retrieved_context jsonb not null default '[]'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  model_name text,
  token_usage jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint messages_owner_required check (user_id is not null or client_session_id is not null)
);

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  client_session_id text,
  conversation_id uuid references public.conversations(id) on delete cascade,
  message_id uuid references public.messages(id) on delete cascade,
  rating integer not null,
  feedback_text text,
  category text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint feedback_rating_range check (rating between 1 and 5),
  constraint feedback_target_required check (conversation_id is not null or message_id is not null),
  constraint feedback_owner_required check (user_id is not null or client_session_id is not null)
);

create index if not exists wafers_lot_idx on public.wafers(lot_id);
create index if not exists wafers_process_date_idx on public.wafers(process_date);
create index if not exists process_measurements_lot_idx on public.process_measurements(lot_id);
create index if not exists process_measurements_measurement_date_idx on public.process_measurements(measurement_date);
create index if not exists process_measurements_yield_idx on public.process_measurements(yield_value);
create index if not exists process_measurements_defect_density_idx on public.process_measurements(defect_density);
create index if not exists yield_risk_results_level_idx on public.yield_risk_results(risk_level);
create index if not exists yield_risk_results_score_idx on public.yield_risk_results(risk_score desc);
create index if not exists yield_documents_type_idx on public.yield_documents(document_type);
create index if not exists vector_sync_jobs_status_idx on public.vector_sync_jobs(status);
create index if not exists reports_lot_wafer_idx on public.reports(lot_id, wafer_id);
create index if not exists conversations_user_idx on public.conversations(user_id);
create index if not exists conversations_client_session_idx on public.conversations(client_session_id);
create index if not exists messages_conversation_idx on public.messages(conversation_id, created_at);
create index if not exists messages_user_idx on public.messages(user_id);
create index if not exists messages_client_session_idx on public.messages(client_session_id);
create index if not exists feedback_user_idx on public.feedback(user_id);
create index if not exists feedback_client_session_idx on public.feedback(client_session_id);

create trigger set_wafers_updated_at
before update on public.wafers
for each row execute function public.set_updated_at();

create trigger set_process_measurements_updated_at
before update on public.process_measurements
for each row execute function public.set_updated_at();

create trigger set_yield_risk_results_updated_at
before update on public.yield_risk_results
for each row execute function public.set_updated_at();

create trigger set_yield_documents_updated_at
before update on public.yield_documents
for each row execute function public.set_updated_at();

create trigger set_vector_sync_jobs_updated_at
before update on public.vector_sync_jobs
for each row execute function public.set_updated_at();

create trigger set_reports_updated_at
before update on public.reports
for each row execute function public.set_updated_at();

create trigger set_conversations_updated_at
before update on public.conversations
for each row execute function public.set_updated_at();

create trigger set_messages_updated_at
before update on public.messages
for each row execute function public.set_updated_at();

create trigger set_feedback_updated_at
before update on public.feedback
for each row execute function public.set_updated_at();

alter table public.wafers enable row level security;
alter table public.process_measurements enable row level security;
alter table public.yield_risk_results enable row level security;
alter table public.yield_documents enable row level security;
alter table public.vector_sync_jobs enable row level security;
alter table public.reports enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.feedback enable row level security;

create policy "public clients can read wafers"
on public.wafers
for select
to anon, authenticated
using (public.is_public_client());

create policy "public clients can read process measurements"
on public.process_measurements
for select
to anon, authenticated
using (public.is_public_client());

create policy "public clients can read yield risk results"
on public.yield_risk_results
for select
to anon, authenticated
using (public.is_public_client());

create policy "public clients can read yield documents"
on public.yield_documents
for select
to anon, authenticated
using (public.is_public_client());

create policy "public clients can read vector sync jobs"
on public.vector_sync_jobs
for select
to anon, authenticated
using (public.is_public_client());

create policy "public clients can read reports"
on public.reports
for select
to anon, authenticated
using (public.is_public_client());

create policy "clients can read own conversations"
on public.conversations
for select
to anon, authenticated
using (
  (auth.uid() is not null and auth.uid() = user_id)
  or (client_session_id is not null)
);

create policy "clients can create own conversations"
on public.conversations
for insert
to anon, authenticated
with check (
  (auth.uid() is not null and auth.uid() = user_id)
  or (user_id is null and client_session_id is not null)
);

create policy "clients can update own conversations"
on public.conversations
for update
to anon, authenticated
using (
  (auth.uid() is not null and auth.uid() = user_id)
  or (client_session_id is not null)
)
with check (
  (auth.uid() is not null and auth.uid() = user_id)
  or (user_id is null and client_session_id is not null)
);

create policy "clients can read own messages"
on public.messages
for select
to anon, authenticated
using (
  (
    auth.uid() is not null
    and auth.uid() = user_id
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and c.user_id = auth.uid()
    )
  )
  or (
    client_session_id is not null
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and c.client_session_id = messages.client_session_id
    )
  )
);

create policy "clients can create own user messages"
on public.messages
for insert
to anon, authenticated
with check (
  role = 'user'
  and (
    (
      auth.uid() is not null
      and auth.uid() = user_id
      and exists (
        select 1
        from public.conversations c
        where c.id = messages.conversation_id
          and c.user_id = auth.uid()
      )
    )
    or (
      user_id is null
      and client_session_id is not null
      and exists (
        select 1
        from public.conversations c
        where c.id = messages.conversation_id
          and c.client_session_id = messages.client_session_id
      )
    )
  )
);

create policy "clients can read own feedback"
on public.feedback
for select
to anon, authenticated
using (
  (auth.uid() is not null and auth.uid() = user_id)
  or (client_session_id is not null)
);

create policy "clients can create own feedback"
on public.feedback
for insert
to anon, authenticated
with check (
  (auth.uid() is not null and auth.uid() = user_id)
  or (user_id is null and client_session_id is not null)
);

create policy "clients can update own feedback"
on public.feedback
for update
to anon, authenticated
using (
  (auth.uid() is not null and auth.uid() = user_id)
  or (client_session_id is not null)
)
with check (
  (auth.uid() is not null and auth.uid() = user_id)
  or (user_id is null and client_session_id is not null)
);

create policy "clients can delete own feedback"
on public.feedback
for delete
to anon, authenticated
using (
  (auth.uid() is not null and auth.uid() = user_id)
  or (client_session_id is not null)
);

revoke all on table
  public.wafers,
  public.process_measurements,
  public.yield_risk_results,
  public.yield_documents,
  public.vector_sync_jobs,
  public.reports,
  public.conversations,
  public.messages,
  public.feedback
from anon, authenticated;

grant usage on schema public to anon, authenticated;

grant select on table
  public.wafers,
  public.process_measurements,
  public.yield_risk_results,
  public.yield_documents,
  public.vector_sync_jobs,
  public.reports
to anon, authenticated;

grant select, insert, update, delete on table
  public.conversations,
  public.feedback
to anon, authenticated;

grant select, insert on table
  public.messages
to anon, authenticated;

grant all on table
  public.wafers,
  public.process_measurements,
  public.yield_risk_results,
  public.yield_documents,
  public.vector_sync_jobs,
  public.reports,
  public.conversations,
  public.messages,
  public.feedback
to service_role;

commit;
