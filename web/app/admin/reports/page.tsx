"use client";

import { useCallback, useEffect, useState } from "react";
import { AdHocReportBuilder } from "@/components/AdHocReportBuilder";
import { AdminShell, DateField, Notice } from "@/components/AdminShell";
import { BarChart, StockDepletionChart } from "@/components/AnalyticsCharts";
import { ReportView } from "@/components/ReportView";
import { errorText, type Report } from "@/lib/admin";
import type { AnalyticsOverview } from "@/lib/analytics";
import { api } from "@/lib/api";
import { useT, useTr } from "@/lib/i18n";
import { useMe } from "@/lib/session";

type Tab = "daily" | "ml" | "adhoc";

export default function ReportsPage() {
  const tr = useTr();
  const t = useT();
  const me = useMe(["ADMIN"]);
  const [tab, setTab] = useState<Tab>("daily");
  const [picked, setPicked] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [stockDraft, setStockDraft] = useState<Record<string, string>>({});
  const [retraining, setRetraining] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const date = picked ?? me?.businessDate ?? "";

  useEffect(() => {
    if (!me || !date) return;
    api
      .get<Report>(`/admin/reports/daily?businessDate=${date}`)
      .then((r) => {
        setReport(r);
        setError(null);
      })
      .catch((e) => setError(errorText(e, t("offline"))));
  }, [me, date, t]);

  const loadOverview = useCallback(() => {
    if (!me) return;
    api
      .get<AnalyticsOverview>("/admin/analytics/overview")
      .then((o) => {
        setOverview(o);
        const draft: Record<string, string> = {};
        for (const f of o.forecasts) {
          draft[f.ingredientCode] = String(f.currentStock);
        }
        setStockDraft(draft);
      })
      .catch((e) => setNotice({ kind: "error", text: errorText(e, t("offline")) }));
  }, [me, t]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function saveStock(code: string) {
    const val = Number(stockDraft[code]);
    if (!Number.isFinite(val) || val < 0) return;
    setNotice(null);
    try {
      await api.patch(`/admin/analytics/stock/${code}`, { currentStock: val });
      loadOverview();
      setNotice({ kind: "ok", text: tr("Остаток обновлён, время истощения пересчитано.", "Stock updated and depletion time recalculated.") });
    } catch (e) {
      setNotice({ kind: "error", text: errorText(e, t("offline")) });
    }
  }

  async function runSparkRetrain() {
    setRetraining(true);
    setNotice(null);
    try {
      const updated = await api.post<AnalyticsOverview>("/admin/analytics/retrain");
      setOverview(updated);
      setNotice({
        kind: "ok",
        text: tr("Parquet DWH обновлён из БД и модели PySpark MLlib переобучены.", "Parquet DWH synced from PostgreSQL and PySpark MLlib models retrained."),
      });
    } catch (e) {
      setNotice({ kind: "error", text: errorText(e, t("offline")) });
    } finally {
      setRetraining(false);
    }
  }

  const currency = report?.currency ?? me?.currency ?? "KGS";

  return (
    <AdminShell me={me} title={tr("Отчёты и аналитика", "Reports & Analytics")}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2 border-b border-stone-200 pb-3">
          <button
            type="button"
            className={tab === "daily" ? "btn-primary" : "btn-secondary"}
            onClick={() => setTab("daily")}
          >
            {tr("Дневной отчёт (Раздел 5)", "Daily Report (Section 5)")}
          </button>
          <button
            type="button"
            className={tab === "ml" ? "btn-primary" : "btn-secondary"}
            onClick={() => setTab("ml")}
          >
            {tr("Графики и ML-прогнозы (PySpark)", "Charts & ML Insights (PySpark)")}
          </button>
          <button
            type="button"
            className={tab === "adhoc" ? "btn-primary" : "btn-secondary"}
            onClick={() => setTab("adhoc")}
          >
            {tr("Ad-Hoc конструктор", "Dynamic Ad-Hoc Reports")}
          </button>
        </div>

        {tab === "daily" && (
          <div className="flex flex-col gap-4">
            <DateField label={tr("Бизнес-дата", "Business date")} value={date} onChange={setPicked} />
            {error && <Notice kind="error">{error}</Notice>}
            {report && <ReportView report={report} />}
            <p className="text-sm text-stone-600">
              {tr(
                "Учебные (TRAINING) оплаты в суммы не входят. Подтверждённая отмена убирает всю сумму заказа; ожидающая — нет.",
                "TRAINING payments are excluded. A confirmed void removes the full order amount; a pending one does not.",
              )}
            </p>
          </div>
        )}

        {tab === "ml" && (
          <div className="flex flex-col gap-4">
            {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}
            <div className="card flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">
                  {tr("Аналитика в реальном времени + PySpark MLlib (Parquet DWH)", "Live Analytics + PySpark MLlib (Parquet DWH)")}
                </h2>
                <p className="text-xs text-stone-500">
                  {tr(
                    "Графики строятся из актуальных заказов в PostgreSQL; ML-модели обучаются на Parquet DWH.",
                    "Charts reflect live PostgreSQL orders; ML models train on Parquet DWH (historical + live ETL).",
                  )}
                </p>
              </div>
              <button type="button" className="btn-primary" disabled={retraining} onClick={() => void runSparkRetrain()}>
                {retraining
                  ? tr("Обучение PySpark…", "Running PySpark…")
                  : tr("Обновить Parquet и переобучить ML", "Sync Parquet DWH & Retrain ML")}
              </button>
            </div>

            {overview && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="card">
                    <p className="text-xs text-stone-500">{tr("Всего заказов в БД", "Live DB Orders")}</p>
                    <p className="font-mono text-2xl font-bold">{overview.liveOrderCount}</p>
                  </div>
                  <div className="card">
                    <p className="text-xs text-stone-500">{tr("Выручка", "Live Revenue")}</p>
                    <p className="font-mono text-2xl font-bold">
                      {overview.liveRevenueTotal.toFixed(2)} <span className="text-sm font-normal">{currency}</span>
                    </p>
                  </div>
                  <div className="card">
                    <p className="text-xs text-stone-500">{tr("Средний чек", "Avg Ticket")}</p>
                    <p className="font-mono text-2xl font-bold">{overview.liveAvgTicket.toFixed(2)}</p>
                  </div>
                </div>

                <div className="grid gap-4 lg:grid-cols-2">
                  <BarChart
                    title={tr("Заказы по часам (живая БД)", "Orders by Hour (Live DB)")}
                    subtitle={tr("Актуальные заказы без подтверждённых отмен", "Updated live orders excluding confirmed voids")}
                    data={overview.hourlyStats.map((h) => ({
                      label: h.hourLabel,
                      value: h.orderCount,
                      hint: `${h.revenue.toFixed(0)} ${currency}`,
                    }))}
                    emptyText={tr("Заказов пока нет", "No orders in live DB yet")}
                  />
                  <BarChart
                    title={tr("Топ позиций по количеству", "Top Items by Quantity")}
                    subtitle={tr("Суммарный спрос по меню", "Menu item unit volume")}
                    color="#047857"
                    data={overview.topItems.map((i) => ({
                      label: i.title,
                      value: i.quantity,
                      hint: `${i.revenue.toFixed(0)} ${currency}`,
                    }))}
                    emptyText={tr("Продаж пока нет", "No item sales in live DB yet")}
                  />
                </div>

                <StockDepletionChart
                  title={tr("Прогноз расхода на 4ч смену и время истощения (GBTRegressor)", "4-Hour Demand Forecast & Depletion (GBTRegressor)")}
                  items={overview.forecasts.map((f) => ({
                    code: f.ingredientCode,
                    label: f.ingredientTitle,
                    unit: f.unit,
                    predictedDemand: f.predictedDemand,
                    currentStock: f.currentStock,
                    hoursUntilDepletion: f.hoursUntilDepletion,
                    recommendLowStock: f.recommendLowStock,
                  }))}
                />

                {overview.forecasts.length > 0 && (
                  <div className="card overflow-x-auto">
                    <h3 className="mb-2 font-semibold">{tr("Управление остатками и пороги истощения", "Ingredient Stock & Depletion Controls")}</h3>
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-stone-200 text-xs text-stone-500">
                          <th className="py-2 pr-3">{tr("Ингредиент", "Ingredient")}</th>
                          <th className="py-2 px-3 text-right">{tr("Прогноз (4ч)", "4h Forecast")}</th>
                          <th className="py-2 px-3">{tr("Текущий остаток", "Current Stock")}</th>
                          <th className="py-2 px-3 text-right">{tr("До истощения", "Depletion")}</th>
                          <th className="py-2 pl-3">{tr("Статус", "Flag")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.forecasts.map((f) => (
                          <tr key={f.ingredientCode} className="border-b border-stone-100">
                            <td className="py-2 pr-3 font-medium">{f.ingredientTitle}</td>
                            <td className="py-2 px-3 text-right font-mono">
                              {f.predictedDemand} {f.unit}
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  className="field w-24 font-mono"
                                  value={stockDraft[f.ingredientCode] ?? String(f.currentStock)}
                                  onChange={(e) =>
                                    setStockDraft((d) => ({ ...d, [f.ingredientCode]: e.target.value }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn-secondary px-2 py-1 text-xs"
                                  onClick={() => void saveStock(f.ingredientCode)}
                                >
                                  {tr("Обновить", "Save")}
                                </button>
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono">~{f.hoursUntilDepletion.toFixed(1)} h</td>
                            <td className="py-2 pl-3">
                              {f.recommendLowStock ? (
                                <span className="rounded bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-800">
                                  {tr("Включить low_stock_flag", "Toggle low_stock_flag")}
                                </span>
                              ) : (
                                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                                  OK
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="card overflow-x-auto">
                    <h3 className="mb-2 font-semibold">
                      {tr("Правила допродаж POS (FPGrowth)", "POS Upsell Association Rules (FPGrowth)")}
                    </h3>
                    {overview.upsellRules.length === 0 ? (
                      <p className="text-sm text-stone-500">
                        {tr("Запустите PySpark обучение, чтобы заполнить правила.", "Run PySpark training to populate rules.")}
                      </p>
                    ) : (
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-stone-200 text-stone-500">
                            <th className="py-1.5 pr-2">{tr("В корзине", "If cart has")}</th>
                            <th className="py-1.5 px-2">{tr("Предложить", "Suggest")}</th>
                            <th className="py-1.5 px-2">{tr("Окно", "Window")}</th>
                            <th className="py-1.5 px-2 text-right">Conf</th>
                            <th className="py-1.5 pl-2 text-right">Lift</th>
                          </tr>
                        </thead>
                        <tbody>
                          {overview.upsellRules.slice(0, 12).map((r) => (
                            <tr key={r.id} className="border-b border-stone-100">
                              <td className="py-1.5 pr-2 font-medium">{r.antecedentLabel}</td>
                              <td className="py-1.5 px-2">{r.consequentTitle}</td>
                              <td className="py-1.5 px-2 font-mono text-stone-500">{r.timeWindow}</td>
                              <td className="py-1.5 px-2 text-right font-mono">{(r.confidence * 100).toFixed(1)}%</td>
                              <td className="py-1.5 pl-2 text-right font-mono">{r.lift.toFixed(2)}x</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <div className="card flex flex-col gap-2">
                    <h3 className="font-semibold">{tr("Метрики моделей PySpark MLlib", "PySpark MLlib Model Runs")}</h3>
                    {overview.modelRuns.length === 0 ? (
                      <p className="text-sm text-stone-500">
                        {tr("Нет запусков PySpark.", "No PySpark training runs recorded yet.")}
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-2 text-xs">
                        {overview.modelRuns.map((run) => (
                          <li key={run.id} className="rounded-lg border border-stone-200 bg-stone-50 p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-stone-900">{run.modelKey}</span>
                              <span className="font-mono text-stone-500">{run.datasetRows.toLocaleString()} rows</span>
                            </div>
                            <p className="text-stone-600">{run.algorithm}</p>
                            <p className="mt-1 break-all font-mono text-[11px] text-stone-500">
                              {JSON.stringify(run.metrics)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {tab === "adhoc" && (
          <AdHocReportBuilder businessDate={date} currency={currency} />
        )}
      </div>
    </AdminShell>
  );
}
