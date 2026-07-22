import { useEffect, useMemo, useState } from "react";
import { BoxPlot, LineChart } from "../components/Charts";
import { EmptyState, ErrorState, LoadingState } from "../components/StateViews";
import { getMeasurements, type DataSource } from "../lib/data";
import { average, groupBy, percentile, valuesOf } from "../lib/metrics";
import type { WaferMeasurement } from "../lib/types";

export default function YieldDashboard() {
  const [rows, setRows] = useState<WaferMeasurement[]>([]);
  const [source, setSource] = useState<DataSource>("mock");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await getMeasurements();
      setRows(result.data);
      setSource(result.source);
    } catch (nextError) {
      setError(nextError);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const summary = useMemo(() => {
    const yields = valuesOf(rows, "yield_value");
    return {
      averageYield: average(yields),
      maxYield: yields.length ? Math.max(...yields) : 0,
      minYield: yields.length ? Math.min(...yields) : 0,
      totalWafers: rows.length,
    };
  }, [rows]);

  const trend = useMemo(() => {
    const byDate = groupBy(rows, (row) => row.measurement_date);
    return Object.entries(byDate)
      .map(([date, dateRows]) => ({ label: date, value: average(valuesOf(dateRows, "yield_value")) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  const boxData = useMemo(() => {
    const byLot = groupBy(rows, (row) => row.lot_id);
    return Object.entries(byLot)
      .slice(0, 14)
      .map(([lotId, lotRows]) => {
        const yields = valuesOf(lotRows, "yield_value");
        return {
          label: lotId,
          min: Math.min(...yields),
          q1: percentile(yields, 0.25),
          median: percentile(yields, 0.5),
          q3: percentile(yields, 0.75),
          max: Math.max(...yields),
        };
      });
  }, [rows]);

  if (loading) return <LoadingState label="수율 데이터를 불러오는 중입니다." />;
  if (error) return <ErrorState error={error} onRetry={load} />;
  if (rows.length === 0) return <EmptyState title="수율 데이터가 없습니다." description="데이터 수집 Edge Function을 먼저 실행해 주세요." />;

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Yield Dashboard</p>
          <h1>수율 대시보드</h1>
        </div>
        <span className={`source-pill ${source}`}>{source === "mock" ? "Mock 데이터" : "Supabase 데이터"}</span>
      </header>

      <div className="kpi-grid">
        <Kpi label="평균 수율" value={`${(summary.averageYield * 100).toFixed(2)}%`} />
        <Kpi label="최고 수율" value={`${(summary.maxYield * 100).toFixed(2)}%`} />
        <Kpi label="최저 수율" value={`${(summary.minYield * 100).toFixed(2)}%`} />
        <Kpi label="웨이퍼 수" value={summary.totalWafers.toLocaleString()} />
      </div>

      <div className="content-grid">
        <section className="panel wide">
          <div className="panel-heading">
            <h2>공정 날짜별 평균 수율 트렌드</h2>
            <span>{trend.length}일</span>
          </div>
          <LineChart points={trend} valueLabel="공정 날짜별 평균 수율" />
        </section>

        <section className="panel wide">
          <div className="panel-heading">
            <h2>Lot별 수율 분포</h2>
            <span>상위 14개 Lot</span>
          </div>
          <BoxPlot data={boxData} />
        </section>
      </div>
    </section>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="kpi">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
