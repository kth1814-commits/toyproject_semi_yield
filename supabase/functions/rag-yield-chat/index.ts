import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

type MeasurementRow = {
  lot_id: string;
  wafer_id: string;
  measurement_date: string;
  critical_dimension: number | null;
  vth: number | null;
  defect_density: number | null;
  defect_count: number | null;
  resistance: number | null;
  leakage_current: number | null;
  yield_value: number | null;
};

type RiskRow = {
  lot_id: string;
  wafer_id: string;
  analysis_date: string;
  risk_score: number;
  risk_level: string;
  pass_fail_risk: string;
  contributing_variables: unknown;
};

type PineconeMatch = {
  id: string;
  score?: number;
  metadata?: Record<string, unknown>;
};

type RiskContribution = {
  variable?: string;
  label?: string;
  score?: number;
  weightedScore?: number;
  weight?: number;
  value?: number | null;
  baseline?: number | null;
  reason?: string;
};

type LotScope = {
  lotIds: string[];
  primaryLotId?: string;
  scopeLabel: string;
};

type LotStatistics = {
  lot_id: string;
  row_count: number;
  average_yield: number | null;
  max_yield: number | null;
  min_yield: number | null;
  average_critical_dimension: number | null;
  average_vth: number | null;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-session-id, x-client-info, apikey, content-type",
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
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });

