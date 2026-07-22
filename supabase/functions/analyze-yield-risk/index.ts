import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

type MeasurementRow = {
  id: string;
  wafer_record_id: string | null;
  lot_id: string;
  wafer_id: string;
  measurement_date: string;
  critical_dimension: number | null;
  oxide_thickness: number | null;
  vth: number | null;
  leakage_current: number | null;
  resistance: number | null;
  defect_count: number | null;
  defect_density: number | null;
  yield_value: number | null;
  data_quality_status: string | null;
};

type NumericMetric =
  | "critical_dimension"
  | "oxide_thickness"
  | "vth"
  | "leakage_current"
  | "resistance"
  | "defect_count"
  | "defect_density"
  | "yield_value";

type MetricStats = {
  mean: number;
  stdDev: number;
  p75: number;
  p90: number;
  p95: number;
};

type Contribution = {
  variable: string;
  label: string;
  score: number;
  weightedScore: number;
  weight: number;
  value: number | null;
  baseline?: number;
  reason: string;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const RULE_VERSION = "rules-v1-cd0653";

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

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const percentile = (values: number[], p: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
};

const buildStats = (rows: MeasurementRow[], metric: NumericMetric): MetricStats => {
  const values = rows
    .map((row) => row[metric])
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  if (values.length === 0) {
    return { mean: 0, stdDev: 1, p75: 0, p90: 0, p95: 0 };
  }

  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const stdDev = Math.sqrt(variance) || 1;

  return {
    mean,
    stdDev,
    p75: percentile(values, 0.75),
    p90: percentile(values, 0.9),
    p95: percentile(values, 0.95),
  };
};

const deviationRisk = (value: number | null, stats: MetricStats, scale = 2.5) => {
  if (value === null) return 45;
  const zScore = Math.abs(value - stats.mean) / stats.stdDev;
  return clamp((zScore / scale) * 100, 0, 100);
};

const highTailRisk = (value: number | null, stats: MetricStats) => {
  if (value === null) return 45;
  if (value <= stats.p75) return clamp(((value - stats.mean) / stats.stdDev) * 18, 0, 35);
  if (value <= stats.p90) return 45 + ((value - stats.p75) / Math.max(stats.p90 - stats.p75, 0.000001)) * 25;
  if (value <= stats.p95) return 70 + ((value - stats.p90) / Math.max(stats.p95 - stats.p90, 0.000001)) * 20;
  return 95;
};

const lowYieldRisk = (yieldValue: number | null) => {
  if (yieldValue === null) return 40;
  if (yieldValue >= 0.9) return 0;
  if (yieldValue >= 0.8) return 35;
  if (yieldValue >= 0.65) return 65;
  return 95;
};

function contribution(
  variable: string,
  label: string,
  score: number,
  weight: number,
  value: number | null,
  baseline: number | undefined,
  reason: string,
): Contribution {
  return {
    variable,
    label,
    score: Math.round(score * 100) / 100,
    weightedScore: Math.round(score * weight * 100) / 100,
    weight,
    value,
    baseline,
    reason,
  };
}

function calculateRisk(row: MeasurementRow, stats: Record<NumericMetric, MetricStats>) {
  const contributions: Contribution[] = [
    contribution(
      "critical_dimension",
      "Critical dimension deviation",
      deviationRisk(row.critical_dimension, stats.critical_dimension, 2.2),
      0.30,
      row.critical_dimension,
      stats.critical_dimension.mean,
      "CD receives the highest weight because the first project measured an absolute yield correlation of 0.653.",
    ),
    contribution(
      "vth",
      "Threshold voltage variation",
      deviationRisk(row.vth, stats.vth, 2.4),
      0.22,
      row.vth,
      stats.vth.mean,
      "Vth drift is treated as a major electrical characteristic signal related to yield loss.",
    ),
    contribution(
      "defect_density",
      "Defect density spike",
      highTailRisk(row.defect_density, stats.defect_density),
      0.22,
      row.defect_density,
      stats.defect_density.p90,
      "Risk increases when defect density enters the upper tail of the current analysis population.",
    ),
    contribution(
      "resistance",
      "Resistance deviation",
      deviationRisk(row.resistance, stats.resistance, 2.8),
      0.10,
      row.resistance,
      stats.resistance.mean,
      "Resistance deviation from the population mean is used as a supporting electrical risk signal.",
    ),
    contribution(
      "oxide_thickness",
      "Oxide thickness deviation",
      deviationRisk(row.oxide_thickness, stats.oxide_thickness, 2.8),
      0.08,
      row.oxide_thickness,
      stats.oxide_thickness.mean,
      "Oxide thickness is included as a supporting process uniformity signal.",
    ),
    contribution(
      "leakage_current",
      "Leakage current increase",
      highTailRisk(row.leakage_current, stats.leakage_current),
      0.04,
      row.leakage_current,
      stats.leakage_current.p90,
      "Leakage current is evaluated as an upper-tail electrical defect signal.",
    ),
    contribution(
      "yield_value",
      "Current yield loss",
      lowYieldRisk(row.yield_value),
      0.04,
      row.yield_value,
      0.9,
      "Yield below 0.9 is reflected as a supporting pass/fail risk signal.",
    ),
  ];

  const riskScore = clamp(
    contributions.reduce((sum, item) => sum + item.weightedScore, 0),
    0,
    100,
  );

  const riskLevel = riskScore >= 70 ? "high" : riskScore >= 40 ? "medium" : "low";
  const passFailRisk =
    row.yield_value === null ? "unknown" : row.yield_value >= 0.9 && riskScore < 40 ? "pass" : "fail_risk";

  const topContributors = [...contributions]
    .sort((a, b) => b.weightedScore - a.weightedScore)
    .slice(0, 5);

  const missingCoreMetrics = [
    ["critical_dimension", row.critical_dimension],
    ["vth", row.vth],
    ["defect_density", row.defect_density],
    ["resistance", row.resistance],
  ].filter(([, value]) => value === null).map(([key]) => key);

  const dataQualityStatus =
    missingCoreMetrics.length === 0 ? row.data_quality_status ?? "complete" : missingCoreMetrics.length <= 2 ? "partial" : "insufficient";

  return {
    lot_id: row.lot_id,
    wafer_id: row.wafer_id,
    analysis_date: row.measurement_date,
    process_measurement_id: row.id,
    wafer_record_id: row.wafer_record_id,
    risk_score: Math.round(riskScore * 100) / 100,
    risk_level: riskLevel,
    pass_fail_risk: passFailRisk,
    contributing_variables: topContributors,
    evidence_metrics: {
      ruleVersion: RULE_VERSION,
      metricScores: contributions,
      baselines: {
        critical_dimension_mean: stats.critical_dimension.mean,
        vth_mean: stats.vth.mean,
        defect_density_p90: stats.defect_density.p90,
        resistance_mean: stats.resistance.mean,
      },
      missingCoreMetrics,
    },
    rule_version: RULE_VERSION,
    model_version: null,
    analysis_method: "rule_based_normalized_metrics",
    data_quality_status: dataQualityStatus,
    calculated_at: new Date().toISOString(),
  };
}

async function parseRequestFilters(request: Request) {
  const body = await request.json().catch(() => ({}));
  return {
    lotId: typeof body.lot_id === "string" ? body.lot_id : undefined,
    waferId: typeof body.wafer_id === "string" ? body.wafer_id : undefined,
    processDate: typeof body.process_date === "string" ? body.process_date : undefined,
    limit: Number.isFinite(Number(body.limit)) ? Math.min(Number(body.limit), 5000) : 5000,
  };
}

async function fetchAllMeasurements(
  supabase: ReturnType<typeof createClient>,
  filters: Awaited<ReturnType<typeof parseRequestFilters>>,
) {
  const pageSize = 1000;
  const results: MeasurementRow[] = [];

  while (results.length < filters.limit) {
    const remaining = filters.limit - results.length;
    const batchSize = Math.min(pageSize, remaining);
    const rangeEnd = results.length + batchSize - 1;

    let query = supabase
      .from("process_measurements")
      .select(
        [
          "id",
          "wafer_record_id",
          "lot_id",
          "wafer_id",
          "measurement_date",
          "critical_dimension",
          "oxide_thickness",
          "vth",
          "leakage_current",
          "resistance",
          "defect_count",
          "defect_density",
          "yield_value",
          "data_quality_status",
        ].join(","),
      )
      .order("measurement_date", { ascending: true })
      .range(results.length, rangeEnd);

    if (filters.lotId) query = query.eq("lot_id", filters.lotId);
    if (filters.waferId) query = query.eq("wafer_id", filters.waferId);
    if (filters.processDate) query = query.eq("measurement_date", filters.processDate);

    const { data, error } = await query;
    if (error) throw error;

    const batch = (data ?? []) as MeasurementRow[];
    if (batch.length === 0) break;

    results.push(...batch);
    if (batch.length < batchSize) break;
  }

  return results;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = requiredAnyEnv(["SUPABASE_URL", "PROJECT_SUPABASE_URL"]);
    const serviceRoleKey = requiredAnyEnv(["SUPABASE_SERVICE_ROLE_KEY", "PROJECT_SUPABASE_SERVICE_ROLE_KEY"]);
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const filters = await parseRequestFilters(request);
    const rows = await fetchAllMeasurements(supabase, filters);
    if (rows.length === 0) {
      return jsonResponse({ analyzed: 0, message: "No process measurements matched the request filters." });
    }

    const stats: Record<NumericMetric, MetricStats> = {
      critical_dimension: buildStats(rows, "critical_dimension"),
      oxide_thickness: buildStats(rows, "oxide_thickness"),
      vth: buildStats(rows, "vth"),
      leakage_current: buildStats(rows, "leakage_current"),
      resistance: buildStats(rows, "resistance"),
      defect_count: buildStats(rows, "defect_count"),
      defect_density: buildStats(rows, "defect_density"),
      yield_value: buildStats(rows, "yield_value"),
    };

    const results = rows.map((row) => calculateRisk(row, stats));
    const { data: savedResults, error: saveError } = await supabase
      .from("yield_risk_results")
      .upsert(results, { onConflict: "process_measurement_id,rule_version" })
      .select("id,risk_score,risk_level,pass_fail_risk,contributing_variables");

    if (saveError) throw saveError;

    const riskCounts = (savedResults ?? []).reduce<Record<string, number>>((acc, row) => {
      acc[row.risk_level] = (acc[row.risk_level] ?? 0) + 1;
      return acc;
    }, {});

    const topRisks = [...(savedResults ?? [])]
      .sort((a, b) => Number(b.risk_score) - Number(a.risk_score))
      .slice(0, 10);

    return jsonResponse({
      analyzed: rows.length,
      saved: savedResults?.length ?? 0,
      ruleVersion: RULE_VERSION,
      riskCounts,
      topRisks,
    });
  } catch (error) {
    console.error(error);
    return jsonResponse({ error: error instanceof Error ? error.message : "Unknown analyze-yield-risk error" }, 500);
  }
});
