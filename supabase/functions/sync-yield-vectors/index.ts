import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

type YieldDocument = {
  id: string;
  document_type: string;
  title: string;
  source_path: string | null;
  source_uri: string | null;
  summary: string | null;
  metadata: Record<string, unknown> | null;
  pinecone_namespace: string | null;
  indexed_at: string | null;
};

type PineconeVector = {
  id: string;
  values: number[];
  metadata: Record<string, unknown>;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-function-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const requiredEnv = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const requiredAnyEnv = (names: string[]) => {
  for (const name of names) {
    const value = Deno.env.get(name);
    if (value) return value;
  }
  throw new Error(`Missing required environment variable: ${names.join(" or ")}`);
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const normalizePineconeHost = (host: string) => {
  const trimmed = host.replace(/\/$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

function assertSyncSecret(request: Request) {
  const expected = Deno.env.get("VECTOR_SYNC_SECRET");
  if (!expected) return;

  const actual = request.headers.get("x-function-secret");
  if (actual !== expected) {
    throw new Response(JSON.stringify({ error: "Unauthorized sync request" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}

function getDocumentText(document: YieldDocument): string {
  const metadata = document.metadata ?? {};
  const metadataText =
    metadata.content ??
    metadata.text ??
    metadata.raw_text ??
    metadata.body ??
    metadata.markdown ??
    "";

  const parts = [
    `Title: ${document.title}`,
    `Document type: ${document.document_type}`,
    document.summary ? `Summary: ${document.summary}` : "",
    typeof metadataText === "string" ? metadataText : JSON.stringify(metadataText),
  ].filter(Boolean);

  return parts.join("\n\n").trim();
}

function chunkText(text: string, maxChars = 1800, overlapChars = 180): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!normalized) return [];

  const chunks: string[] = [];
  let start = 0;

  while (start < normalized.length) {
    const hardEnd = Math.min(start + maxChars, normalized.length);
    let end = hardEnd;

    if (hardEnd < normalized.length) {
      const paragraphBreak = normalized.lastIndexOf("\n\n", hardEnd);
      const sentenceBreak = normalized.lastIndexOf(". ", hardEnd);
      const softEnd = Math.max(paragraphBreak, sentenceBreak);
      if (softEnd > start + maxChars * 0.5) end = softEnd;
    }

    const chunk = normalized.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= normalized.length) break;
    start = Math.max(0, end - overlapChars);
  }

  return chunks;
}

async function embedText(text: string, taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") {
  const apiKey = requiredEnv("GEMINI_API_KEY");
  const model = Deno.env.get("GEMINI_EMBEDDING_MODEL") ?? "text-embedding-004";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${apiKey}`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      taskType,
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini embedding failed: ${response.status} ${await response.text()}`);
  }

  const payload = await response.json();
  const values = payload?.embedding?.values;
  if (!Array.isArray(values)) {
    throw new Error("Gemini embedding response did not include embedding.values");
  }

  return values.map(Number);
}

async function pineconeRequest(path: string, body: Record<string, unknown>) {
  const apiKey = requiredEnv("PINECONE_API_KEY");
  const host = normalizePineconeHost(requiredEnv("PINECONE_HOST"));
  const response = await fetch(`${host}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Api-Key": apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`Pinecone ${path} failed: ${response.status} ${await response.text()}`);
  }

  return response.json().catch(() => ({}));
}

async function upsertPineconeVectors(vectors: PineconeVector[], namespace: string) {
  if (vectors.length === 0) return;
  await pineconeRequest("/vectors/upsert", { namespace, vectors });
}

async function deletePineconeDocument(documentId: string, namespace: string) {
  await pineconeRequest("/vectors/delete", {
    namespace,
    filter: {
      document_id: { "$eq": documentId },
    },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    assertSyncSecret(request);

    const body = await request.json().catch(() => ({}));
    const documentId = typeof body.document_id === "string" ? body.document_id : undefined;
    const action = body.action === "delete" ? "delete" : "upsert";
    const reindex = body.reindex === true;
    const limit = Number.isFinite(Number(body.limit)) ? Math.min(Number(body.limit), 100) : 25;
    const namespace = typeof body.namespace === "string"
      ? body.namespace
      : Deno.env.get("PINECONE_NAMESPACE") ?? "yield-documents";

    const supabase = createClient(
      requiredAnyEnv(["SUPABASE_URL", "PROJECT_SUPABASE_URL"]),
      requiredAnyEnv(["SUPABASE_SERVICE_ROLE_KEY", "PROJECT_SUPABASE_SERVICE_ROLE_KEY"]),
      {
      auth: { persistSession: false },
      },
    );

    if (action === "delete") {
      if (!documentId) return jsonResponse({ error: "document_id is required for delete action" }, 400);

      const { data: job, error: jobError } = await supabase
        .from("vector_sync_jobs")
        .insert({
          document_id: documentId,
          job_type: "delete_document",
          status: "running",
          pinecone_index_name: Deno.env.get("PINECONE_INDEX_NAME") ?? null,
          pinecone_namespace: namespace,
          started_at: new Date().toISOString(),
        })
        .select("id")
        .single();

      if (jobError) throw jobError;

      try {
        await deletePineconeDocument(documentId, namespace);

        await supabase
          .from("vector_sync_jobs")
          .update({
            status: "succeeded",
            finished_at: new Date().toISOString(),
          })
          .eq("id", job.id);

        await supabase
          .from("yield_documents")
          .update({
            indexed_at: null,
            pinecone_namespace: namespace,
          })
          .eq("id", documentId);

        return jsonResponse({ namespace, deletedDocuments: [{ documentId }] });
      } catch (deleteError) {
        await supabase
          .from("vector_sync_jobs")
          .update({
            status: "retryable_failed",
            last_error: deleteError instanceof Error ? deleteError.message : String(deleteError),
            finished_at: new Date().toISOString(),
          })
          .eq("id", job.id);
        throw deleteError;
      }
    }

    let query = supabase
      .from("yield_documents")
      .select("id,document_type,title,source_path,source_uri,summary,metadata,pinecone_namespace,indexed_at")
      .order("updated_at", { ascending: true })
      .limit(limit);

    if (documentId) query = query.eq("id", documentId);
    if (!reindex && !documentId) query = query.is("indexed_at", null);

    const { data: documents, error } = await query;
    if (error) throw error;

    const indexedDocuments = [];
    const skippedDocuments = [];

    for (const document of (documents ?? []) as YieldDocument[]) {
      const text = getDocumentText(document);
      const chunks = chunkText(text);

      if (chunks.length === 0) {
        skippedDocuments.push({ documentId: document.id, reason: "empty_document_text" });
        continue;
      }

      const { data: job, error: jobError } = await supabase
        .from("vector_sync_jobs")
        .insert({
          document_id: document.id,
          job_type: document.indexed_at || reindex ? "reindex_document" : "index_document",
          status: "running",
          pinecone_index_name: Deno.env.get("PINECONE_INDEX_NAME") ?? null,
          pinecone_namespace: namespace,
          chunk_count: chunks.length,
          processed_chunk_count: 0,
          started_at: new Date().toISOString(),
        })
        .select("id")
        .single();

      if (jobError) throw jobError;

      try {
        if (document.indexed_at || reindex) {
          await deletePineconeDocument(document.id, namespace);
        }

        const metadata = document.metadata ?? {};
        const lotId = typeof metadata.lot_id === "string" ? metadata.lot_id : null;
        const yieldGrade = typeof metadata.yield_grade === "string"
          ? metadata.yield_grade
          : typeof metadata.risk_level === "string"
            ? metadata.risk_level
            : null;
        const relatedProcessVariables = Array.isArray(metadata.related_process_variables)
          ? metadata.related_process_variables
          : Array.isArray(metadata.process_variables)
            ? metadata.process_variables
            : [];

        const vectors: PineconeVector[] = [];
        for (let index = 0; index < chunks.length; index += 1) {
          const chunk = chunks[index];
          const values = await embedText(chunk, "RETRIEVAL_DOCUMENT");
          vectors.push({
            id: `yield_document:${document.id}:chunk:${index}`,
            values,
            metadata: {
              document_id: document.id,
              document_type: document.document_type,
              title: document.title,
              source_path: document.source_path,
              source_uri: document.source_uri,
              lot_id: lotId,
              yield_grade: yieldGrade,
              related_process_variables: relatedProcessVariables,
              process_area: metadata.process_area ?? null,
              defect_pattern: metadata.defect_pattern ?? null,
              chunk_index: index,
              chunk_text: chunk,
            },
          });
        }

        await upsertPineconeVectors(vectors, namespace);

        await supabase
          .from("vector_sync_jobs")
          .update({
            status: "succeeded",
            processed_chunk_count: vectors.length,
            finished_at: new Date().toISOString(),
          })
          .eq("id", job.id);

        await supabase
          .from("yield_documents")
          .update({
            indexed_at: new Date().toISOString(),
            pinecone_namespace: namespace,
          })
          .eq("id", document.id);

        indexedDocuments.push({ documentId: document.id, chunks: vectors.length });
      } catch (syncError) {
        await supabase
          .from("vector_sync_jobs")
          .update({
            status: "retryable_failed",
            last_error: syncError instanceof Error ? syncError.message : String(syncError),
            finished_at: new Date().toISOString(),
          })
          .eq("id", job.id);

        throw syncError;
      }
    }

    return jsonResponse({
      namespace,
      selectedDocuments: documents?.length ?? 0,
      indexedDocuments,
      skippedDocuments,
    });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error(error);
    return jsonResponse({ error: error instanceof Error ? error.message : "Unknown sync-yield-vectors error" }, 500);
  }
});
