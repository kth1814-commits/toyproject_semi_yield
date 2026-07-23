import { FormEvent, useMemo, useState } from "react";
import { ErrorState, LoadingState } from "../components/StateViews";
import { getMeasurements, invokeOrMock } from "../lib/data";
import { generateMockMeasurements } from "../lib/mockData";
import type { WaferMeasurement } from "../lib/types";

type ChatResponse = {
  answer: string;
  intent: string;
  client_session_id?: string;
  data_analysis_period?: { start: string | null; end: string | null };
  referenced_report_ids?: string[];
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  intent?: string;
  period?: { start: string | null; end: string | null };
  reports?: string[];
};

type LotScope = {
  lotIds: string[];
  scopeLabel: string;
};

function classifyIntent(question: string) {
  const lower = question.toLowerCase();
  const numericTerms = ["평균", "최대", "최소", "수율", "임계 치수", "cd", "vth", "average", "mean", "max", "min"];
  const causalTerms = ["원인", "이유", "왜", "상승", "급증", "저하", "하락", "이상", "조치", "방안", "대응", "사례", "보고서", "매뉴얼", "가이드", "개선", "cause", "manual", "guide", "python", "jupyter", "code"];

  const hasNumeric = numericTerms.some((term) => lower.includes(term.toLowerCase()));
  const hasCausal = causalTerms.some((term) => lower.includes(term.toLowerCase()));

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

function buildScopeFromRange(startValue: string | number, endValue: string | number): LotScope | null {
  const lotIds = buildLotIdsBetween(startValue, endValue);
  if (lotIds.length === 0) return null;

  return {
    lotIds,
    scopeLabel: lotIds.length > 1 ? `${lotIds[0]}~${lotIds[lotIds.length - 1]} 기준` : `${lotIds[0]} 기준`,
  };
}

function extractLotScope(question: string, provided?: string): LotScope {
  if (provided) {
    const lotId = provided.toUpperCase();
    return { lotIds: [lotId], scopeLabel: `${lotId} 기준` };
  }

  const explicitLotMatches = [...question.matchAll(/LOT[_\s-]?(\d{1,4})/gi)];
  if (explicitLotMatches.length >= 2) {
    const scope = buildScopeFromRange(explicitLotMatches[0][1], explicitLotMatches[1][1]);
    if (scope) return scope;
  }

  const hasLotContext = /LOT|로트|lot/i.test(question);
  if (hasLotContext) {
    const rangeMatch = question.match(
      /(?:LOT[_\s-]?|로트\s*|lot\s*)?(\d{1,4})\s*(?:부터|from|\s*[~\-–—]\s*|\s*to\s*|\s*through\s*)(?:LOT[_\s-]?|로트\s*|lot\s*)?(\d{1,4})\s*(?:까지)?/i,
    );
    if (rangeMatch) {
      const scope = buildScopeFromRange(rangeMatch[1], rangeMatch[2]);
      if (scope) return scope;
    }
  }

  const explicitMatches = [...question.matchAll(/(?:LOT[_\s-]?|로트\s*|lot\s*)(\d{1,4})/gi)]
    .map((match) => normalizeLotId(match[1]))
    .filter((value): value is string => Boolean(value));

  const uniqueLotIds = [...new Set(explicitMatches)];
  if (uniqueLotIds.length > 0) {
    return {
      lotIds: uniqueLotIds,
      scopeLabel:
        uniqueLotIds.length === 1
          ? `${uniqueLotIds[0]} 기준`
          : `${uniqueLotIds[0]} 외 ${uniqueLotIds.length - 1}개 로트 기준`,
    };
  }

  return { lotIds: [], scopeLabel: "조회된 전체 데이터 기준" };
}

function getClientSessionId() {
  const storageKey = "yield-rag-client-session-id";
  const existing = window.localStorage.getItem(storageKey);
  if (existing) return existing;

  const next = window.crypto?.randomUUID?.() ?? `session-${Date.now()}`;
  window.localStorage.setItem(storageKey, next);
  return next;
}

function average(values: number[]) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function formatPercent(value: number | null, digits = 2) {
  return value === null ? "N/A" : `${(value * 100).toFixed(digits)}%`;
}

function formatNumber(value: number | null, digits = 4) {
  return value === null ? "N/A" : value.toFixed(digits);
}

function valuesFor(rows: WaferMeasurement[], key: keyof WaferMeasurement) {
  return rows.map((row) => row[key]).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
}

function buildMeasurementAnswer(
  question: string,
  intent: string,
  scope: LotScope,
  measurements: WaferMeasurement[],
): ChatResponse {
  const rows = scope.lotIds.length > 0 ? measurements.filter((row) => scope.lotIds.includes(row.lot_id)) : measurements;
  const periods = rows.map((row) => row.measurement_date).sort();
  const period = { start: periods[0] ?? null, end: periods.length > 0 ? periods[periods.length - 1] : null };

  if (rows.length === 0) {
    return {
      intent,
      answer: `${scope.scopeLabel}의 계측 데이터를 찾지 못했습니다. 로트 번호를 다시 확인해 주세요.`,
      client_session_id: "local-session",
      data_analysis_period: period,
      referenced_report_ids: [],
    };
  }

  const yieldValues = valuesFor(rows, "yield_value");
  const cdValues = valuesFor(rows, "critical_dimension");
  const vthValues = valuesFor(rows, "vth");
  const byLot = new Map<string, WaferMeasurement[]>();

  for (const row of rows) {
    const bucket = byLot.get(row.lot_id) ?? [];
    bucket.push(row);
    byLot.set(row.lot_id, bucket);
  }

  const lines = [
    `${scope.scopeLabel}으로 ${rows.length}개의 계측 데이터를 조회했습니다.`,
    `구간 전체 평균 수율은 ${formatPercent(average(yieldValues), 2)}입니다.`,
    "로트별 최고/최저 수율은 다음과 같습니다.",
  ];

  for (const [lotId, lotRows] of [...byLot.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const lotYields = valuesFor(lotRows, "yield_value");
    lines.push(
      `- ${lotId}: 평균 ${formatPercent(average(lotYields), 2)}, 최고 ${formatPercent(lotYields.length ? Math.max(...lotYields) : null, 2)}, 최저 ${formatPercent(lotYields.length ? Math.min(...lotYields) : null, 2)}`,
    );
  }

  lines.push(`구간 평균 임계 치수는 ${formatNumber(average(cdValues), 4)}입니다.`);
  lines.push(`참고로 평균 Vth는 ${formatNumber(average(vthValues), 4)}입니다.`);
  lines.push(`분석 기간은 ${period.start ?? "N/A"} ~ ${period.end ?? "N/A"}입니다.`);
  lines.push(`질문: ${question}`);

  return {
    intent,
    answer: lines.join("\n"),
    client_session_id: "local-session",
    data_analysis_period: period,
    referenced_report_ids: [],
  };
}

function buildMockAnswer(question: string): ChatResponse {
  return buildMeasurementAnswer(question, classifyIntent(question), extractLotScope(question), generateMockMeasurements());
}

async function buildLocalRangeAnswer(question: string): Promise<ChatResponse | null> {
  const intent = classifyIntent(question);
  const scope = extractLotScope(question);

  if (intent !== "numeric" || scope.lotIds.length < 2) {
    return null;
  }

  const result = await getMeasurements();
  return buildMeasurementAnswer(question, intent, scope, result.data);
}

export default function Chat() {
  const [question, setQuestion] = useState("LOT_0010~LOT_0020의 평균 수율과 각 로트별 최고, 최저 수율 값을 알려줘");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) return;

    setMessages((current) => [...current, { role: "user", content: trimmed }]);
    setQuestion("");
    setLoading(true);
    setError(null);

    try {
      const clientSessionId = getClientSessionId();
      const response =
        (await buildLocalRangeAnswer(trimmed)) ??
        (await invokeOrMock<ChatResponse>(
          "rag-yield-chat",
          { question: trimmed, client_session_id: clientSessionId },
          buildMockAnswer(trimmed),
        ));

      if (response.client_session_id) {
        window.localStorage.setItem("yield-rag-client-session-id", response.client_session_id);
      }

      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: response.answer,
          intent: response.intent,
          period: response.data_analysis_period,
          reports: response.referenced_report_ids ?? [],
        },
      ]);
    } catch (nextError) {
      setError(nextError);
    } finally {
      setLoading(false);
    }
  };

  const emptyHint = useMemo(
    () => "예: LOT_0010~LOT_0020의 평균 수율과 각 로트별 최고, 최저 수율 값을 알려줘",
    [],
  );

  return (
    <section className="page chat-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">AI Yield RAG</p>
          <h1>AI 수율 RAG 분석</h1>
        </div>
      </header>

      <div className="chat-shell">
        <div className="chat-messages">
          {messages.length === 0 ? (
            <div className="state-box">
              <strong>수율/원인 질문을 입력해 보세요.</strong>
              <span>{emptyHint}</span>
            </div>
          ) : (
            messages.map((message, index) => (
              <article className={`chat-message ${message.role}`} key={`${message.role}-${index}`}>
                <strong>{message.role === "user" ? "질문" : "Gemini RAG"}</strong>
                <p>{message.content}</p>
                {message.role === "assistant" ? (
                  <div className="answer-meta">
                    <span>의도: {message.intent}</span>
                    <span>
                      분석 기간: {message.period?.start ?? "N/A"} ~ {message.period?.end ?? "N/A"}
                    </span>
                    <span>참고 보고서 ID: {message.reports?.length ? message.reports.join(", ") : "없음"}</span>
                  </div>
                ) : null}
              </article>
            ))
          )}
          {loading ? <LoadingState label="정형 데이터를 조회하고 응답을 생성하는 중입니다." /> : null}
          {error ? <ErrorState error={error} /> : null}
        </div>

        <form className="chat-form" onSubmit={submit}>
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            rows={3}
            placeholder="로트 범위, 평균 수율, 최고/최저 수율, 원인 분석 질문을 입력하세요."
          />
          <button className="primary-button" disabled={loading}>
            질문 전송
          </button>
        </form>
      </div>
    </section>
  );
}
