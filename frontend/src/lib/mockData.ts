import type { WaferMeasurement, YieldDocument, YieldRiskResult, VectorSyncJob } from "./types";

const seededNoise = (seed: number, scale = 1) => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * 2 * scale;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const dateFromOffset = (offset: number) => {
  const date = new Date("2023-01-01T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

export function generateMockMeasurements(count = 1250): WaferMeasurement[] {
  return Array.from({ length: count }, (_, index) => {
    const lotIndex = Math.floor(index / 25) + 1;
    const waferIndex = (index % 25) + 1;
    const lotDrift = seededNoise(lotIndex, 1);
    const defectSpike = waferIndex % 17 === 0 || lotIndex % 13 === 0 ? 0.2 : 0;
    const criticalDimension = 21.2 + lotDrift * 0.7 + seededNoise(index + 1, 1.05);
    const vth = 0.6 + seededNoise(index + 11, 0.055) + lotDrift * 0.012;
    const defectDensity = clamp(0.62 + seededNoise(index + 21, 0.19) + defectSpike, 0.05, 1.35);
    const resistance = 98 + seededNoise(index + 31, 8) + lotDrift * 3;
    const leakageCurrent = clamp(0.00022 + seededNoise(index + 41, 0.00013), 0.00004, 0.00062);
    const cdPenalty = Math.abs(criticalDimension - 21.2) * 0.07;
    const vthPenalty = Math.abs(vth - 0.6) * 1.3;
    const defectPenalty = Math.max(0, defectDensity - 0.75) * 0.42;
    const leakagePenalty = Math.max(0, leakageCurrent - 0.00028) * 240;

    return {
      lot_id: `LOT_${String(lotIndex).padStart(4, "0")}`,
      wafer_id: `W${String(waferIndex).padStart(3, "0")}`,
      measurement_date: dateFromOffset(lotIndex - 1),
      critical_dimension: criticalDimension,
      oxide_thickness: 55 + seededNoise(index + 51, 2.4),
      vth,
      defect_count: Math.max(0, Math.round(520 + defectDensity * 160 + seededNoise(index + 61, 45))),
      defect_density: defectDensity,
      resistance,
      leakage_current: leakageCurrent,
      yield_value: clamp(0.94 - cdPenalty - vthPenalty - defectPenalty - leakagePenalty + seededNoise(index + 71, 0.025), 0.15, 0.98),
      data_quality_status: "mock",
    };
  });
}

export function generateMockRiskResults(measurements: WaferMeasurement[]): YieldRiskResult[] {
  return measurements.map((row) => {
    const cdRisk = Math.min(100, Math.abs((row.critical_dimension ?? 21.2) - 21.2) * 38);
    const vthRisk = Math.min(100, Math.abs((row.vth ?? 0.6) - 0.6) * 900);
    const defectRisk = Math.min(100, Math.max(0, ((row.defect_density ?? 0.6) - 0.7) * 180));
    const resistanceRisk = Math.min(100, Math.abs((row.resistance ?? 98) - 98) * 4);
    const riskScore = Math.min(100, cdRisk * 0.3 + vthRisk * 0.22 + defectRisk * 0.22 + resistanceRisk * 0.1 + (row.yield_value && row.yield_value < 0.8 ? 18 : 0));
    const riskLevel = riskScore >= 70 ? "high" : riskScore >= 40 ? "medium" : "low";

    return {
      lot_id: row.lot_id,
      wafer_id: row.wafer_id,
      analysis_date: row.measurement_date,
      risk_score: Math.round(riskScore * 100) / 100,
      risk_level: riskLevel,
      pass_fail_risk: row.yield_value && row.yield_value >= 0.9 && riskScore < 40 ? "pass" : "fail_risk",
      contributing_variables: [
        { variable: "critical_dimension", label: "임계 치수 이탈률", score: cdRisk, weightedScore: cdRisk * 0.3, value: row.critical_dimension, reason: "상관계수 0.653 기반 주요 위험 요인" },
        { variable: "vth", label: "Vth 변동", score: vthRisk, weightedScore: vthRisk * 0.22, value: row.vth, reason: "문턱 전압 편차 확대" },
        { variable: "defect_density", label: "결함 밀도 급증", score: defectRisk, weightedScore: defectRisk * 0.22, value: row.defect_density, reason: "결함 분포 이상 확대" },
      ].sort((a, b) => b.weightedScore - a.weightedScore),
      calculated_at: new Date().toISOString(),
    };
  });
}

export const mockDocuments: YieldDocument[] = [
  {
    id: "doc-yield-001",
    document_type: "yield_report",
    title: "1차 반도체 수율 저하 원인 분석 보고서",
    summary: "임계 치수, Vth, 산화막 두께, 결함 밀도 중심으로 수율 변동 원인을 정리한 보고서입니다.",
    source_path: "yield.pdf",
    source_uri: "/yield.pdf",
    pinecone_namespace: "yield-documents",
    indexed_at: new Date().toISOString(),
    metadata: {
      lot_id: "LOT_0001",
      yield_grade: "medium",
      related_process_variables: ["critical_dimension", "vth", "defect_density"],
    },
  },
  {
    id: "doc-yield-code-001",
    document_type: "analysis_note",
    title: "1차 분석용 파이썬 노트북",
    summary: "수율 EDA, 변수 상관관계, 분포 확인을 위한 Jupyter Notebook 코드입니다.",
    source_path: "yield-code.ipynb",
    source_uri: "https://colab.research.google.com/drive/1cz92tfLeBK5IyVjmw56b85khFxSZeKMX?usp=drive_link",
    pinecone_namespace: "yield-documents",
    indexed_at: new Date().toISOString(),
    metadata: {
      lot_id: "LOT_0001",
      yield_grade: "medium",
      related_process_variables: ["critical_dimension", "vth", "defect_density", "resistance"],
    },
  },
];

export const mockVectorJobs: VectorSyncJob[] = [
  {
    id: "job-vector-001",
    document_id: "doc-yield-001",
    job_type: "index_document",
    status: "succeeded",
    pinecone_index_name: "toyproject",
    pinecone_namespace: "yield-documents",
    chunk_count: 12,
    processed_chunk_count: 12,
    retry_count: 0,
    last_error: null,
    started_at: new Date(Date.now() - 1000 * 60 * 30).toISOString(),
    finished_at: new Date(Date.now() - 1000 * 60 * 27).toISOString(),
    created_at: new Date(Date.now() - 1000 * 60 * 30).toISOString(),
  },
];
