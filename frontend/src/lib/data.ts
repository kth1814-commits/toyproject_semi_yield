import { invokeFunction, isSupabaseConfigured, supabase } from "./supabase";
import { generateMockMeasurements, generateMockRiskResults, mockDocuments, mockVectorJobs } from "./mockData";
import type { VectorSyncJob, WaferMeasurement, YieldDocument, YieldRiskResult } from "./types";

export type DataSource = "supabase" | "mock";

const mockMeasurements = generateMockMeasurements();
const mockRiskResults = generateMockRiskResults(mockMeasurements);
const enableMockFallback = (import.meta.env.VITE_ENABLE_MOCK_FALLBACK ?? "true") !== "false";
const pageSize = 1000;

function fallbackToMock<T>(label: string, data: T): { source: DataSource; data: T } {
  if (import.meta.env.DEV) {
    console.warn(`[mock fallback] ${label}`);
  }

  return { source: "mock", data };
}

async function fetchAllRows<T>(
  buildQuery: (from: number, to: number) => Promise<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];

  while (true) {
    const batch = await buildQuery(rows.length, rows.length + pageSize - 1);
    if (batch.error) throw batch.error;

    const chunk = batch.data ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) {
      break;
    }
  }

  return rows;
}

export async function getMeasurements(): Promise<{ source: DataSource; data: WaferMeasurement[] }> {
  if (!supabase || !isSupabaseConfigured) return { source: "mock", data: mockMeasurements };
  const client = supabase;

  try {
    const rows = await fetchAllRows<WaferMeasurement>(async (from, to) => {
      return client
        .from("process_measurements")
        .select("id,lot_id,wafer_id,measurement_date,critical_dimension,oxide_thickness,vth,defect_count,defect_density,resistance,leakage_current,yield_value,data_quality_status")
        .order("measurement_date", { ascending: true })
        .range(from, to);
    });

    if (rows.length === 0 && enableMockFallback) {
      return fallbackToMock("process_measurements has no rows.", mockMeasurements);
    }

    return { source: "supabase", data: rows };
  } catch (error) {
    if (!enableMockFallback) throw error;
    console.warn(error);
    return fallbackToMock("process_measurements query failed.", mockMeasurements);
  }
}

export async function getRiskResults(): Promise<{ source: DataSource; data: YieldRiskResult[] }> {
  if (!supabase || !isSupabaseConfigured) return { source: "mock", data: mockRiskResults };
  const client = supabase;

  try {
    const rows = await fetchAllRows<YieldRiskResult>(async (from, to) => {
      return client
        .from("yield_risk_results")
        .select("id,lot_id,wafer_id,analysis_date,risk_score,risk_level,pass_fail_risk,contributing_variables,evidence_metrics,calculated_at")
        .order("risk_score", { ascending: false })
        .range(from, to);
    });

    if (rows.length === 0 && enableMockFallback) {
      return fallbackToMock("yield_risk_results has no rows.", mockRiskResults);
    }

    return { source: "supabase", data: rows };
  } catch (error) {
    if (!enableMockFallback) throw error;
    console.warn(error);
    return fallbackToMock("yield_risk_results query failed.", mockRiskResults);
  }
}

export async function getDocuments(): Promise<{ source: DataSource; data: YieldDocument[] }> {
  if (!supabase || !isSupabaseConfigured) return { source: "mock", data: mockDocuments };

  try {
    const { data, error } = await supabase
      .from("yield_documents")
      .select("id,document_type,title,summary,source_path,source_uri,pinecone_namespace,indexed_at,metadata")
      .order("updated_at", { ascending: false })
      .limit(100);

    if (error) throw error;
    if ((data ?? []).length === 0 && enableMockFallback) {
      return fallbackToMock("yield_documents has no rows.", mockDocuments);
    }

    return { source: "supabase", data: (data ?? []) as YieldDocument[] };
  } catch (error) {
    if (!enableMockFallback) throw error;
    console.warn(error);
    return fallbackToMock("yield_documents query failed.", mockDocuments);
  }
}

export async function getVectorJobs(): Promise<{ source: DataSource; data: VectorSyncJob[] }> {
  if (!supabase || !isSupabaseConfigured) return { source: "mock", data: mockVectorJobs };

  try {
    const { data, error } = await supabase
      .from("vector_sync_jobs")
      .select("id,document_id,job_type,status,pinecone_index_name,pinecone_namespace,chunk_count,processed_chunk_count,retry_count,last_error,started_at,finished_at,created_at")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) throw error;
    if ((data ?? []).length === 0 && enableMockFallback) {
      return fallbackToMock("vector_sync_jobs has no rows.", mockVectorJobs);
    }

    return { source: "supabase", data: (data ?? []) as VectorSyncJob[] };
  } catch (error) {
    if (!enableMockFallback) throw error;
    console.warn(error);
    return fallbackToMock("vector_sync_jobs query failed.", mockVectorJobs);
  }
}

export async function invokeOrMock<T>(name: string, body: Record<string, unknown>, mockResponse: T): Promise<T> {
  if (!isSupabaseConfigured) {
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    return mockResponse;
  }

  try {
    return await invokeFunction<T>(name, body);
  } catch (error) {
    if (!enableMockFallback) throw error;
    if (import.meta.env.DEV) {
      console.warn(`[mock fallback] ${name} Edge Function failed.`, error);
    }
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    return mockResponse;
  }
}
