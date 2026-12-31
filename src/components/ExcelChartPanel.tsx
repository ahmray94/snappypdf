import React from "react";
import { BarChart3, LineChart, PieChart, Trash2 } from "lucide-react";
import { SheetChartKind, SheetChartSpec, SheetData } from "../types/document";
import { extractChartSeries } from "../utils/sheetCore";

const CHART_COLORS = [
  "#2563eb",
  "#e11d48",
  "#16a34a",
  "#f59e0b",
  "#7c3aed",
  "#0891b2",
  "#ea580c",
  "#db2777",
];

interface ExcelChartPanelProps {
  sheet: SheetData;
  evaluatedGrid: string[][];
  onChangeKind: (chartId: string, kind: SheetChartKind) => void;
  onRemoveChart: (chartId: string) => void;
}

function fmtShort(n: number): string {
  if (Math.abs(n) >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

const SingleSvgChart: React.FC<{
  spec: SheetChartSpec;
  series: Array<{ label: string; value: number }>;
}> = ({ spec, series }) => {
  if (series.length === 0) {
    return (
      <div style={{ height: 150, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "var(--text-muted)" }}>
        No numeric values found in {spec.valueRange}
      </div>
    );
  }

  const w = 360;
  const h = 160;
  const padL = 34;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  if (spec.kind === "pie") {
    const pos = series.map((s) => ({ ...s, value: Math.max(0, s.value) }));
    const total = pos.reduce((a, b) => a + b.value, 0) || 1;
    const cx = 82;
    const cy = 80;
    const r = 60;
    let angle = -Math.PI / 2;

    return (
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <svg viewBox="0 0 170 160" width="170" height="160" style={{ flexShrink: 0 }}>
          {pos.map((pt, i) => {
            const frac = pt.value / total;
            const sweep = frac * Math.PI * 2;
            const x1 = cx + r * Math.cos(angle);
            const y1 = cy + r * Math.sin(angle);
            angle += sweep;
            const x2 = cx + r * Math.cos(angle);
            const y2 = cy + r * Math.sin(angle);
            const large = sweep > Math.PI ? 1 : 0;
            const fill = CHART_COLORS[i % CHART_COLORS.length];
            if (frac >= 0.999) {
              return <circle key={i} cx={cx} cy={cy} r={r} fill={fill} />;
            }
            const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
            return (
              <path key={i} d={d} fill={fill} stroke="#fff" strokeWidth="1.5">
                <title>{`${pt.label}: ${pt.value} (${Math.round(frac * 100)}%)`}</title>
              </path>
            );
          })}
        </svg>
        <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11, minWidth: 0, overflow: "hidden" }}>
          {pos.slice(0, 8).map((pt, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              <span style={{ width: 9, height: 9, borderRadius: 2, background: CHART_COLORS[i % CHART_COLORS.length], flexShrink: 0 }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{pt.label}</span>
              <strong style={{ marginLeft: "auto", color: "var(--text-secondary)" }}>
                {Math.round((pt.value / total) * 100)}%
              </strong>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const maxVal = Math.max(0, ...series.map((s) => s.value)) || 1;
  const minVal = Math.min(0, ...series.map((s) => s.value));
  const span = Math.max(1e-6, maxVal - minVal);
  const yOf = (v: number) => padT + innerH - ((v - minVal) / span) * innerH;
  const zeroY = yOf(0);

  if (spec.kind === "line") {
    const stepX = series.length > 1 ? innerW / (series.length - 1) : 0;
    const pts = series.map((s, i) => ({
      x: padL + (series.length > 1 ? i * stepX : innerW / 2),
      y: yOf(s.value),
      ...s,
    }));
    const poly = pts.map((p) => `${p.x},${p.y}`).join(" ");
    return (
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="160">
        <line x1={padL} y1={zeroY} x2={w - padR} y2={zeroY} stroke="var(--border-strong)" strokeWidth="1" />
        <text x={padL - 4} y={padT + 4} fontSize="9" textAnchor="end" fill="var(--text-muted)">
          {fmtShort(maxVal)}
        </text>
        <text x={padL - 4} y={zeroY + 3} fontSize="9" textAnchor="end" fill="var(--text-muted)">
          0
        </text>
        <polyline fill="none" stroke="#2563eb" strokeWidth="2.5" strokeLinejoin="round" points={poly} />
        {pts.map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r="3.5" fill="#2563eb" stroke="#fff" strokeWidth="1.2">
              <title>{`${p.label}: ${p.value}`}</title>
            </circle>
            {(series.length <= 10 || i % Math.ceil(series.length / 8) === 0) && (
              <text x={p.x} y={h - 8} fontSize="9" textAnchor="middle" fill="var(--text-secondary)">
                {p.label.slice(0, 8)}
              </text>
            )}
          </g>
        ))}
      </svg>
    );
  }

  // Bar chart
  const slotW = innerW / series.length;
  const barW = Math.max(6, Math.min(34, slotW * 0.68));
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="160">
      <line x1={padL} y1={zeroY} x2={w - padR} y2={zeroY} stroke="var(--border-strong)" strokeWidth="1" />
      <text x={padL - 4} y={padT + 4} fontSize="9" textAnchor="end" fill="var(--text-muted)">
        {fmtShort(maxVal)}
      </text>
      <text x={padL - 4} y={zeroY + 3} fontSize="9" textAnchor="end" fill="var(--text-muted)">
        0
      </text>
      {series.map((pt, i) => {
        const cx = padL + i * slotW + slotW / 2;
        const y = yOf(Math.max(0, pt.value));
        const bh = Math.max(2, Math.abs(zeroY - yOf(pt.value)));
        const topY = pt.value >= 0 ? y : zeroY;
        return (
          <g key={i}>
            <rect
              x={cx - barW / 2}
              y={topY}
              width={barW}
              height={bh}
              rx="3"
              fill={CHART_COLORS[i % CHART_COLORS.length]}
            >
              <title>{`${pt.label}: ${pt.value}`}</title>
            </rect>
            {series.length <= 8 && (
              <text x={cx} y={Math.max(10, topY - 3)} fontSize="8.5" textAnchor="middle" fill="var(--text-secondary)">
                {fmtShort(pt.value)}
              </text>
            )}
            {(series.length <= 10 || i % Math.ceil(series.length / 8) === 0) && (
              <text x={cx} y={h - 8} fontSize="9" textAnchor="middle" fill="var(--text-secondary)">
                {pt.label.slice(0, 8)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

export const ExcelChartPanel: React.FC<ExcelChartPanelProps> = ({
  sheet,
  evaluatedGrid,
  onChangeKind,
  onRemoveChart,
}) => {
  const charts = sheet.charts || [];
  if (charts.length === 0) return null;

  return (
    <div className="excel-charts-strip">
      {charts.map((spec) => {
        const series = extractChartSeries(sheet, spec, evaluatedGrid);
        return (
          <div key={spec.id} className="excel-chart-card">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <strong style={{ fontSize: 12.5, color: "var(--text-primary)" }}>{spec.title}</strong>
                <span style={{ fontSize: 10.5, color: "var(--text-muted)", marginLeft: 6 }}>
                  {spec.valueRange}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                <button
                  className={`mini-icon-btn ${spec.kind === "bar" ? "active" : ""}`}
                  onClick={() => onChangeKind(spec.id, "bar")}
                  title="Bar Chart"
                >
                  <BarChart3 size={12} />
                </button>
                <button
                  className={`mini-icon-btn ${spec.kind === "line" ? "active" : ""}`}
                  onClick={() => onChangeKind(spec.id, "line")}
                  title="Line Chart"
                >
                  <LineChart size={12} />
                </button>
                <button
                  className={`mini-icon-btn ${spec.kind === "pie" ? "active" : ""}`}
                  onClick={() => onChangeKind(spec.id, "pie")}
                  title="Pie Chart"
                >
                  <PieChart size={12} />
                </button>
                <button
                  className="mini-icon-btn danger"
                  onClick={() => onRemoveChart(spec.id)}
                  title="Remove Chart"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
            <SingleSvgChart spec={spec} series={series} />
          </div>
        );
      })}
    </div>
  );
};
