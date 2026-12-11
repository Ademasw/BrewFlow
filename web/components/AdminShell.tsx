"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import type { Me } from "@/lib/api";
import { useTr } from "@/lib/i18n";

export function AdminShell({ me, title, children }: { me: Me | null; title: string; children: ReactNode }) {
  const tr = useTr();
  const path = usePathname();
  const links: [string, string][] = [
    ["/admin/shifts", tr("Смена", "Shift")],
    ["/admin/reports", tr("Отчёт", "Report")],
    ["/admin/orders", tr("Заказы и отмены", "Orders and voids")],
    ["/admin/recover-quote", tr("Восстановление", "Recovery")],
    ["/admin/menu", tr("Меню", "Menu")],
    ["/admin/staff", tr("Персонал", "Staff")],
    ["/admin/audit", tr("Аудит", "Audit")],
  ];
  return (
    <Shell me={me} title={title}>
      <nav
        className="-mx-4 -mt-4 mb-5 flex gap-1 overflow-x-auto border-b border-line bg-enamel px-4 [scrollbar-width:none] md:-mx-5 md:-mt-5 md:px-5"
        aria-label={tr("Разделы админки", "Admin sections")}
      >
        {links.map(([href, label]) => {
          const here = path.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={here ? "page" : undefined}
              className={`-mb-px inline-flex min-h-12 shrink-0 items-center border-b-[3px] px-3 text-sm font-semibold transition-colors ${
                here ? "border-crema text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {me ? <div className="mx-auto max-w-6xl">{children}</div> : <p className="text-muted">…</p>}
    </Shell>
  );
}

export function Notice({ kind, children }: { kind: "error" | "ok" | "warn"; children: ReactNode }) {
  const style = {
    error: "border-rose-400 bg-rose-50 text-rose-950",
    ok: "border-emerald-500 bg-emerald-50 text-emerald-950",
    warn: "border-amber-400 bg-amber-50 text-amber-950",
  }[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`rounded-xl border-2 p-3 ${style}`}>
      {children}
    </div>
  );
}

export function DateField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <input type="date" className="field max-w-48" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
