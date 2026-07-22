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
  ];

  const hasNumeric = numericTerms.some((term) => lower.includes(term));
  const hasCausal = causalTerms.some((term) => lower.includes(term));

  if (hasNumeric && hasCausal) return "hybrid";
  if (hasCausal) return "causal";
  return "numeric";
}

function extractLotId(question: string, provided?: string) {
  if (provided) return provided;
  return question.match(/LOT_\d{4}/i)?.[0].toUpperCase();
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

async function embedQuery(question: string) {
  const apiKey = requiredEnv("GEMINI_API_KEY");
  const model = Deno.env.get("GEMINI_EMBEDDING_MODEL") ?? "text-embedding-004";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: `models/${model}`,
      content: { parts: [{ text: question }] },
      taskType: "RETRIEVAL_QUERY",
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

async function generateGeminiAnswer(prompt: string) {
  const apiKey = requiredEnv("GEMINI_API_KEY");
  const model = Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        topP: 0.8,
        maxOutputTokens: 1400,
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
    const lotId = extractLotId(question, body.lot_id);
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

    let measurementQuery = adminClient
      .from("process_measurements")
      .select("lot_id,wafer_id,measurement_date,critical_dimension,vth,defect_density,defect_count,resistance,leakage_current,yield_value")
      .order("measurement_date", { ascending: true })
      .limit(500);

    if (lotId) measurementQuery = measurementQuery.eq("lot_id", lotId);
    if (waferId) measurementQuery = measurementQuery.eq("wafer_id", waferId);
    if (processDate) measurementQuery = measurementQuery.eq("measurement_date", processDate);

    const { data: measurements, error: measurementError } = await measurementQuery;
    if (measurementError) throw measurementError;

    let riskQuery = adminClient
      .from("yield_risk_results")
      .select("lot_id,wafer_id,analysis_date,risk_score,risk_level,pass_fail_risk,contributing_variables")
      .order("risk_score", { ascending: false })
      .limit(20);

    if (lotId) riskQuery = riskQuery.eq("lot_id", lotId);
    if (waferId) riskQuery = riskQuery.eq("wafer_id", waferId);
    if (processDate) riskQuery = riskQuery.eq("analysis_date", processDate);

    const { data: risks, error: riskError } = await riskQuery;
    if (riskError) throw riskError;

    const numericSummary = summarizeNumericRows((measurements ?? []) as MeasurementRow[]);

    let pineconeMatches: PineconeMatch[] = [];
    let pineconeSearchError: string | null = null;
    if (intent === "causal" || intent === "hybrid") {
      const filter = lotId ? { lot_id: { "$eq": lotId } } : undefined;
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

    const prompt = [
      "You are a semiconductor process yield analysis assistant for process engineers and YIE engineers.",
      "Answer in Korean. Separate measured facts from inferred causes. Do not suggest direct equipment control.",
      "",
      `User question: ${question}`,
      `Intent: ${intent}`,
      `Selected Lot ID: ${lotId ?? "not specified"}`,
      `Selected Wafer ID: ${waferId ?? "not specified"}`,
      `Data analysis period: ${numericSummary.analysis_period.start ?? "N/A"} ~ ${numericSummary.analysis_period.end ?? "N/A"}`,
      "",
      "[Structured Supabase summary]",
      JSON.stringify(numericSummary, null, 2),
      "",
      "[Top risk rows]",
      JSON.stringify((risks ?? []) as RiskRow[], null, 2),
      "",
      "[Pinecone retrieved reports/manuals]",
      JSON.stringify(
        pineconeMatches.map((match) => ({
          id: match.id,
          score: match.score,
          document_id: match.metadata?.document_id,
          title: match.metadata?.title,
          lot_id: match.metadata?.lot_id,
          yield_grade: match.metadata?.yield_grade,
          related_process_variables: match.metadata?.related_process_variables,
          defect_pattern: match.metadata?.defect_pattern,
          chunk_index: match.metadata?.chunk_index,
          chunk_text: match.metadata?.chunk_text,
        })),
        null,
        2,
      ),
      "",
      `[Pinecone search status] ${pineconeSearchError ?? "ok"}`,
      "",
      "Use this format:",
      "1. 핵심 답변",
      "2. 정형 데이터 기반 근거",
      "3. 유사 보고서/매뉴얼 기반 원인 및 대응",
      "4. 데이터 분석 기간 및 참고 보고서 ID",
      "5. 한계와 추가 확인 항목",
    ].join("\n");

    const answer = await generateGeminiAnswer(prompt);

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
