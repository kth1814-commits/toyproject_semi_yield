export type WaferMeasurement = {
  id?: string;
  lot_id: string;
  wafer_id: string;
  measurement_date: string;
  critical_dimension: number | null;
  oxide_thickness?: number | null;
  vth: number | null;
  defect_count?: number | null;
  defect_density: number | null;
  resistance: number | null;
  leakage_current?: number | null;
  yield_value: number | null;
  data_quality_status?: string | null;
};

export type YieldRiskResult = {
  id?: string;
  lot_id: string;
  wafer_id: string;
  analysis_date: string;
  risk_score: number;
  risk_level: "low" | "medium" | "high" | "unknown";
  pass_fail_risk: "pass" | "fail_risk" | "unknown";
  contributing_variables: Array<{
    variable: string;
    label: string;
    score: number;
    weightedScore: number;
    value: number | null;
    reason: string;
  }>;
  evidence_metrics?: Record<string, unknown>;
  calculated_at?: string;
};

export type YieldDocument = {
  id: string;
  document_type: string;
  title: string;
  summary: string | null;
  source_path: string | null;
  source_uri: string | null;
  pinecone_namespace: string | null;
  indexed_at: string | null;
  metadata?: Record<string, unknown> | null;
};

export type VectorSyncJob = {
  id: string;
  document_id: string | null;
  job_type: string;
  status: string;
  pinecone_index_name: string | null;
  pinecone_namespace: string | null;
  chunk_count: number;
  processed_chunk_count: number;
  retry_count: number;
  last_error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
};
