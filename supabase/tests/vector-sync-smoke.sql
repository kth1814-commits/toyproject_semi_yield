-- Vector sync smoke test.
-- Read-only checks that the sync pipeline has produced records.

select
  count(*) as yield_document_count
from public.yield_documents;

select
  count(*) as vector_sync_job_count,
  count(*) filter (where status = 'succeeded') as succeeded_jobs,
  count(*) filter (where status = 'retryable_failed') as retryable_failed_jobs,
  count(*) filter (where status = 'running') as running_jobs
from public.vector_sync_jobs;

select
  id,
  document_type,
  title,
  source_path,
  source_uri,
  pinecone_namespace,
  indexed_at
from public.yield_documents
order by updated_at desc
limit 10;

-- Manual expectation:
-- - yield_documents should include the report and notebook source rows
-- - vector_sync_jobs should show successful indexing or reindexing jobs
-- - indexed_at should be populated for documents that were pushed to Pinecone