const normalizePineconeHost = (host: string) => {
  const trimmed = host.replace(/\/$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

function classifyIntent(question: string): "numeric" | "causal" | "hybrid" {
  const lower = question.toLowerCase();
  const numericTerms = [
    "평균",
    "최대",
    "최소",
    "몇",
    "조회",
    "보여",
    "수율",
    "임계 치수",
    "critical dimension",
    "cd",
    "vth",
    "결함 밀도",
    "defect density",
    "저항",
    "누설",
    "mean",
    "average",
    "max",
    "min",
  ];
  const causalTerms = [
    "원인",
    "이유",
    "왜",
    "상승",
    "급증",
    "저하",
    "하락",
    "이상",
    "조치",
    "방안",
    "대응",
    "사례",
    "보고서",
    "매뉴얼",
    "가이드",
    "개선",
    "cause",
    "action",
    "recommend",
    "case",
    "manual",
    "guide",
    "코드",
    "노트북",
    "python",
    "jupyter",
    "streamlit",
  ];

  const hasNumeric = numericTerms.some((term) => lower.includes(term));
  const hasCausal = causalTerms.some((term) => lower.includes(term));

  if (hasNumeric && hasCausal) return "hybrid";
  if (hasCausal) return "causal";
  return "numeric";
}

function normalizeLotId(value: string | number) {
  const numeric = typeof value === "number" ? value : Number.parseInt(String(value), 10);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return `LOT_${String(Math.floor(numeric)).padStart(4, "0")}`;
}

function buildLotIdsBetween(startValue: string | number, endValue: string | number) {
  const start = Number.parseInt(String(startValue), 10);
  const end = Number.parseInt(String(endValue), 10);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return [];

  const min = Math.min(start, end);
  const max = Math.max(start, end);
  const lotIds: string[] = [];

  for (let value = min; value <= max; value += 1) {
    const lotId = normalizeLotId(value);
    if (lotId) lotIds.push(lotId);
  }

  return lotIds;
}

function extractLotRangeIds(question: string) {
  if (!/LOT|로트|lot/i.test(question)) return [];

  const rangePattern =
    /(?:LOT[_\s-]?|로트\s*|lot\s*)?(\d{1,4})\s*(?:부터|from|\s*[~\-–—]\s*|\s*to\s*|\s*through\s*)(?:LOT[_\s-]?|로트\s*|lot\s*)?(\d{1,4})\s*(?:까지)?/i;
  const match = question.match(rangePattern);
  if (!match) return [];

  return buildLotIdsBetween(match[1], match[2]);
}

function extractLotScope(question: string, provided?: string): LotScope {
  if (provided) {
    const lotId = provided.toUpperCase();
    return { lotIds: [lotId], primaryLotId: lotId, scopeLabel: `${lotId} 기준` };
  }

  const rangeLotIds = extractLotRangeIds(question);
  if (rangeLotIds.length > 0) {
    return {
      lotIds: rangeLotIds,
      primaryLotId: rangeLotIds[0],
      scopeLabel: rangeLotIds.length > 1 ? `${rangeLotIds[0]}~${rangeLotIds[rangeLotIds.length - 1]} 기준` : `${rangeLotIds[0]} 기준`,
    };
  }

  const explicitMatches = [...question.matchAll(/(?:LOT[_\s-]?|로트\s*|lot\s*)(\d{1,4})/gi)]
    .map((match) => normalizeLotId(match[1]))
    .filter((value): value is string => Boolean(value));

  const uniqueLotIds = [...new Set(explicitMatches)];
  if (uniqueLotIds.length > 0) {
    return {
      lotIds: uniqueLotIds,
      primaryLotId: uniqueLotIds[0],
      scopeLabel:
        uniqueLotIds.length === 1
          ? `${uniqueLotIds[0]} 기준`
          : `${uniqueLotIds[0]} 외 ${uniqueLotIds.length - 1}개 로트 기준`,
    };
  }

  return { lotIds: [], scopeLabel: "조회된 전체 데이터 기준" };
}

function extractWaferId(question: string, provided?: string) {
  if (provided) return provided;
  return question.match(/\bW\d{3}\b/i)?.[0].toUpperCase();
}

function summarizeNumericRows(rows: MeasurementRow[]) {
  const values = (key: keyof MeasurementRow) =>
    rows.map((row) => row[key]).filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  const average = (items: number[]) => items.length === 0 ? null : items.reduce((sum, value) => sum + value, 0) / items.length;
  const minDate = rows.length ? rows.map((row) => row.measurement_date).sort()[0] : null;
  const maxDate = rows.length ? rows.map((row) => row.measurement_date).sort().at(-1) ?? null : null;

  return {
    row_count: rows.length,
    analysis_period: { start: minDate, end: maxDate },
    average_yield: average(values("yield_value")),
    average_critical_dimension: average(values("critical_dimension")),
    average_vth: average(values("vth")),
    average_defect_density: average(values("defect_density")),
    average_resistance: average(values("resistance")),
    average_leakage_current: average(values("leakage_current")),
    max_defect_density: values("defect_density").length ? Math.max(...values("defect_density")) : null,
    min_yield: values("yield_value").length ? Math.min(...values("yield_value")) : null,
  };
}

async function fetchAllMeasurements(
  supabase: ReturnType<typeof createClient>,
  lotIds: string[] | undefined,
  waferId: string | undefined,
  processDate: string | undefined,
) {
  const pageSize = 1000;
  const results: MeasurementRow[] = [];

  while (true) {
    let query = supabase
      .from("process_measurements")
      .select("lot_id,wafer_id,measurement_date,critical_dimension,vth,defect_density,defect_count,resistance,leakage_current,yield_value")
      .order("measurement_date", { ascending: true })
      .range(results.length, results.length + pageSize - 1);

    if (lotIds && lotIds.length > 0) query = query.in("lot_id", lotIds);
    if (waferId) query = query.eq("wafer_id", waferId);
    if (processDate) query = query.eq("measurement_date", processDate);

    const { data, error } = await query;
    if (error) throw error;

    const batch = (data ?? []) as MeasurementRow[];
    if (batch.length === 0) break;

    results.push(...batch);
    if (batch.length < pageSize) break;
  }

  return results;
}

function groupLotStatistics(rows: MeasurementRow[]): LotStatistics[] {
  const groups = new Map<string, MeasurementRow[]>();

  for (const row of rows) {
    const bucket = groups.get(row.lot_id) ?? [];
    bucket.push(row);
    groups.set(row.lot_id, bucket);
  }

  const average = (items: number[]) => (items.length === 0 ? null : items.reduce((sum, value) => sum + value, 0) / items.length);

  return [...groups.entries()]
    .map(([lotId, lotRows]) => {
      const yieldValues = lotRows.map((row) => row.yield_value).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      const cdValues = lotRows.map((row) => row.critical_dimension).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      const vthValues = lotRows.map((row) => row.vth).filter((value): value is number => typeof value === "number" && Number.isFinite(value));

      return {
        lot_id: lotId,
        row_count: lotRows.length,
        average_yield: average(yieldValues),
        max_yield: yieldValues.length > 0 ? Math.max(...yieldValues) : null,
        min_yield: yieldValues.length > 0 ? Math.min(...yieldValues) : null,
        average_critical_dimension: average(cdValues),
        average_vth: average(vthValues),
      };
    })
    .sort((a, b) => a.lot_id.localeCompare(b.lot_id));
}

async function embedQuery(question: string) {
  const apiKey = requiredEnv("GEMINI_API_KEY");
  const model = Deno.env.get("GEMINI_EMBEDDING_MODEL") ?? "gemini-embedding-2";
  const outputDimensionality = Number(Deno.env.get("GEMINI_EMBEDDING_DIMENSION") ?? "768");
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: { parts: [{ text: question }] },
      output_dimensionality: Number.isFinite(outputDimensionality) && outputDimensionality > 0 ? Math.floor(outputDimensionality) : 768,
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini query embedding failed: ${response.status} ${await response.text()}`);
  }

  const payload = await response.json();
  const values = payload?.embedding?.values;
  if (!Array.isArray(values)) throw new Error("Gemini embedding response did not include embedding.values");
  return values.map(Number);
}

async function queryPinecone(question: string, namespace: string, filter: Record<string, unknown> | undefined) {
  const apiKey = requiredEnv("PINECONE_API_KEY");
  const host = normalizePineconeHost(requiredEnv("PINECONE_HOST"));
  const vector = await embedQuery(question);

  const response = await fetch(`${host}/query`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Api-Key": apiKey,
    },
    body: JSON.stringify({
      namespace,
      vector,
      topK: Number(Deno.env.get("PINECONE_TOP_K") ?? "5"),
      includeMetadata: true,
      filter,
    }),
  });

  if (!response.ok) {
    throw new Error(`Pinecone query failed: ${response.status} ${await response.text()}`);
  }

  const payload = await response.json();
  return (payload.matches ?? []) as PineconeMatch[];
}

function formatNumber(value: number | null, digits = 4) {
  return value === null ? "N/A" : value.toFixed(digits);
}

function formatPercent(value: number | null, digits = 2) {
  return value === null ? "N/A" : `${(value * 100).toFixed(digits)}%`;
}

function buildDeterministicNumericAnswer(
  question: string,
  intent: "numeric" | "causal" | "hybrid",
  lotScope: LotScope,
  waferId: string | undefined,
  summary: ReturnType<typeof summarizeNumericRows>,
  lotStatistics: LotStatistics[],
) {
  const scopeLabel = lotScope.lotIds.length > 0
    ? lotScope.scopeLabel
    : waferId
      ? `${waferId} 기준`
      : "조회된 전체 데이터 기준";

  if (lotScope.lotIds.length > 0 && summary.row_count === 0) {
    return [
      `${scopeLabel}의 계측 데이터를 찾지 못했습니다.`,
      "질문에 포함된 로트 범위가 현재 데이터베이스에 존재하는지 확인해 주세요.",
      `질문: ${question}`,
    ].join("\n");
  }

  const lines = [
    `${scopeLabel}으로 ${summary.row_count}개의 계측 데이터를 조회했습니다.`,
  ];

  if (lotScope.lotIds.length > 1) {
    lines.push(`구간 전체 평균 수율은 ${formatPercent(summary.average_yield, 2)}입니다.`);
    lines.push("로트별 최고/최저 수율은 다음과 같습니다.");
    for (const stat of lotStatistics) {
      lines.push(
        `- ${stat.lot_id}: 평균 ${formatPercent(stat.average_yield, 2)}, 최고 ${formatPercent(stat.max_yield, 2)}, 최저 ${formatPercent(stat.min_yield, 2)}`,
      );
    }
    lines.push(`구간 평균 임계 치수는 ${formatNumber(summary.average_critical_dimension, 4)}입니다.`);
  } else {
    lines.push(`평균 수율은 ${formatPercent(summary.average_yield, 2)}입니다.`);
    lines.push(`평균 임계 치수는 ${formatNumber(summary.average_critical_dimension, 4)}입니다.`);
  }

  if (summary.average_vth !== null) {
    lines.push(`참고로 평균 Vth는 ${formatNumber(summary.average_vth, 4)}입니다.`);
  }

  if (summary.analysis_period.start || summary.analysis_period.end) {
    lines.push(`분석 기간은 ${summary.analysis_period.start ?? "N/A"} ~ ${summary.analysis_period.end ?? "N/A"}입니다.`);
  }

  lines.push(`질문: ${question}`);

  if (intent === "hybrid") {
    lines.push("원인 분석이 함께 필요하면 유사 보고서 근거를 추가로 결합해 설명합니다.");
  }

  return lines.join("\n");
}

function isRiskContribution(value: unknown): value is RiskContribution {
  return typeof value === "object" && value !== null;
}

function getRiskContributions(rows: RiskRow[]): RiskContribution[] {
  return rows
    .flatMap((row) => Array.isArray(row.contributing_variables) ? row.contributing_variables : [])
    .filter(isRiskContribution)
    .sort((a, b) => Number(b.weightedScore ?? b.score ?? 0) - Number(a.weightedScore ?? a.score ?? 0));
}

function buildRuleBasedCauseAnswer(
  scopeLabel: string,
  summary: ReturnType<typeof summarizeNumericRows>,
  risks: RiskRow[],
  pineconeMatches: PineconeMatch[],
  pineconeSearchError: string | null,
  referencedReportIds: string[],
) {
  const contributions = getRiskContributions(risks);
  const defectContribution = contributions.find((item) => item.variable === "defect_density");
  const cdContribution = contributions.find((item) => item.variable === "critical_dimension");
  const vthContribution = contributions.find((item) => item.variable === "vth");
  const highestRisk = risks[0];
  const defectBaseline = typeof defectContribution?.baseline === "number" ? defectContribution.baseline : null;
  const defectWeightedScore = typeof defectContribution?.weightedScore === "number" ? defectContribution.weightedScore : null;
  const hasDefectTailSignal =
    (summary.max_defect_density !== null && defectBaseline !== null && summary.max_defect_density >= defectBaseline) ||
    (defectWeightedScore !== null && defectWeightedScore > 0);

  const causeLines = hasDefectTailSignal
    ? [
      `${scopeLabel} 결함 밀도 상승 원인은 정형 데이터상 결함 밀도가 전체 기준 상위 구간에 진입한 웨이퍼가 있고, 이 신호가 임계 치수(CD) 편차 및 Vth 변동과 함께 수율 위험 점수에 반영되었기 때문으로 해석됩니다.`,
      `평균 결함 밀도는 ${formatNumber(summary.average_defect_density, 6)}, 최대 결함 밀도는 ${formatNumber(summary.max_defect_density, 6)}입니다.`,
    ]
    : [
      `${scopeLabel} 결함 밀도는 평균 ${formatNumber(summary.average_defect_density, 6)}, 최대 ${formatNumber(summary.max_defect_density, 6)}로 확인됩니다. 다만 현재 규칙 기반 위험 결과에서는 결함 밀도가 단독 주원인으로 강하게 잡히기보다는 CD 편차와 Vth 변동을 함께 봐야 하는 보조 신호에 가깝습니다.`,
      "따라서 '결함 밀도 상승' 질문에 대해서는 결함 검사 맵과 공정 조건을 확인하되, 수율 저하 원인은 CD/Vth 편차와 결함 신호의 복합 작용으로 해석하는 것이 더 정확합니다.",
    ];

  if (defectContribution) {
    causeLines.push(
      `위험 산출 근거에서 결함 밀도 항목은 값 ${formatNumber(typeof defectContribution.value === "number" ? defectContribution.value : null, 6)}, 기준 ${formatNumber(typeof defectContribution.baseline === "number" ? defectContribution.baseline : null, 6)}, 가중 점수 ${formatNumber(typeof defectContribution.weightedScore === "number" ? defectContribution.weightedScore : null, 2)}로 기록되어 있습니다.`,
    );
  }

  if (cdContribution) {
    causeLines.push(
      `CD 편차도 함께 확인됩니다. 대표 위험 기여 항목의 CD 값은 ${formatNumber(typeof cdContribution.value === "number" ? cdContribution.value : null, 4)}, 기준은 ${formatNumber(typeof cdContribution.baseline === "number" ? cdContribution.baseline : null, 4)}입니다.`,
    );
  }

  if (vthContribution) {
    causeLines.push(
      `Vth 변동은 전기적 특성 이상 가능성을 보조 근거로 제공합니다. 대표 위험 기여 항목의 Vth 값은 ${formatNumber(typeof vthContribution.value === "number" ? vthContribution.value : null, 4)}, 기준은 ${formatNumber(typeof vthContribution.baseline === "number" ? vthContribution.baseline : null, 4)}입니다.`,
    );
  }

  if (highestRisk) {
    causeLines.push(
      `가장 높은 위험 행은 ${highestRisk.wafer_id}이며 위험 점수 ${formatNumber(highestRisk.risk_score, 2)}, 등급 ${highestRisk.risk_level}, Pass/Fail 리스크 ${highestRisk.pass_fail_risk}입니다.`,
    );
  }

  if (pineconeMatches.length > 0) {
    const reportTitles = pineconeMatches
      .slice(0, 3)
      .map((match) => `${String(match.metadata?.title ?? match.id)}${typeof match.score === "number" ? `(${match.score.toFixed(3)})` : ""}`);
    causeLines.push(`유사 보고서/매뉴얼 검색 근거는 ${reportTitles.join(", ")}입니다.`);
  } else if (pineconeSearchError) {
    causeLines.push(`유사 보고서 검색은 실패했습니다. 검색 오류: ${pineconeSearchError}`);
  } else {
    causeLines.push("유사 보고서 검색 결과는 없어서, 원인 해석은 Supabase 정형 데이터와 규칙 기반 위험 결과를 중심으로 작성했습니다.");
  }

  causeLines.push(
    "대응은 결함 검사 맵의 공간 패턴 확인, 식각/노광 조건 변경 이력 확인, CD 계측 재검증, Vth 분포 재확인 순서가 적합합니다. 이 시스템은 실시간 장비 제어가 아니라 엔지니어 판단을 지원하는 분석 근거를 제공합니다.",
  );

  causeLines.push(
    `분석 기간은 ${summary.analysis_period.start ?? "N/A"} ~ ${summary.analysis_period.end ?? "N/A"}이며, 참고 보고서 ID는 ${referencedReportIds.length ? referencedReportIds.join(", ") : "없음"}입니다.`,
  );

  return causeLines.join("\n");
}

function truncateText(text: unknown, maxLength = 700) {
  if (typeof text !== "string") return "";
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength).trimEnd()}...`;
}

function splitSubQuestions(question: string) {
  let normalized = question.replace(/\s+/g, " ").replace(/\?/g, " ? ");
  for (const delimiter of [" 그리고 ", " 및 ", " / ", " 와 ", " 과 "]) {
    normalized = normalized.replaceAll(delimiter, " | ");
  }

  return normalized
    .split(/\?/g)
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => part.split("|").map((item) => item.trim()).filter(Boolean))
    .filter((part) => part.length > 0)
    .slice(0, 6);
}

function summarizeRiskRows(rows: RiskRow[] | undefined) {
  return (rows ?? [])
    .slice(0, 5)
    .map((row) => ({
      lot_id: row.lot_id,
      wafer_id: row.wafer_id,
      analysis_date: row.analysis_date,
      risk_score: row.risk_score,
      risk_level: row.risk_level,
      pass_fail_risk: row.pass_fail_risk,
      contributing_variables: row.contributing_variables,
    }));
}

function summarizePineconeMatches(matches: PineconeMatch[]) {
  return matches.slice(0, 4).map((match) => ({
    id: match.id,
    score: match.score,
    document_id: match.metadata?.document_id,
    title: match.metadata?.title,
    lot_id: match.metadata?.lot_id,
    yield_grade: match.metadata?.yield_grade,
    related_process_variables: match.metadata?.related_process_variables,
    defect_pattern: match.metadata?.defect_pattern,
    chunk_index: match.metadata?.chunk_index,
    chunk_text: truncateText(match.metadata?.chunk_text, 500),
  }));
}
async function generateGeminiAnswer(prompt: string) {
  const apiKey = requiredEnv("GEMINI_API_KEY");
  const model = Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        topP: 0.8,
        maxOutputTokens: 2200,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini answer generation failed: ${response.status} ${await response.text()}`);
  }

  const payload = await response.json();
  return payload?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? "").join("").trim() ?? "";
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const body = await request.json();
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question) return jsonResponse({ error: "question is required" }, 400);

    const supabaseUrl = requiredAnyEnv(["SUPABASE_URL", "PROJECT_SUPABASE_URL"]);
    const serviceRoleKey = requiredAnyEnv(["SUPABASE_SERVICE_ROLE_KEY", "PROJECT_SUPABASE_SERVICE_ROLE_KEY"]);
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const clientSessionId =
      typeof body.client_session_id === "string"
        ? body.client_session_id
        : request.headers.get("x-client-session-id") ?? crypto.randomUUID();
    const lotScope = extractLotScope(question, body.lot_id);
    const lotId = lotScope.primaryLotId;
    const waferId = extractWaferId(question, body.wafer_id);
    const processDate = typeof body.process_date === "string" ? body.process_date : undefined;
    const intent = classifyIntent(question);
    const namespace = typeof body.namespace === "string"
      ? body.namespace
      : Deno.env.get("PINECONE_NAMESPACE") ?? "yield-documents";

    let conversationId = typeof body.conversation_id === "string" ? body.conversation_id : undefined;
    if (!conversationId) {
      const { data: conversation, error: conversationError } = await adminClient
        .from("conversations")
        .insert({
          user_id: null,
          client_session_id: clientSessionId,
          title: question.slice(0, 80),
          selected_lot_id: lotId ?? null,
          selected_wafer_id: waferId ?? null,
          selected_process_date: processDate ?? null,
        })
        .select("id")
        .single();
      if (conversationError) throw conversationError;
      conversationId = conversation.id;
    }

    await adminClient.from("messages").insert({
      conversation_id: conversationId,
      user_id: null,
      client_session_id: clientSessionId,
      role: "user",
      content: question,
      query_type: intent,
      referenced_lot_id: lotId ?? null,
      referenced_wafer_id: waferId ?? null,
      referenced_process_date: processDate ?? null,
    });

    const measurements = await fetchAllMeasurements(adminClient, lotScope.lotIds.length > 0 ? lotScope.lotIds : undefined, waferId, processDate);

    let riskQuery = adminClient
      .from("yield_risk_results")
      .select("lot_id,wafer_id,analysis_date,risk_score,risk_level,pass_fail_risk,contributing_variables")
      .order("risk_score", { ascending: false })
      .limit(20);

    if (lotScope.lotIds.length > 1) riskQuery = riskQuery.in("lot_id", lotScope.lotIds);
    else if (lotId) riskQuery = riskQuery.eq("lot_id", lotId);
    if (waferId) riskQuery = riskQuery.eq("wafer_id", waferId);
    if (processDate) riskQuery = riskQuery.eq("analysis_date", processDate);

    const { data: risks, error: riskError } = await riskQuery;
    if (riskError) throw riskError;

    const numericSummary = summarizeNumericRows((measurements ?? []) as MeasurementRow[]);
    const lotStatistics = groupLotStatistics((measurements ?? []) as MeasurementRow[]);

    let pineconeMatches: PineconeMatch[] = [];
    let pineconeSearchError: string | null = null;
    if (intent === "causal" || intent === "hybrid") {
      const filter = lotScope.lotIds.length > 1
        ? { lot_id: { "$in": lotScope.lotIds } }
        : lotId
          ? { lot_id: { "$eq": lotId } }
          : undefined;
      try {
        pineconeMatches = await queryPinecone(question, namespace, filter);
        if (pineconeMatches.length === 0 && filter) {
          pineconeMatches = await queryPinecone(question, namespace, undefined);
        }
      } catch (searchError) {
        pineconeSearchError = searchError instanceof Error ? searchError.message : String(searchError);
      }
    }

    const referencedReportIds = [
      ...new Set(
        pineconeMatches
          .map((match) => match.metadata?.document_id)
          .filter((id): id is string => typeof id === "string"),
      ),
    ];

    const deterministicNumericAnswer = buildDeterministicNumericAnswer(question, intent, lotScope, waferId, numericSummary, lotStatistics);
    const subQuestions = splitSubQuestions(question);

    let answer: string;
    if (intent === "numeric") {
      answer = deterministicNumericAnswer;
    } else if (intent === "hybrid") {
      const causeAnswer = buildRuleBasedCauseAnswer(
        lotScope.scopeLabel,
        numericSummary,
        (risks ?? []) as RiskRow[],
        pineconeMatches,
        pineconeSearchError,
        referencedReportIds,
      );

      answer = [
        "1. LOT/공정 수치 조회",
        deterministicNumericAnswer,
        "",
        "2. 결함 밀도 상승 원인",
        causeAnswer,
      ].join("\n");
    } else {
      const prompt = [
        "You are a semiconductor process yield analysis assistant for process engineers and YIE engineers.",
        "Answer in Korean.",
        "If the user asks multiple things, answer every sub-question separately and do not stop after the first one.",
        "Separate measured facts from inferred causes.",
        "Do not suggest direct equipment control.",
        "If numeric facts are present, keep them exact and do not rewrite the numbers.",
        "",
        `User question: ${question}`,
        `Sub-questions: ${subQuestions.length ? subQuestions.join(" / ") : question}`,
        `Intent: ${intent}`,
        `Selected Lot ID: ${lotScope.primaryLotId ?? "not specified"}`,
        `Selected Wafer ID: ${waferId ?? "not specified"}`,
        `Data analysis period: ${numericSummary.analysis_period.start ?? "N/A"} ~ ${numericSummary.analysis_period.end ?? "N/A"}`,
        "",
        "[Deterministic numeric facts]",
        deterministicNumericAnswer,
        "",
        "[Structured Supabase summary]",
        JSON.stringify(numericSummary, null, 2),
        "",
        "[Top risk rows]",
        JSON.stringify(summarizeRiskRows((risks ?? []) as RiskRow[]), null, 2),
        "",
        "[Pinecone retrieved reports/manuals]",
        JSON.stringify(summarizePineconeMatches(pineconeMatches), null, 2),
        "",
        `[Pinecone search status] ${pineconeSearchError ?? "ok"}`,
        "",
        "Use this format:",
        "1. 핵심 답변",
        "2. 정형 데이터 기반 근거",
        "3. 유사 보고서/매뉴얼 기반 원인 및 대응",
        "4. 데이터 분석 기간 및 참고 보고서 ID",
        "5. 한계와 추가 확인 항목",
        "6. 질문이 여러 개인 경우 각 항목을 빠짐없이 모두 답변",
      ].join("\n");

      answer = await generateGeminiAnswer(prompt);
    }
    const { data: assistantMessage, error: assistantMessageError } = await adminClient
      .from("messages")
      .insert({
        conversation_id: conversationId,
        user_id: null,
        client_session_id: clientSessionId,
        role: "assistant",
        content: answer,
        query_type: intent,
        referenced_lot_id: lotId ?? null,
        referenced_wafer_id: waferId ?? null,
        referenced_process_date: processDate ?? null,
        retrieved_context: {
          numericSummary,
          riskCount: risks?.length ?? 0,
          pineconeMatchCount: pineconeMatches.length,
          pineconeSearchError,
        },
        citations: referencedReportIds.map((documentId) => ({ document_id: documentId })),
        model_name: Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash",
      })
      .select("id")
      .single();

    if (assistantMessageError) throw assistantMessageError;

    return jsonResponse({
      conversation_id: conversationId,
      client_session_id: clientSessionId,
      assistant_message_id: assistantMessage.id,
      intent,
      answer,
      data_analysis_period: numericSummary.analysis_period,
      numeric_summary: numericSummary,
      referenced_report_ids: referencedReportIds,
      pinecone_matches: pineconeMatches.map((match) => ({
        id: match.id,
        score: match.score,
        document_id: match.metadata?.document_id,
        title: match.metadata?.title,
        chunk_index: match.metadata?.chunk_index,
      })),
    });
  } catch (error) {
    console.error(error);
    return jsonResponse({ error: error instanceof Error ? error.message : "Unknown rag-yield-chat error" }, 500);
  }
});


