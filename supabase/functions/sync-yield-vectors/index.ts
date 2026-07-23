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

type IncomingYieldDocument = {
  id?: string;
  document_type: string;
  title: string;
  source_path?: string | null;
  source_uri?: string | null;
  content_hash?: string | null;
  summary?: string | null;
  metadata?: Record<string, unknown> | null;
  pinecone_namespace?: string | null;
};

type PineconeVector = {
  id: string;
  values: number[];
  metadata: Record<string, unknown>;
};

type SyncDocument = YieldDocument & {
  content_hash?: string | null;
};

type MeasurementRow = {
  lot_id: string;
  wafer_id: string;
  measurement_date: string;
  critical_dimension: number | null;
  vth: number | null;
  oxide_thickness: number | null;
  yield_value: number | null;
};

type LotSummary = {
  lot_id: string;
  wafer_count: number;
  avg_critical_dimension: number | null;
  avg_vth: number | null;
  avg_oxide_thickness: number | null;
  avg_yield: number | null;
  max_yield: number | null;
  min_yield: number | null;
  analysis_start: string | null;
  analysis_end: string | null;
  yield_grade: string;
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

function getEmbeddingModelConfig() {
  const model = Deno.env.get("GEMINI_EMBEDDING_MODEL") ?? "gemini-embedding-2";
  const outputDimensionality = Number(Deno.env.get("GEMINI_EMBEDDING_DIMENSION") ?? "768");
  return {
    model,
    outputDimensionality: Number.isFinite(outputDimensionality) && outputDimensionality > 0 ? Math.floor(outputDimensionality) : 768,
  };
}

function compactMetadata(metadata: Record<string, unknown>) {
  return Object.entries(metadata).reduce<Record<string, string | number | boolean | string[]>>((acc, [key, value]) => {
    if (value === null || value === undefined) return acc;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      acc[key] = value;
      return acc;
    }
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      acc[key] = value;
      return acc;
    }
    acc[key] = JSON.stringify(value);
    return acc;
  }, {});
}

function getLotIds(count: number, prefix = "LOT") {
  return Array.from({ length: count }, (_, index) => `${prefix}_${String(index + 1).padStart(4, "0")}`);
}

