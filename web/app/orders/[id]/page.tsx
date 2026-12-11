"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Shell, StatusBadge } from "@/components/Shell";
import { api, ApiError, type Order } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { useMe } from "@/lib/session";

export default function OrderPage() {
  const t = useT();
  const me = useMe(["CASHIER", "ADMIN"]);
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!me) return;
    api
      .get<Order>(`/orders/${id}`)
      .then(setOrder)
      .catch((e) => setError(e instanceof ApiError ? e.message : t("offline")));
  }, [me, id, t]);

  return (
    <Shell me={me} title={t("order")}>
      {error && <p role="alert" className="alert">{error}</p>}
      {order && (
        <div className="mx-auto flex max-w-lg flex-col overflow-hidden rounded-3xl border border-line bg-white">
          <div className="flex items-end justify-between gap-3 bg-board px-6 py-5 text-white">
            <h1 className="font-display text-6xl leading-none font-extrabold tracking-tight">№ {order.humanNo}</h1>
            <StatusBadge status={order.prepStatus} />
          </div>
          <p className="px-6 pt-4 text-sm text-muted">
            {new Date(order.placedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            <span className="mx-2">/</span>
            {t("quoteRef")} {order.quoteRef}
            <span className="mx-2">/</span>
            {t(`status_${order.recordStatus}` as "status_TRAINING")}
          </p>
          {order.prepStatus !== "CANCELLED" && (
            <p className="mx-6 mt-3 rounded-xl bg-emerald-50 px-4 py-3 font-semibold text-emerald-950">
              {t("sentToKitchen")} {order.humanNo}.
            </p>
          )}
          <ul className="mt-3 flex flex-col">
            {order.lines.map((l) => (
              <li key={l.lineNo} className="rule-dashed flex justify-between gap-3 px-6 py-2.5">
                <span className="min-w-0 break-words">
                  <span className="font-semibold">
                    {l.quantity} × {l.title}
                  </span>
                  {l.modifiers.length > 0 && <span className="block text-sm text-muted">{l.modifiers.map((m) => m.title).join(", ")}</span>}
                </span>
                <span className="shrink-0">{l.lineTotal}</span>
              </li>
            ))}
          </ul>
          <p className="rule-dashed flex items-baseline justify-between px-6 py-4 text-2xl font-bold">
            <span className="text-base">{t("total")}</span>
            <span>
              {order.total} <span className="text-base text-muted">{order.currency}</span>
            </span>
          </p>
          <p className="mx-6 rounded-xl bg-enamel px-4 py-3 text-sm">
            <span className="font-semibold">{t(order.payment.method as "CASH")}</span>
            {order.payment.externalReference && <span className="text-muted"> / {order.payment.externalReference}</span>}
            <span className="block text-muted">{t("recordedNotVerified")}</span>
          </p>
          {order.corrections.length > 0 && (
            <div className="mx-6 mt-4">
              <h2 className="font-semibold">{t("corrections")}</h2>
              <ul className="mt-1 flex flex-col gap-1 text-sm">
                {order.corrections.map((c) => (
                  <li key={c.id}>
                    {c.type} / {c.externalActionState} / {c.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="p-6">
            <Link className="btn-go w-full" href="/pos">
              {t("newOrder")}
            </Link>
          </div>
        </div>
      )}
    </Shell>
  );
}
