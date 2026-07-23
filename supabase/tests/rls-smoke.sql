-- RLS smoke test.
-- This file inspects policy definitions and RLS flags without changing data.

select
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'wafers',
    'process_measurements',
    'yield_risk_results',
    'yield_documents',
    'vector_sync_jobs',
    'reports',
    'conversations',
    'messages',
    'feedback'
  )
order by tablename, policyname;

select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as force_rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'wafers',
    'process_measurements',
    'yield_risk_results',
    'yield_documents',
    'vector_sync_jobs',
    'reports',
    'conversations',
    'messages',
    'feedback'
  )
order by c.relname;

-- Manual expectation:
-- - anon/authenticated can read the public datasets required by the frontend
-- - writes to protected tables are restricted to service_role or Edge Functions
