"use client";

import type { Report } from "@/lib/admin";
import { useTr } from "@/lib/i18n";

/** Section 5 totals. Internal record, never presented as a fiscal reconciliation. */
export function ReportView({ report }: { report: Report }) {
  const tr = useTr();
  const variance = report.variance;
  const sign = variance === null ? null : variance.startsWith("-") ? "short" : variance === "0.00" ? "even" : "over";
  const tenders: [string, string][] = [
    [tr("Наличные", "Cash"), report.cashTotal],
    [tr("Карта (терминал)", "Card (terminal)"), report.externalCardTotal],
    ["QR", report.externalQrTotal],
  ];
  const counts: [string, number][] = [
    [tr("Заказов", "Orders"), report.orderCount],
    [tr("Учебных", "Training"), report.trainingOrderCount],
    [tr("Восстановленных", "Recovered"), report.exceptionOrderCount],
    [tr("Ожидающих отмен", "Pending voids"), report.pendingExternalCorrections],
  ];
  const topMax = Math.max(1, ...report.topItems.map((i) => i.quantity));

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-5">
      <p className="text-sm font-semibold text-crema-dark">
        {tr("Внутренний учёт, не фискальная сверка.", "Internal record, not a fiscal reconciliation.")}
      </p>

      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <dl className="flex flex-col">
          {tenders.map(([k, v]) => (
            <div key={k} className="rule-dashed flex items-baseline justify-between gap-3 py-2 first:border-t-0">
              <dt className="text-muted">{k}</dt>
              <dd className="font-semibold">
                {v} <span className="text-sm text-muted">{report.currency}</span>
              </dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-3 border-t-2 border-ink py-3">
            <dt className="font-semibold">{tr("Итого записано", "Recorded total")}</dt>
            <dd className="text-2xl font-bold">
              {report.recordedTenderTotal} <span className="text-base text-muted">{report.currency}</span>
            </dd>
          </div>
          <div className="rule-dashed flex items-baseline justify-between gap-3 py-2">
            <dt className="text-muted">{tr("Пересчитано наличных", "Counted cash")}</dt>
            <dd className="font-semibold">{report.countedCash ?? "—"}</dd>
          </div>
          <div className="rule-dashed flex items-baseline justify-between gap-3 py-2">
            <dt className="text-muted">{tr("Расхождение", "Variance")}</dt>
            <dd
              className={`text-lg font-bold ${sign === "short" ? "text-rose-700" : sign === "over" ? "text-amber-700" : sign === "even" ? "text-emerald-700" : ""}`}
            >
              {variance === null
                ? "—"
                : `${variance.startsWith("-") ? "" : "+"}${variance} (${sign === "short" ? tr("недостача", "short") : sign === "over" ? tr("излишек", "over") : tr("сходится", "even")})`}
            </dd>
          </div>
        </dl>

        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-2">
            {counts.map(([k, v]) => (
              <div key={k} className="rounded-xl bg-enamel px-3 py-2">
                <dt className="text-sm text-muted">{k}</dt>
                <dd className={`text-2xl font-bold ${k === counts[3][0] && v > 0 ? "text-crema-dark" : ""}`}>{v}</dd>
              </div>
            ))}
          </dl>
          {report.topItems.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold">{tr("Топ позиций", "Top items")}</h3>
              <ol className="flex flex-col gap-1.5 text-sm">
                {report.topItems.map((i) => (
                  <li key={i.menuItemId} className="grid grid-cols-[minmax(0,9rem)_1fr_2.5rem] items-center gap-2">
                    <span className="truncate">{i.title}</span>
                    <span className="h-2.5 rounded-full bg-counter" aria-hidden="true">
                      <span className="block h-full rounded-full bg-board" style={{ width: `${(i.quantity / topMax) * 100}%` }} />
                    </span>
                    <span className="text-right font-semibold">{i.quantity}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
