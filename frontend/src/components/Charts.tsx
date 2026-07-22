type Point = {
  label: string;
  value: number;
};

type BoxDatum = {
  label: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
};

const chartPadding = { left: 52, right: 20, top: 20, bottom: 42 };

export function LineChart({ points, valueLabel }: { points: Point[]; valueLabel: string }) {
  if (points.length === 0) return null;

  const width = 880;
  const height = 280;
  const min = Math.min(...points.map((point) => point.value));
  const max = Math.max(...points.map((point) => point.value));
  const range = Math.max(max - min, 0.001);
  const innerWidth = width - chartPadding.left - chartPadding.right;
  const innerHeight = height - chartPadding.top - chartPadding.bottom;
  const xStep = innerWidth / Math.max(points.length - 1, 1);

  const toX = (index: number) => chartPadding.left + index * xStep;
  const toY = (value: number) => chartPadding.top + innerHeight - ((value - min) / range) * innerHeight;
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"} ${toX(index)} ${toY(point.value)}`).join(" ");
  const ticks = [min, min + range / 2, max];

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={valueLabel}>
      <line x1={chartPadding.left} y1={chartPadding.top} x2={chartPadding.left} y2={height - chartPadding.bottom} className="axis" />
      <line x1={chartPadding.left} y1={height - chartPadding.bottom} x2={width - chartPadding.right} y2={height - chartPadding.bottom} className="axis" />
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={chartPadding.left} x2={width - chartPadding.right} y1={toY(tick)} y2={toY(tick)} className="grid-line" />
          <text x={chartPadding.left - 10} y={toY(tick) + 4} textAnchor="end" className="chart-label">
            {tick.toFixed(2)}
          </text>
        </g>
      ))}
      <path d={path} className="line-path" />
      {points.map((point, index) => (
        <circle key={`${point.label}-${index}`} cx={toX(index)} cy={toY(point.value)} r="3.5" className="line-dot">
          <title>{`${point.label}: ${point.value.toFixed(3)}`}</title>
        </circle>
      ))}
      {points.filter((_, index) => index % Math.ceil(points.length / 8) === 0).map((point, index) => {
        const realIndex = points.findIndex((item) => item.label === point.label);
        return (
          <text key={`${point.label}-${index}`} x={toX(realIndex)} y={height - 16} textAnchor="middle" className="chart-label">
            {point.label.slice(5)}
          </text>
        );
      })}
    </svg>
  );
}

export function BoxPlot({ data }: { data: BoxDatum[] }) {
  if (data.length === 0) return null;

  const width = 880;
  const height = 300;
  const min = Math.min(...data.map((row) => row.min));
  const max = Math.max(...data.map((row) => row.max));
  const range = Math.max(max - min, 0.001);
  const innerWidth = width - chartPadding.left - chartPadding.right;
  const innerHeight = height - chartPadding.top - chartPadding.bottom;
  const slot = innerWidth / data.length;
  const toY = (value: number) => chartPadding.top + innerHeight - ((value - min) / range) * innerHeight;

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Lot별 수율 분포">
      <line x1={chartPadding.left} y1={chartPadding.top} x2={chartPadding.left} y2={height - chartPadding.bottom} className="axis" />
      <line x1={chartPadding.left} y1={height - chartPadding.bottom} x2={width - chartPadding.right} y2={height - chartPadding.bottom} className="axis" />
      {[min, min + range / 2, max].map((tick) => (
        <g key={tick}>
          <line x1={chartPadding.left} x2={width - chartPadding.right} y1={toY(tick)} y2={toY(tick)} className="grid-line" />
          <text x={chartPadding.left - 10} y={toY(tick) + 4} textAnchor="end" className="chart-label">
            {tick.toFixed(2)}
          </text>
        </g>
      ))}
      {data.map((row, index) => {
        const centerX = chartPadding.left + slot * index + slot / 2;
        const boxWidth = Math.min(34, slot * 0.48);
        return (
          <g key={row.label}>
            <line x1={centerX} x2={centerX} y1={toY(row.min)} y2={toY(row.max)} className="box-whisker" />
            <line x1={centerX - boxWidth / 3} x2={centerX + boxWidth / 3} y1={toY(row.min)} y2={toY(row.min)} className="box-whisker" />
            <line x1={centerX - boxWidth / 3} x2={centerX + boxWidth / 3} y1={toY(row.max)} y2={toY(row.max)} className="box-whisker" />
            <rect x={centerX - boxWidth / 2} y={toY(row.q3)} width={boxWidth} height={Math.max(3, toY(row.q1) - toY(row.q3))} className="box-rect" />
            <line x1={centerX - boxWidth / 2} x2={centerX + boxWidth / 2} y1={toY(row.median)} y2={toY(row.median)} className="box-median" />
            <text x={centerX} y={height - 16} textAnchor="middle" className="chart-label">
              {row.label.replace("LOT_", "")}
            </text>
            <title>{`${row.label}: min ${row.min.toFixed(3)}, median ${row.median.toFixed(3)}, max ${row.max.toFixed(3)}`}</title>
          </g>
        );
      })}
    </svg>
  );
}

export function MetricBars({ data }: { data: Array<{ label: string; value: number; tone?: "danger" | "warning" | "ok" }> }) {
  const max = Math.max(...data.map((item) => item.value), 1);

  return (
    <div className="metric-bars">
      {data.map((item) => (
        <div className="metric-row" key={item.label}>
          <span>{item.label}</span>
          <div className="metric-track">
            <div className={`metric-fill ${item.tone ?? ""}`} style={{ width: `${Math.max(2, (item.value / max) * 100)}%` }} />
          </div>
          <strong>{item.value.toFixed(2)}</strong>
        </div>
      ))}
    </div>
  );
}
