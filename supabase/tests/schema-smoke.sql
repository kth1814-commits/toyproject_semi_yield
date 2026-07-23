-- Schema smoke test for the semiconductor yield RAG project.
-- Read-only checks only.

select
  table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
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
order by table_name;

select
  table_name,
  is_insertable_into,
  is_typed
from information_schema.views
where table_schema = 'public'
order by table_name;

select
  schemaname,
  tablename,
  rowsecurity
from pg_tables
join pg_class on pg_class.relname = pg_tables.tablename
join pg_namespace on pg_namespace.oid = pg_class.relnamespace
where schemaname = 'public'
  and tablename in ('wafers', 'process_measurements', 'yield_risk_results', 'yield_documents', 'vector_sync_jobs', 'reports', 'conversations', 'messages', 'feedback')
order by tablename;
