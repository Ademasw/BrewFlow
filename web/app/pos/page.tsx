"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ClientOnly } from "@/components/ClientOnly";
import { Shell } from "@/components/Shell";
import type { UpsellSuggestion } from "@/lib/analytics";
import { api, ApiError, NoResponseError, type Catalog, type MenuItem, type Quote } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { clearQuote, loadPending, saveQuote, useMe } from "@/lib/session";

type CartLine = { uid: string; item: MenuItem; quantity: number; optionIds: string[] };

function cents(amount: string): number {
  const [whole, frac = "00"] = amount.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0").slice(0, 2));
}

function money(c: number): string {
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;
}

function linePreview(line: CartLine): number {
  const options = line.item.modifierGroups.flatMap((g) => g.options);
  const deltas = line.optionIds.reduce((sum, id) => sum + cents(options.find((o) => o.id === id)?.priceDelta ?? "0"), 0);
  return line.quantity * (cents(line.item.basePrice) + deltas);
}

export default function PosPage() {
  return (
    <ClientOnly>
      <PosPageScreen />
    </ClientOnly>
  );
}

function PosPageScreen() {
  const t = useT();
  const router = useRouter();
  const me = useMe(["CASHIER", "ADMIN"]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<UpsellSuggestion[]>([]);
  const [hasPending] = useState(() => loadPending() !== null);

  useEffect(() => {
    if (!me) return;
    api
      .get<Catalog>("/menu")
      .then((c) => {
        setCatalog(c);
        setCategory((current) => current ?? c.categories[0]?.id ?? null);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : t("offline")));
  }, [me, t]);

  const items = useMemo(
    () => catalog?.categories.find((c) => c.id === category)?.items ?? [],
    [catalog, category],
  );
  const allMenuItems = useMemo(
    () => catalog?.categories.flatMap((c) => c.items) ?? [],
    [catalog],
  );
  const preview = cart.reduce((sum, l) => sum + linePreview(l), 0);

  useEffect(() => {
    if (!me || cart.length === 0) return;
    let cancelled = false;
    api
      .post<UpsellSuggestion[]>("/pos/upsell", {
        lines: cart.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity, optionIds: l.optionIds })),
      })
      .then((res) => {
        if (!cancelled) setSuggestions(res);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [me, cart]);
  const visibleSuggestions = cart.length === 0 ? [] : suggestions;

  function addLine(item: MenuItem, optionIds: string[]) {
    setCart((c) => [...c, { uid: crypto.randomUUID(), item, quantity: 1, optionIds }]);
    setPicking(null);
  }

  async function getQuote() {
    setBusy(true);
    setError(null);
    try {
      const quote = await api.post<Quote>("/orders/quotes", {
        lines: cart.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity, optionIds: l.optionIds })),
      });
      saveQuote(quote);
      router.push("/pos/confirm-external-action");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof NoResponseError ? t("offline") : String(e));
    } finally {
      setBusy(false);
    }
  }

  const optionTitles = (l: CartLine) =>
    l.item.modifierGroups
      .flatMap((g) => g.options)
      .filter((o) => l.optionIds.includes(o.id))
      .map((o) => o.title)
      .join(", ");
  const setQuantity = (uid: string, delta: number) =>
    setCart((c) => c.map((x) => (x.uid === uid ? { ...x, quantity: Math.min(99, Math.max(1, x.quantity + delta)) } : x)));
  const itemCount = cart.reduce((n, l) => n + l.quantity, 0);

  return (
    <Shell me={me} title={t("posTab")}>
      {hasPending && (
        <div role="alert" className="alert mb-4 flex flex-wrap items-center gap-3">
          <span className="font-semibold">{t("timeoutBody")}</span>
          <Link className="btn-primary" href="/pos/recover-by-key">
            {t("checkStatus")}
          </Link>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_24rem]">
        <section className="min-w-0">
          <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label={t("menu")}>
            {catalog?.categories.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={c.id === category}
                className="btn-secondary min-h-12 shrink-0 px-5 text-base"
                onClick={() => setCategory(c.id)}
              >
                {c.title}
              </button>
            ))}
          </div>
          {catalog && catalog.categories.length === 0 && <p className="text-muted">{t("noProducts")}</p>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!item.available || hasPending}
                onClick={() => (item.modifierGroups.length ? setPicking(item) : addLine(item, []))}
                className="group relative flex min-h-32 flex-col justify-between gap-3 rounded-2xl border border-line bg-enamel p-4 text-left transition-colors hover:border-board active:bg-white disabled:cursor-not-allowed disabled:opacity-55"
              >
                <span className="text-lg leading-snug font-semibold break-words">{item.title}</span>
                <span className="flex items-end justify-between gap-2">
                  <span className="text-sm">
                    {!item.available && <span className="font-bold text-rose-700">{t("soldOut")}</span>}
                    {item.available && item.lowStockFlag && (
                      <span className="rounded-md bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">{t("lowStock")}</span>
                    )}
                  </span>
                  <span className="text-xl font-bold text-board">{item.basePrice}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <aside className="flex h-fit flex-col rounded-2xl border border-line bg-white lg:sticky lg:top-4">
          <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
            <h2 className="text-lg font-bold">
              {t("cart")}
              {itemCount > 0 && <span className="ml-2 font-medium text-muted">{itemCount}</span>}
            </h2>
            {cart.length > 0 && (
              <button type="button" className="text-sm font-medium text-muted underline-offset-4 hover:underline" onClick={() => setCart([])}>
                {t("clearCart")}
              </button>
            )}
          </div>
          {cart.length === 0 && <p className="px-4 pb-4 text-muted">{t("cartEmpty")}</p>}
          <ul className="flex flex-col">
            {cart.map((l) => (
              <li key={l.uid} className="rule-dashed flex flex-col gap-2 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold break-words">{l.item.title}</p>
                    {l.optionIds.length > 0 && <p className="text-sm text-muted">{optionTitles(l)}</p>}
                  </div>
                  <span className="shrink-0 font-semibold">{money(linePreview(l))}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1" role="group" aria-label={t("quantity")}>
                    <button type="button" className="btn-secondary px-0 text-lg" aria-label="-" onClick={() => setQuantity(l.uid, -1)}>
                      −
                    </button>
                    <span className="w-9 text-center text-lg font-bold">{l.quantity}</span>
                    <button type="button" className="btn-secondary px-0 text-lg" aria-label="+" onClick={() => setQuantity(l.uid, 1)}>
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    className="min-h-11 px-2 text-sm font-medium text-rose-700 hover:underline"
                    onClick={() => setCart((c) => c.filter((x) => x.uid !== l.uid))}
                  >
                    {t("remove")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {visibleSuggestions.length > 0 && (
            <div className="rule-dashed px-4 py-3 text-sm">
              <p className="font-semibold text-crema-dark">{t("suggestedAddOn")}</p>
              <ul className="mt-2 flex flex-col gap-2">
                {visibleSuggestions.map((s) => {
                  const target = allMenuItems.find((m) => m.id === s.suggestedItemId);
                  return (
                    <li key={s.suggestedItemId} className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {s.suggestedTitle} <span className="text-muted">+{s.suggestedPrice}</span>
                        </p>
                        <p className="text-xs text-muted">{s.reason}</p>
                      </div>
                      {target && (
                        <button
                          type="button"
                          className="btn-secondary shrink-0"
                          disabled={hasPending || !target.available}
                          onClick={() => (target.modifierGroups.length ? setPicking(target) : addLine(target, []))}
                        >
                          + {t("add")}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <div className="rule-dashed flex flex-col gap-3 bg-enamel px-4 py-4">
            <p className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">{t("total")}</span>
              <span className="text-2xl font-bold">
                ≈ {money(preview)} <span className="text-base font-semibold text-muted">{catalog?.currency}</span>
              </span>
            </p>
            <p className="text-sm text-muted">{t("provisional")}</p>
            {error && <p role="alert" className="alert">{error}</p>}
            <button
              type="button"
              className="btn-go w-full"
              disabled={cart.length === 0 || busy || hasPending}
              onClick={() => {
                clearQuote();
                void getQuote();
              }}
            >
              {t("getQuote")}
            </button>
          </div>
        </aside>
      </div>
      {picking && <ModifierPicker item={picking} onCancel={() => setPicking(null)} onAdd={(ids) => addLine(picking, ids)} />}
    </Shell>
  );
}

function ModifierPicker({ item, onCancel, onAdd }: { item: MenuItem; onCancel: () => void; onAdd: (ids: string[]) => void }) {
  const t = useT();
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const valid = item.modifierGroups.every((g) => {
    const n = selected[g.id]?.length ?? 0;
    return n >= g.minSelected && n <= g.maxSelected;
  });
  const chosen = Object.values(selected).flat();
  const price = linePreview({ uid: "", item, quantity: 1, optionIds: chosen });

  function toggle(groupId: string, optionId: string, max: number) {
    setSelected((s) => {
      const current = s[groupId] ?? [];
      if (current.includes(optionId)) return { ...s, [groupId]: current.filter((x) => x !== optionId) };
      if (max === 1) return { ...s, [groupId]: [optionId] };
      if (current.length >= max) return s;
      return { ...s, [groupId]: [...current, optionId] };
    });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="picker-title"
      className="fixed inset-0 z-10 flex items-end justify-center bg-ink/50 p-3 sm:items-center"
      onClick={(e) => e.target === e.currentTarget && onCancel()}
    >
      <div className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-enamel">
        <h2 id="picker-title" className="bg-board px-5 py-4 text-xl font-bold text-white">
          {item.title}
        </h2>
        <div className="flex flex-col gap-5 overflow-auto p-5">
          {item.modifierGroups.map((g) => {
            const n = selected[g.id]?.length ?? 0;
            const missing = n < g.minSelected;
            return (
              <fieldset key={g.id} className="flex flex-col gap-2">
                <legend className="mb-2 font-semibold">
                  {g.title}{" "}
                  <span className={`text-sm font-medium ${missing ? "text-crema-dark" : "text-muted"}`}>
                    ({t("choose")} {g.minSelected === g.maxSelected ? g.minSelected : `${g.minSelected}–${g.maxSelected}`})
                  </span>
                </legend>
                <div className="flex flex-wrap gap-2">
                  {[...g.options]
                    .sort((a, b) => cents(a.priceDelta) - cents(b.priceDelta) || a.title.localeCompare(b.title))
                    .map((o) => {
                      const on = selected[g.id]?.includes(o.id) ?? false;
                      return (
                        <button
                          key={o.id}
                          type="button"
                          aria-pressed={on}
                          className="btn-secondary min-h-12 px-4 text-base"
                          onClick={() => toggle(g.id, o.id, g.maxSelected)}
                        >
                          {o.title}
                          {o.priceDelta !== "0.00" && <span className={on ? "text-white/80" : "text-muted"}> +{o.priceDelta}</span>}
                        </button>
                      );
                    })}
                </div>
              </fieldset>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line bg-white px-5 py-4">
          <span className="text-xl font-bold">{money(price)}</span>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary min-h-12" onClick={onCancel}>
              {t("cancel")}
            </button>
            <button type="button" className="btn-primary" disabled={!valid} onClick={() => onAdd(chosen)}>
              {t("add")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
