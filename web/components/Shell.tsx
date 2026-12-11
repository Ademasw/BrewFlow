"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { api, setCsrf, type Me } from "@/lib/api";
import { setLocale, useLocale, useT, useTr } from "@/lib/i18n";

export function Shell({ me, title, children }: { me: Me | null; title: string; children: ReactNode }) {
  const t = useT();
  const tr = useTr();
  const locale = useLocale();
  const router = useRouter();
  const path = usePathname();

  async function signOut() {
    try {
      await api.post("/auth/logout");
    } finally {
      setCsrf(null);
      router.replace("/login");
    }
  }

  const links: [string, string, boolean][] = me
    ? [
        ["/pos", t("posTab"), me.role === "CASHIER" || me.role === "ADMIN"],
        ["/kds", t("kds"), me.role === "BARISTA" || me.role === "ADMIN"],
        ["/admin/shifts", tr("Админ", "Admin"), me.role === "ADMIN"],
      ]
    : [];
  const roleName = me ? t(`role_${me.role}`) : "";

  return (
    <div className="flex min-h-full flex-col">
      {me?.appMode === "TRAINING" && (
        <div role="status" className="training-tape px-4 py-1.5 text-center text-sm font-bold text-ink">
          {t("trainingBanner")}
        </div>
      )}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-board px-4 py-2 text-white">
        <Link href="/" className="font-display text-xl font-extrabold tracking-tight" aria-label={t("appName")}>
          BrewFlow
        </Link>
        <span className="text-white/70">{title}</span>
        <nav className="ml-auto flex flex-wrap items-center gap-1" aria-label={tr("Разделы", "Sections")}>
          {links
            .filter(([, , show]) => show)
            .map(([href, label]) => {
              const here = path.startsWith(href.split("/").slice(0, 2).join("/"));
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={here ? "page" : undefined}
                  className={`inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold transition-colors ${
                    here ? "bg-white text-board" : "text-white/85 hover:bg-board-soft"
                  }`}
                >
                  {label}
                </Link>
              );
            })}
          <button
            type="button"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl px-3 text-sm font-semibold text-white/85 hover:bg-board-soft"
            onClick={() => setLocale(locale === "ru" ? "en" : "ru")}
            aria-label={locale === "ru" ? "EN — English" : "RU — Русский"}
          >
            {locale === "ru" ? "EN" : "RU"}
          </button>
          {me && (
            <>
              <span className="hidden px-2 text-right text-sm leading-tight md:block">
                <span className="block font-semibold">{me.displayName}</span>
                <span className="block text-white/65">{roleName}</span>
              </span>
              <button
                type="button"
                className="inline-flex min-h-11 items-center rounded-xl border border-white/30 px-4 text-sm font-semibold hover:bg-board-soft"
                onClick={signOut}
              >
                {t("signOut")}
              </button>
            </>
          )}
        </nav>
      </header>
      <main className="flex-1 p-4 md:p-5">{children}</main>
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  NEW: "bg-sky-100 text-sky-950 ring-sky-400",
  PREPARING: "bg-amber-100 text-amber-950 ring-amber-400",
  READY: "bg-emerald-100 text-emerald-950 ring-emerald-500",
  CLEARED: "bg-stone-100 text-stone-700 ring-stone-300",
  CANCELLED: "bg-rose-100 text-rose-950 ring-rose-400",
};

/** Ticket strip colour per status, used on the kitchen board. */
export const STATUS_STRIP: Record<string, string> = {
  NEW: "bg-sky-500",
  PREPARING: "bg-amber-500",
  READY: "bg-emerald-600",
  CLEARED: "bg-stone-400",
  CANCELLED: "bg-rose-500",
};

export function StatusBadge({ status }: { status: string }) {
  const t = useT();
  // status is text plus color, never color alone
  return (
    <span className={`inline-block rounded-lg px-2 py-0.5 text-sm font-bold ring-1 ${STATUS_STYLE[status] ?? ""}`}>
      {t(status as "NEW")}
    </span>
  );
}
