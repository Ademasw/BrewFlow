"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BarChart, type ChartDatum } from "@/components/AnalyticsCharts";
import type { AdHocGroupBy, AdHocReportResponse, AdHocRequest } from "@/lib/analytics";
import type { AdminCatalog } from "@/lib/admin";
import { api, ApiError } from "@/lib/api";
import { useTr } from "@/lib/i18n";

type ChartMetric = "revenue" | "orderCount" | "itemQuantity" | "modifierCount";

function isoShift(baseDate: string, daysDelta: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + daysDelta);
  return d.toISOString().slice(0, 10);
}

export function AdHocReportBuilder({
  businessDate,
  currency,
}: {
  businessDate: string;
  currency: string;
}) {
  const tr = useTr();
  const [fromDate, setFromDate] = useState(() => isoShift(businessDate, -30));
  const [toDate, setToDate] = useState(() => businessDate);
  const [groupBy, setGroupBy] = useState<AdHocGroupBy>("DAY");
  const [categoryId, setCategoryId] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<string>("");
  const [includeTraining, setIncludeTraining] = useState(true);
  const [excludeConfirmedVoids, setExcludeConfirmedVoids] = useState(true);
  const [metric, setMetric] = useState<ChartMetric>("revenue");
  const [categories, setCategories] = useState<{ id: string; title: string }[]>([]);
  const [report, setReport] = useState<AdHocReportResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<AdminCatalog>("/admin/menu")
      .then((c) => setCategories(c.categories.map((cat) => ({ id: cat.id, title: cat.title }))))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!businessDate) return;
    let cancelled = false;
    const body: AdHocRequest = {
      fromDate: isoShift(businessDate, -30),
      toDate: businessDate,
      groupBy: "DAY",
      categoryId: null,
      paymentMethod: null,
      includeTraining: true,
      excludeConfirmedVoids: true,
    };
    api
      .post<AdHocReportResponse>("/admin/analytics/ad-hoc", body)
      .then((res) => {
        if (!cancelled) {
          setReport(res);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [businessDate]);

  async function runQuery() {
    setBusy(true);
    setError(null);
    const body: AdHocRequest = {
      fromDate,
      toDate,
      groupBy,
      categoryId: categoryId || null,
      paymentMethod: paymentMethod || null,
      includeTraining,
      excludeConfirmedVoids,
    };
    try {
      const res = await api.post<AdHocReportResponse>("/admin/analytics/ad-hoc", body);
      setReport(res);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void runQuery();
  }

  function downloadCsv() {
    if (!report) return;
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const header = ["Group", "Orders", "Items", `Revenue (${currency})`, "Avg Ticket", "Modifiers"];
    const lines = [
      header.join(","),
      ...report.rows.map((r) =>
        [
          esc(r.label),
          r.orderCount,
          r.itemQuantity,
          r.revenue.toFixed(2),
          r.avgTicket.toFixed(2),
          r.modifierCount,
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `brewflow-adhoc-${report.groupBy.toLowerCase()}-${report.fromDate}_${report.toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const chartData: ChartDatum[] = (report?.rows ?? []).map((r) => ({
    label: r.label,
    value:
      metric === "revenue"
        ? r.revenue
        : metric === "orderCount"
          ? r.orderCount
          : metric === "itemQuantity"
            ? r.itemQuantity
            : r.modifierCount,
    hint: `${r.orderCount} ${tr("заказов", "orders")}`,
  }));

  const metricLabel: Record<ChartMetric, string> = {
    revenue: `${tr("Выручка", "Revenue")} (${currency})`,
    orderCount: tr("Количество заказов", "Order count"),
    itemQuantity: tr("Продано позиций", "Item quantity"),
    modifierCount: tr("Модификаторы", "Modifier selections"),
  };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={onSubmit} className="card flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">
              {tr("Конструктор Ad-Hoc отчётов (живые данные БД)", "Dynamic Ad-Hoc Report Builder (Live DB)")}
            </h2>
            <p className="text-xs text-stone-500">
              {tr(
                "Строится напрямую по актуальным заказам и модификаторам в PostgreSQL.",
                "Queries live orders, lines, and modifiers in real time.",
              )}
            </p>
          </div>
          {report && (
            <span className="font-mono text-xs text-stone-500">
              {tr("Сформировано", "Generated")}: {new Date(report.generatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-stone-600">{tr("Дата с", "From date")}</span>
            <input type="date" className="field" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-stone-600">{tr("Дата по", "To date")}</span>
            <input type="date" className="field" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-stone-600">{tr("Группировка", "Group by")}</span>
            <select className="field" value={groupBy} onChange={(e) => setGroupBy(e.target.value as AdHocGroupBy)}>
              <option value="DAY">{tr("По дням", "By Day")}</option>
              <option value="HOUR">{tr("По часам", "By Hour of Day")}</option>
              <option value="DAY_OF_WEEK">{tr("По дням недели", "By Day of Week")}</option>
              <option value="CATEGORY">{tr("По категориям", "By Category")}</option>
              <option value="ITEM">{tr("По позициям меню", "By Menu Item")}</option>
              <option value="PAYMENT_METHOD">{tr("По способу оплаты", "By Payment Method")}</option>
              <option value="PREP_STATUS">{tr("По статусу кухни (KDS)", "By KDS Prep Status")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-stone-600">{tr("Метрика графика", "Chart metric")}</span>
            <select className="field" value={metric} onChange={(e) => setMetric(e.target.value as ChartMetric)}>
              <option value="revenue">{tr("Выручка", "Revenue")}</option>
              <option value="orderCount">{tr("Заказы", "Orders")}</option>
              <option value="itemQuantity">{tr("Кол-во позиций", "Item quantity")}</option>
              <option value="modifierCount">{tr("Модификаторы", "Modifiers")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-stone-600">{tr("Категория", "Category")}</span>
            <select className="field" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">{tr("Все категории", "All categories")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-stone-600">{tr("Оплата", "Payment method")}</span>
            <select className="field" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              <option value="">{tr("Все способы", "All methods")}</option>
              <option value="CASH">CASH</option>
              <option value="EXTERNAL_CARD">EXTERNAL_CARD</option>
              <option value="EXTERNAL_QR">EXTERNAL_QR</option>
              <option value="TRAINING">TRAINING</option>
            </select>
          </label>
          <label className="flex items-center gap-2 pt-5 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={includeTraining}
              onChange={(e) => setIncludeTraining(e.target.checked)}
            />
            {tr("Включить TRAINING", "Include TRAINING")}
          </label>
          <label className="flex items-center gap-2 pt-5 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={excludeConfirmedVoids}
              onChange={(e) => setExcludeConfirmedVoids(e.target.checked)}
            />
            {tr("Исключить отмены (void)", "Exclude confirmed voids")}
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? tr("Построение…", "Generating…") : tr("Сформировать отчёт", "Generate report")}
          </button>
          <button type="button" className="btn-secondary" disabled={!report || report.rows.length === 0} onClick={downloadCsv}>
            {tr("Экспорт CSV", "Export CSV")}
          </button>
        </div>
        {error && <p role="alert" className="alert">{error}</p>}
      </form>

      {report && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="card">
              <p className="text-xs text-stone-500">{tr("Заказов", "Orders")}</p>
              <p className="font-mono text-2xl font-bold">{report.totalOrders}</p>
            </div>
            <div className="card">
              <p className="text-xs text-stone-500">{tr("Позиций", "Items")}</p>
              <p className="font-mono text-2xl font-bold">{report.totalItems}</p>
            </div>
            <div className="card">
              <p className="text-xs text-stone-500">{tr("Выручка", "Revenue")}</p>
              <p className="font-mono text-2xl font-bold">
                {report.totalRevenue.toFixed(2)} <span className="text-sm font-normal">{currency}</span>
              </p>
            </div>
            <div className="card">
              <p className="text-xs text-stone-500">{tr("Средний чек", "Avg ticket")}</p>
              <p className="font-mono text-2xl font-bold">{report.avgTicket.toFixed(2)}</p>
            </div>
          </div>

          <BarChart
            title={`${metricLabel[metric]} — ${groupBy}`}
            subtitle={`${report.fromDate} → ${report.toDate}`}
            data={chartData}
            valueSuffix={metric === "revenue" ? ` ${currency}` : ""}
            emptyText={tr("Нет заказов за выбранный период", "No orders matching these filters")}
          />

          <div className="card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 text-xs text-stone-500">
                  <th className="py-2 pr-3">{tr("Группа", "Group")}</th>
                  <th className="py-2 px-3 text-right">{tr("Заказы", "Orders")}</th>
                  <th className="py-2 px-3 text-right">{tr("Позиции", "Items")}</th>
                  <th className="py-2 px-3 text-right">{tr("Выручка", "Revenue")}</th>
                  <th className="py-2 px-3 text-right">{tr("Сред. чек", "Avg ticket")}</th>
                  <th className="py-2 pl-3 text-right">{tr("Модификаторы", "Modifiers")}</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-stone-500">
                      {tr("Нет данных для выбранных фильтров.", "No rows for the selected filters.")}
                    </td>
                  </tr>
                ) : (
                  report.rows.map((r) => (
                    <tr key={r.groupKey} className="border-b border-stone-100">
                      <td className="py-2 pr-3 font-medium">{r.label}</td>
                      <td className="py-2 px-3 text-right font-mono">{r.orderCount}</td>
                      <td className="py-2 px-3 text-right font-mono">{r.itemQuantity}</td>
                      <td className="py-2 px-3 text-right font-mono font-semibold">{r.revenue.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right font-mono">{r.avgTicket.toFixed(2)}</td>
                      <td className="py-2 pl-3 text-right font-mono">{r.modifierCount}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
