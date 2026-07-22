import { FormEvent, useState } from "react";
import { ErrorState, LoadingState } from "../components/StateViews";
import { invokeOrMock } from "../lib/data";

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

function classifyFallbackIntent(question: string) {
  const lower = question.toLowerCase();
  const numeric = lower.includes("평균") || lower.includes("수율") || lower.includes("임계") || lower.includes("cd") || lower.includes("vth");
  const causal = lower.includes("원인") || lower.includes("조치") || lower.includes("대응") || lower.includes("결함") || lower.includes("사례");

  if (numeric && causal) return "hybrid";
  if (causal) return "causal";
  return "numeric";
}

function buildMockAnswer(question: string): ChatResponse {
  const intent = classifyFallbackIntent(question);
  const fallbackBody = intent === "numeric"
    ? "정형 조회 질문으로 분류했습니다. Supabase Edge Function 응답이 복구되면 Lot/웨이퍼별 평균 수율, 임계 치수, Vth, 결함 밀도 값을 직접 조회해 답변합니다."
    : "원인/대응 질문으로 분류했습니다. Supabase와 Pinecone 동기화가 완료되면 유사 수율 저하 보고서와 공정 매뉴얼 근거를 결합해 답변합니다.";

  return {
    intent,
    answer: [
      "현재 Edge Function 응답을 받지 못해 임시 분석으로 답변합니다.",
      "",
      `질문: ${question}`,
      "",
      fallbackBody,
    ].join("\n"),
    client_session_id: "mock-session",
    data_analysis_period: { start: "N/A", end: "N/A" },
    referenced_report_ids: [],
  };
}

function getClientSessionId() {
  const storageKey = "yield-rag-client-session-id";
  const existing = window.localStorage.getItem(storageKey);
  if (existing) return existing;

  const next = window.crypto?.randomUUID?.() ?? `session-${Date.now()}`;
  window.localStorage.setItem(storageKey, next);
  return next;
}

export default function Chat() {
  const [question, setQuestion] = useState("결함 밀도 상승에 따른 수율 저하 원인 및 조치 방안은?");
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
      const response = await invokeOrMock<ChatResponse>(
        "rag-yield-chat",
        { question: trimmed, client_session_id: clientSessionId },
        buildMockAnswer(trimmed),
      );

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
              <strong>수율 저하 원인과 대응 지침을 질문해 보세요.</strong>
              <span>예: LOT_0001의 평균 수율과 임계 치수는? / 결함 밀도 상승 원인은?</span>
            </div>
          ) : (
            messages.map((message, index) => (
              <article className={`chat-message ${message.role}`} key={`${message.role}-${index}`}>
                <strong>{message.role === "user" ? "엔지니어" : "Gemini RAG"}</strong>
                <p>{message.content}</p>
                {message.role === "assistant" ? (
                  <div className="answer-meta">
                    <span>의도: {message.intent}</span>
                    <span>분석 기간: {message.period?.start ?? "N/A"} ~ {message.period?.end ?? "N/A"}</span>
                    <span>참고 보고서 ID: {message.reports?.length ? message.reports.join(", ") : "없음"}</span>
                  </div>
                ) : null}
              </article>
            ))
          )}
          {loading ? <LoadingState label="정형 데이터와 유사 보고서를 결합해 답변을 생성하는 중입니다." /> : null}
          {error ? <ErrorState error={error} /> : null}
        </div>

        <form className="chat-form" onSubmit={submit}>
          <textarea value={question} onChange={(event) => setQuestion(event.target.value)} rows={3} />
          <button className="primary-button" disabled={loading}>
            질의 전송
          </button>
        </form>
      </div>
    </section>
  );
}
