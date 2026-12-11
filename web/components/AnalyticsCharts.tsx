"use client";

import { useState } from "react";

export type ChartDatum = {
  label: string;
  value: number;
  secondary?: number;
  hint?: string;
};

/** Responsive SVG vertical bar chart with hover tooltip and zero external dependencies. */
export function BarChart({
  title,
  subtitle,
  data,
  valueSuffix = "",
  color = "#b45309",
  emptyText = "No data",
}: {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  valueSuffix?: string;
  color?: string;
  emptyText?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const width = 640;
  const height = 220;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className="card flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="font-semibold text-stone-900">{title}</h3>
          {subtitle && <p className="text-xs text-stone-500">{subtitle}</p>}
        </div>
        {hovered !== null && data[hovered] && (
          <span className="rounded bg-stone-100 px-2 py-0.5 font-mono text-xs font-semibold text-stone-800">
            {data[hovered].label}: {data[hovered].value.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            {valueSuffix}
            {data[hovered].hint ? ` · ${data[hovered].hint}` : ""}
          </span>
        )}
      </div>

      {data.length === 0 ? (
        <p className="py-8 text-center text-sm text-stone-500">{emptyText}</p>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full overflow-visible" role="img" aria-label={title}>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = padT + plotH * (1 - t);
            const v = maxVal * t;
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#e7e5e4" strokeDasharray="3 3" />
                <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="10" fill="#78716c">
                  {v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(maxVal < 10 ? 1 : 0)}
                </text>
              </g>
            );
          })}
          {data.map((d, i) => {
            const slotW = plotW / data.length;
            const barW = Math.max(6, Math.min(36, slotW * 0.68));
            const x = padL + i * slotW + (slotW - barW) / 2;
            const barH = Math.max(2, (d.value / maxVal) * plotH);
            const y = padT + plotH - barH;
            const showLabel = data.length <= 12 || i % Math.ceil(data.length / 10) === 0;
            const shortLabel = d.label.length > 10 ? `${d.label.slice(0, 9)}…` : d.label;
            return (
              <g
                key={`${d.label}-${i}`}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                className="cursor-pointer"
              >
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx={4}
                  fill={hovered === i ? "#78350f" : color}
                  opacity={hovered === null || hovered === i ? 1 : 0.72}
                />
                {showLabel && (
                  <text
                    x={x + barW / 2}
                    y={height - 14}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#57534e"
                  >
                    {shortLabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** Horizontal progress/comparison bars for 4-hour predicted demand vs current stock. */
export function StockDepletionChart({
  title,
  items,
}: {
  title: string;
  items: {
    code: string;
    label: string;
    unit: string;
    predictedDemand: number;
    currentStock: number;
    hoursUntilDepletion: number;
    recommendLowStock: boolean;
  }[];
}) {
  return (
    <div className="card flex flex-col gap-3">
      <h3 className="font-semibold text-stone-900">{title}</h3>
      <div className="flex flex-col gap-3">
        {items.map((item) => {
          const maxScale = Math.max(item.currentStock, item.predictedDemand, 1);
          const demandPct = Math.min(100, (item.predictedDemand / maxScale) * 100);
          const stockPct = Math.min(100, (item.currentStock / maxScale) * 100);
          return (
            <div key={item.code} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium text-stone-800">{item.label}</span>
                <span className="font-mono text-xs text-stone-600">
                  4h: <b>{item.predictedDemand}</b> {item.unit} / Stock: <b>{item.currentStock}</b> {item.unit} ·{" "}
                  <span className={item.recommendLowStock ? "font-bold text-rose-700" : "text-emerald-700"}>
                    ~{item.hoursUntilDepletion.toFixed(1)}h left
                  </span>
                </span>
              </div>
              <div className="relative h-3 w-full overflow-hidden rounded-full bg-stone-100">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-emerald-200"
                  style={{ width: `${stockPct}%` }}
                  title={`Current stock: ${item.currentStock} ${item.unit}`}
                />
                <div
                  className={`absolute inset-y-0 left-0 rounded-full ${
                    item.recommendLowStock ? "bg-rose-600" : "bg-amber-600"
                  }`}
                  style={{ width: `${demandPct}%`, opacity: 0.85 }}
                  title={`Predicted 4h demand: ${item.predictedDemand} ${item.unit}`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