function shuffle<T>(values: T[]) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function hashToUuid(input: string) {
  let hashA = 0x811c9dc5;
  let hashB = 0x811c9dc5;

  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    hashA ^= code;
    hashA = Math.imul(hashA, 0x01000193);
    hashB = Math.imul(hashB ^ hashA, 0x01000193);
  }

  const toHex = (value: number) => (value >>> 0).toString(16).padStart(8, "0");
  const raw = `${toHex(hashA)}${toHex(hashB)}${toHex(hashA ^ hashB)}${toHex((hashA + hashB) >>> 0)}`;
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20, 32)}`;
}

function getFileExtension(path: string | null) {
  if (!path) return "";
  const match = path.match(/(\.[^.\/\\]+)$/);
  return match?.[1] ?? "";
}

function buildSyntheticLotDocument(document: SyncDocument, lotId: string, index: number): SyncDocument {
  const suffix = `lot-${String(index + 1).padStart(4, "0")}`;
  const normalizedTitle = document.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const basePath = document.source_path ?? (normalizedTitle || "document");
  const ext = getFileExtension(basePath);
  const stem = ext ? basePath.slice(0, -ext.length) : basePath;
  const sourcePath = `${stem}-${suffix}${ext || ".md"}`;
  const contentHash = `${document.content_hash ?? `content-${document.id}`}-${suffix}`;
  const stableId = hashToUuid(`${document.id}:${lotId}:${suffix}`);
  const metadata = {
    ...(document.metadata ?? {}),
    document_id: lotId,
    lot_id: lotId,
  };

  return {
    ...document,
    id: stableId,
    title: `${document.title} (${lotId})`,
    source_path: sourcePath,
    content_hash: contentHash,
    summary: document.summary ? `${document.summary} [${lotId}]` : document.summary,
    metadata,
  };
}

function formatPercent(value: number | null, digits = 2) {
  return value === null ? "N/A" : `${(value * 100).toFixed(digits)}%`;
}

function formatNumber(value: number | null, digits = 4) {
  return value === null ? "N/A" : value.toFixed(digits);
}

function buildLotSummaries(rows: MeasurementRow[]): LotSummary[] {
  const lotMap = new Map<string, {
    waferIds: Set<string>;
    dates: string[];
    criticalDimensionValues: number[];
    vthValues: number[];
    oxideThicknessValues: number[];
    yieldValues: number[];
  }>();

  for (const row of rows) {
    if (!lotMap.has(row.lot_id)) {
      lotMap.set(row.lot_id, {
        waferIds: new Set<string>(),
        dates: [],
        criticalDimensionValues: [],
        vthValues: [],
        oxideThicknessValues: [],
        yieldValues: [],
      });
    }

    const bucket = lotMap.get(row.lot_id)!;
    bucket.waferIds.add(row.wafer_id);
    bucket.dates.push(row.measurement_date);
    if (typeof row.critical_dimension === "number" && Number.isFinite(row.critical_dimension)) bucket.criticalDimensionValues.push(row.critical_dimension);
    if (typeof row.vth === "number" && Number.isFinite(row.vth)) bucket.vthValues.push(row.vth);
    if (typeof row.oxide_thickness === "number" && Number.isFinite(row.oxide_thickness)) bucket.oxideThicknessValues.push(row.oxide_thickness);
    if (typeof row.yield_value === "number" && Number.isFinite(row.yield_value)) bucket.yieldValues.push(row.yield_value);
  }

  const average = (values: number[]) => values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

  return [...lotMap.entries()].map(([lotId, bucket]) => {
    const orderedDates = [...bucket.dates].sort();
    const avgYield = average(bucket.yieldValues);
    return {
      lot_id: lotId,
      wafer_count: bucket.waferIds.size,
      avg_critical_dimension: average(bucket.criticalDimensionValues),
      avg_vth: average(bucket.vthValues),
      avg_oxide_thickness: average(bucket.oxideThicknessValues),
      avg_yield: avgYield,
      max_yield: bucket.yieldValues.length > 0 ? Math.max(...bucket.yieldValues) : null,
      min_yield: bucket.yieldValues.length > 0 ? Math.min(...bucket.yieldValues) : null,
      analysis_start: orderedDates[0] ?? null,
      analysis_end: orderedDates.at(-1) ?? null,
      yield_grade: avgYield === null ? "unknown" : avgYield >= 0.9 ? "high" : avgYield >= 0.75 ? "medium" : "low",
    };
  });
}

function buildLotSummaryDocument(document: SyncDocument, summary: LotSummary, index: number): SyncDocument {
  const suffix = summary.lot_id.toLowerCase();
  const normalizedTitle = document.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const basePath = document.source_path ?? (normalizedTitle || "document");
  const ext = getFileExtension(basePath);
  const stem = ext ? basePath.slice(0, -ext.length) : basePath;
  const sourcePath = `${stem}-${suffix}${ext || ".md"}`;
  const contentHash = `${document.content_hash ?? `content-${document.id}`}-${suffix}-${formatNumber(summary.avg_yield, 6)}-${formatNumber(summary.avg_critical_dimension, 6)}`;
  const stableId = hashToUuid(`${document.id}:${summary.lot_id}:${contentHash}`);
  const content = [
    `Lot ID: ${summary.lot_id}`,
    `Wafer count: ${summary.wafer_count}`,
    `Average critical dimension: ${formatNumber(summary.avg_critical_dimension, 4)}`,
    `Average Vth: ${formatNumber(summary.avg_vth, 4)}`,
    `Average oxide thickness: ${formatNumber(summary.avg_oxide_thickness, 4)}`,
    `Average yield: ${formatPercent(summary.avg_yield, 2)}`,
    `Max yield: ${formatPercent(summary.max_yield, 2)}`,
    `Min yield: ${formatPercent(summary.min_yield, 2)}`,
    `Analysis period: ${summary.analysis_start ?? "N/A"} ~ ${summary.analysis_end ?? "N/A"}`,
  ].join("\n");

  return {
    ...document,
    id: stableId,
    title: `Yield Lot Summary ${summary.lot_id}`,
    source_path: sourcePath,
    content_hash: contentHash,
    summary: [
      `${summary.lot_id} summary`,
      `avg yield ${formatPercent(summary.avg_yield, 2)}`,
      `avg CD ${formatNumber(summary.avg_critical_dimension, 4)}`,
      `avg Vth ${formatNumber(summary.avg_vth, 4)}`,
      `avg oxide thickness ${formatNumber(summary.avg_oxide_thickness, 4)}`,
      `max yield ${formatPercent(summary.max_yield, 2)}`,
      `min yield ${formatPercent(summary.min_yield, 2)}`,
    ].join(", "),
    metadata: {
      ...(document.metadata ?? {}),
      document_id: summary.lot_id,
      lot_id: summary.lot_id,
      yield_grade: summary.yield_grade,
      wafer_count: summary.wafer_count,
      avg_critical_dimension: summary.avg_critical_dimension,
      avg_vth: summary.avg_vth,
      avg_oxide_thickness: summary.avg_oxide_thickness,
      avg_yield: summary.avg_yield,
      max_yield: summary.max_yield,
      min_yield: summary.min_yield,
      analysis_start: summary.analysis_start,
      analysis_end: summary.analysis_end,
      source_kind: "lot_summary",
      content,
    },
  };
}

function getVectorDocumentId(document: SyncDocument) {
  const metadata = document.metadata ?? {};
  if (typeof metadata.document_id === "string" && metadata.document_id.length > 0) {
    return metadata.document_id;
  }

  if (typeof metadata.lot_id === "string" && metadata.lot_id.length > 0) {
    return metadata.lot_id;
  }

  return document.id;
}

async function fetchAllMeasurements(supabase: ReturnType<typeof createClient>) {
  const pageSize = 1000;
  const rows: MeasurementRow[] = [];

  while (true) {
    const { data, error } = await supabase
      .from("process_measurements")
      .select("lot_id,wafer_id,measurement_date,critical_dimension,vth,oxide_thickness,yield_value")
      .order("lot_id", { ascending: true })
      .order("wafer_id", { ascending: true })
      .range(rows.length, rows.length + pageSize - 1);

    if (error) throw error;

    const batch = (data ?? []) as MeasurementRow[];
    if (batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }

  return rows;
}

async function embedText(text: string) {
  const apiKey = requiredEnv("GEMINI_API_KEY");
  const { model, outputDimensionality } = getEmbeddingModelConfig();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${apiKey}`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: { parts: [{ text }] },
      output_dimensionality: outputDimensionality,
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
    let documentId = typeof body.document_id === "string" ? body.document_id : undefined;
    const incomingDocuments = Array.isArray(body.documents) ? body.documents : [];
    const generateLotVariants = body.generate_lot_variants === true;
    const lotCount = Number.isFinite(Number(body.lot_count)) ? Math.max(1, Math.min(Number(body.lot_count), 10)) : 10;
    const lotIds = generateLotVariants ? getLotIds(lotCount, typeof body.lot_prefix === "string" ? body.lot_prefix : "LOT") : [];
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

    if (incomingDocuments.length > 0) {
      const documentsToUpsert = incomingDocuments.map((document: IncomingYieldDocument) => ({
        id: document.id ?? undefined,
        document_type: document.document_type,
        title: document.title,
        source_path: document.source_path ?? null,
        source_uri: document.source_uri ?? null,
        content_hash: document.content_hash ?? null,
        summary: document.summary ?? null,
        metadata: document.metadata ?? {},
        pinecone_namespace: document.pinecone_namespace ?? namespace,
      }));

      const { data: upsertedDocuments, error: documentUpsertError } = await supabase
        .from("yield_documents")
        .upsert(documentsToUpsert, { onConflict: "source_path,content_hash" })
        .select("id,document_type,title,source_path,source_uri,summary,metadata,pinecone_namespace,indexed_at");

      if (documentUpsertError) throw documentUpsertError;
      if (!documentId && upsertedDocuments?.length === 1) {
        documentId = upsertedDocuments[0].id;
      }
    }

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
          .delete()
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
    if (incomingDocuments.length > 0 && !documentId) {
      const documentIds = incomingDocuments
        .map((document: IncomingYieldDocument) => document.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0);
      if (documentIds.length > 0) {
        query = query.in("id", documentIds);
      }
    }
    if (!reindex && !documentId) query = query.is("indexed_at", null);

    const { data: documents, error } = await query;
    if (error) throw error;

    const sourceDocuments = (documents ?? []) as YieldDocument[];
    let documentsToProcess: SyncDocument[] = sourceDocuments;

    if (generateLotVariants) {
      const measurementRows = await fetchAllMeasurements(supabase);
      const lotSummaries = shuffle(buildLotSummaries(measurementRows)).slice(0, lotIds.length);
      const seedDocument =
        sourceDocuments.find((document) => document.source_path === "yield.pdf")
        ?? sourceDocuments.find((document) => document.content_hash === "yield-pdf-v1")
        ?? sourceDocuments.find((document) => document.document_type === "yield_report" && document.source_path !== "connectivity-test.txt")
        ?? sourceDocuments.find((document) => document.document_type === "yield_report")
        ?? sourceDocuments[0];

      documentsToProcess = lotSummaries.length > 0 && seedDocument
        ? lotSummaries.map((summary, index) => buildLotSummaryDocument(seedDocument, summary, index))
        : sourceDocuments.map((document, index) => buildSyntheticLotDocument(document, lotIds[index] ?? `LOT_${String(index + 1).padStart(4, "0")}`, index));
    }

    if (generateLotVariants && documentsToProcess.length > 0) {
      const { data: persistedDocuments, error: persistError } = await supabase
        .from("yield_documents")
        .upsert(documentsToProcess, { onConflict: "source_path,content_hash" })
        .select("id,document_type,title,source_path,source_uri,summary,metadata,pinecone_namespace,indexed_at,content_hash");

      if (persistError) throw persistError;
      documentsToProcess = (persistedDocuments ?? []) as SyncDocument[];
    }

    const indexedDocuments = [];
    const skippedDocuments = [];

    for (const document of documentsToProcess) {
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
        const vectorDocumentId = getVectorDocumentId(document);

        if (document.indexed_at || reindex) {
          await deletePineconeDocument(vectorDocumentId, namespace);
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
          const values = await embedText(chunk);
        vectors.push({
          id: `yield_document:${vectorDocumentId}:chunk:${index}`,
          values,
          metadata: {
            document_id: vectorDocumentId,
            document_type: document.document_type,
            title: document.title,
            ...compactMetadata({
              source_path: document.source_path,
              source_uri: document.source_uri,
              lot_id: lotId,
              yield_grade: yieldGrade,
              related_process_variables: relatedProcessVariables,
              process_area: metadata.process_area,
              defect_pattern: metadata.defect_pattern,
            }),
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
      selectedDocuments: documentsToProcess.length,
      indexedDocuments,
      skippedDocuments,
      generateLotVariants,
      lotCount: generateLotVariants ? documentsToProcess.length : 0,
    });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error(error);
    return jsonResponse({ error: error instanceof Error ? error.message : "Unknown sync-yield-vectors error" }, 500);
  }
});
