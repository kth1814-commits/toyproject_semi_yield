import { useEffect, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "../components/StateViews";
import {
  getDocuments,
  getMeasurements,
  getRiskResults,
  getVectorJobs,
  invokeOrMock,
  type DataSource,
} from "../lib/data";
import type { VectorSyncJob } from "../lib/types";

export default function SystemStatus() {
  const [jobs, setJobs] = useState<VectorSyncJob[]>([]);
  const [lotIdsByDocumentId, setLotIdsByDocumentId] = useState<Record<string, string>>({});
  const [source, setSource] = useState<DataSource>("mock");
  const [counts, setCounts] = useState({ measurements: 0, riskResults: 0 });
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = async () => {
    setLoading(true);
    setError(null);

    try {
      const [jobResult, documentResult, measurementResult, riskResult] = await Promise.all([
        getVectorJobs(),
        getDocuments(),
        getMeasurements(),
        getRiskResults(),
      ]);

      setJobs(jobResult.data);
      setSource(jobResult.source);
      setLotIdsByDocumentId(
        Object.fromEntries(
          documentResult.data
            .map((document) => [document.id, typeof document.metadata?.lot_id === "string" ? document.metadata.lot_id : null] as const)
            .filter((entry): entry is readonly [string, string] => Boolean(entry[1])),
        ),
      );
      setCounts({ measurements: measurementResult.data.length, riskResults: riskResult.data.length });
    } catch (nextError) {
      setError(nextError);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const runAction = async (name: string, label: string, body: Record<string, unknown> = {}) => {
    setAction(label);
    setError(null);
    try {
      await invokeOrMock(name, body, { ok: true });
      await load();
    } catch (nextError) {
      setError(nextError);
    } finally {
      setAction(null);
    }
  };

  if (loading) return <LoadingState label="시스템 상태를 불러오는 중입니다." />;
  if (error) return <ErrorState error={error} onRetry={load} />;

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">System Status</p>
          <h1>시스템 상태</h1>
        </div>
        <span className={`source-pill ${source}`}>{source === "mock" ? "Mock 데이터" : "Supabase 데이터"}</span>
      </header>

      <div className="kpi-grid">
        <StatusCard label="수집 데이터" value={counts.measurements.toLocaleString()} />
        <StatusCard label="분석 결과" value={counts.riskResults.toLocaleString()} />
        <StatusCard label="벡터 작업" value={jobs.length.toLocaleString()} />
      </div>

      <div className="toolbar">
        <button className="secondary-button" onClick={() => runAction("fetch-wafer-data", "데이터 수집")} disabled={Boolean(action)}>
          {action === "데이터 수집" ? "처리 중" : "데이터 수집 재실행"}
        </button>
        <button className="secondary-button" onClick={() => runAction("analyze-yield-risk", "위험 분석")} disabled={Boolean(action)}>
          {action === "위험 분석" ? "처리 중" : "위험 분석 재실행"}
        </button>
        <button
          className="secondary-button"
          onClick={() =>
            runAction("sync-yield-vectors", "벡터 동기화", {
              generate_lot_variants: true,
              lot_count: 10,
              lot_prefix: "LOT",
            })
          }
          disabled={Boolean(action)}
        >
          {action === "벡터 동기화" ? "처리 중" : "벡터 10개 로트 동기화"}
        </button>
      </div>

      <section className="panel wide">
        <div className="panel-heading">
          <h2>벡터 동기화 작업 이력</h2>
        </div>
        {jobs.length === 0 ? (
          <EmptyState title="작업 이력이 없습니다." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>상태</th>
                  <th>로트 ID</th>
                  <th>Namespace</th>
                  <th>Chunk</th>
                  <th>재시도</th>
                  <th>시작</th>
                  <th>오류</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td><span className={`job-status ${job.status}`}>{job.status}</span></td>
                    <td>{(job.document_id && lotIdsByDocumentId[job.document_id]) || job.document_id || "-"}</td>
                    <td>{job.pinecone_namespace ?? "-"}</td>
                    <td>{job.processed_chunk_count}/{job.chunk_count}</td>
                    <td>{job.retry_count}</td>
                    <td>{job.started_at ? new Date(job.started_at).toLocaleString() : "-"}</td>
                    <td>{job.last_error ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}

function StatusCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="kpi">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
