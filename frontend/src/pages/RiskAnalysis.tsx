import { useEffect, useMemo, useState } from "react";
import { MetricBars } from "../components/Charts";
import { EmptyState, ErrorState, LoadingState } from "../components/StateViews";
import { getMeasurements, getRiskResults, invokeOrMock, type DataSource } from "../lib/data";
import { average, valuesOf } from "../lib/metrics";
import type { WaferMeasurement, YieldRiskResult } from "../lib/types";

export default function RiskAnalysis() {
  const [measurements, setMeasurements] = useState<WaferMeasurement[]>([]);
  const [risks, setRisks] = useState<YieldRiskResult[]>([]);
  const [source, setSource] = useState<DataSource>("mock");
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [measurementResult, riskResult] = await Promise.all([getMeasurements(), getRiskResults()]);
      setMeasurements(measurementResult.data);
      setRisks(riskResult.data);
      setSource(riskResult.source);
    } catch (nextError) {
      setError(nextError);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const topRisk = risks[0];
  const varianceIndicators = useMemo(() => {
    const averageDeviation = (key: keyof WaferMeasurement) => {
      const values = valuesOf(measurements, key);
      const mean = average(values);
      return average(values.map((value) => Math.abs(value - mean)));
    };

    return [
      { label: "임계 치수 변동", value: averageDeviation("critical_dimension"), tone: "danger" as const },
      { label: "Vth 변동", value: averageDeviation("vth"), tone: "warning" as const },
      { label: "결함 밀도 변동", value: averageDeviation("defect_density"), tone: "danger" as const },
      { label: "저항 변동", value: averageDeviation("resistance"), tone: "ok" as const },
    ];
  }, [measurements]);

  const riskCounts = useMemo(() => {
    return risks.reduce<Record<string, number>>((counts, row) => {
      counts[row.risk_level] = (counts[row.risk_level] ?? 0) + 1;
      return counts;
    }, {});
  }, [risks]);

  const runAnalysis = async () => {
    setActionLoading(true);
    setError(null);
    try {
      await invokeOrMock("analyze-yield-risk", {}, { analyzed: measurements.length, saved: measurements.length });
      await load();
    } catch (nextError) {
      setError(nextError);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) return <LoadingState label="위험 분석 결과를 불러오는 중입니다." />;
  if (error) return <ErrorState error={error} onRetry={load} />;
  if (risks.length === 0) return <EmptyState title="위험 분석 결과가 없습니다." description="분석 Edge Function을 실행해 주세요." />;

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Risk Analysis</p>
          <h1>수율 위험 분석</h1>
        </div>
        <button className="primary-button" onClick={runAnalysis} disabled={actionLoading}>
          {actionLoading ? "분석 중" : "위험 점수 재계산"}
        </button>
      </header>

      <div className="risk-hero">
        <div>
          <span className={`source-pill ${source}`}>{source === "mock" ? "Mock 데이터" : "Supabase 데이터"}</span>
          <h2>{topRisk.lot_id} / {topRisk.wafer_id}</h2>
          <p>가장 높은 위험 점수를 가진 웨이퍼입니다.</p>
        </div>
        <div className={`score-ring ${topRisk.risk_level}`}>
          <strong>{topRisk.risk_score.toFixed(1)}</strong>
          <span>{topRisk.risk_level.toUpperCase()}</span>
        </div>
      </div>

      <div className="content-grid">
        <section className="panel">
          <div className="panel-heading">
            <h2>위험 등급 분포</h2>
          </div>
          <div className="status-list">
            <StatusCount label="High" value={riskCounts.high ?? 0} tone="high" />
            <StatusCount label="Medium" value={riskCounts.medium ?? 0} tone="medium" />
            <StatusCount label="Low" value={riskCounts.low ?? 0} tone="low" />
          </div>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <h2>주요 지표 변동</h2>
          </div>
          <MetricBars data={varianceIndicators} />
        </section>

        <section className="panel wide">
          <div className="panel-heading">
            <h2>상위 위험 웨이퍼</h2>
            <span>Top 12</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Lot</th>
                  <th>Wafer</th>
                  <th>점수</th>
                  <th>등급</th>
                  <th>상위 기여 변수</th>
                </tr>
              </thead>
              <tbody>
                {risks.slice(0, 12).map((row) => (
                  <tr key={`${row.lot_id}-${row.wafer_id}-${row.analysis_date}`}>
                    <td>{row.lot_id}</td>
                    <td>{row.wafer_id}</td>
                    <td>{row.risk_score.toFixed(1)}</td>
                    <td><span className={`level ${row.risk_level}`}>{row.risk_level}</span></td>
                    <td>{row.contributing_variables?.slice(0, 3).map((item) => item.label).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </section>
  );
}

function StatusCount({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className={`status-count ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
