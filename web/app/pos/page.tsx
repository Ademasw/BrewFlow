"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClientOnly } from "@/components/ClientOnly";
import { Shell } from "@/components/Shell";
import type { UpsellSuggestion } from "@/lib/analytics";
import { api, ApiError, NoResponseError, type Catalog, type MenuItem, type Quote } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { clearCart, clearQuote, loadCart, loadPending, saveCart, saveQuote, useMe } from "@/lib/session";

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
  const [restoredCart, setRestoredCart] = useState(false);

  useEffect(() => {
    // do not overwrite the stored cart before it was read back
    if (restoredCart) saveCart(cart.map((l) => ({ uid: l.uid, itemId: l.item.id, quantity: l.quantity, optionIds: l.optionIds })));
  }, [cart, restoredCart]);
  const [hasPending] = useState(() => loadPending() !== null);
  // the tile that was just added flashes once, so a tap with the cart off-screen still answers
  const [added, setAdded] = useState<{ id: string; at: number } | null>(null);

  useEffect(() => {
    if (!me) return;
    api
      .get<Catalog>("/menu")
      .then((c) => {
        setCatalog(c);
        setCategory((current) => current ?? c.categories[0]?.id ?? null);
        // lines whose item left the menu or sold out are dropped; the quote would refuse them anyway
        const items = new Map(c.categories.flatMap((cat) => cat.items).map((i) => [i.id, i]));
        const restored = loadCart().flatMap((l) => {
          const item = items.get(l.itemId);
          const known = new Set(item?.modifierGroups.flatMap((g) => g.options.map((o) => o.id)) ?? []);
          return item && item.available && l.optionIds.every((id) => known.has(id))
            ? [{ uid: l.uid, item, quantity: l.quantity, optionIds: l.optionIds }]
            : [];
        });
        setCart((current) => (current.length ? current : restored));
        setRestoredCart(true);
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

  // the same drink with the same options is one line with a count, as on a paper ticket
  function addLine(item: MenuItem, optionIds: string[]) {
    const key = [...optionIds].sort().join(",");
    setCart((c) => {
      const same = c.find((x) => x.item.id === item.id && [...x.optionIds].sort().join(",") === key);
      return same
        ? c.map((x) => (x === same ? { ...x, quantity: Math.min(99, x.quantity + 1) } : x))
        : [...c, { uid: crypto.randomUUID(), item, quantity: 1, optionIds }];
    });
    setPicking(null);
    setAdded((a) => ({ id: item.id, at: (a?.at ?? 0) + 1 }));
  }

  function startQuote() {
    clearQuote();
    void getQuote();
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
  const inCart = new Map<string, number>();
  for (const l of cart) inCart.set(l.item.id, (inCart.get(l.item.id) ?? 0) + l.quantity);
  const canQuote = cart.length > 0 && !busy && !hasPending;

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
      <div className={`grid gap-5 lg:grid-cols-[1fr_24rem] ${cart.length > 0 ? "pb-24 lg:pb-0" : ""}`}>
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
                {added?.id === item.id && (
                  <span key={added.at} aria-hidden="true" className="tile-added pointer-events-none absolute inset-0 rounded-2xl" />
                )}
                {inCart.has(item.id) && (
                  <span className="absolute -top-2 -right-2 inline-flex size-8 items-center justify-center rounded-full bg-board text-sm font-bold text-white">
                    {inCart.get(item.id)}
                    <span className="sr-only"> {t("inCart")}</span>
                  </span>
                )}
                <span className="pr-4 text-lg leading-snug font-semibold break-words">{item.title}</span>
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

        <aside id="cart" className="flex h-fit scroll-mt-4 flex-col rounded-2xl border border-line bg-white lg:sticky lg:top-4">
          <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
            <h2 className="text-lg font-bold">
              {t("cart")}
              {itemCount > 0 && <span className="ml-2 font-medium text-muted">{itemCount}</span>}
            </h2>
            {cart.length > 0 && (
              <button type="button" className="min-h-11 px-2 text-sm font-medium text-muted underline-offset-4 hover:underline" onClick={() => {
                  setCart([]);
                  clearCart();
                }}>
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
                    <button type="button" className="btn-secondary px-0 text-lg" aria-label={`${t("fewer")}: ${l.item.title}`} onClick={() => setQuantity(l.uid, -1)}>
                      −
                    </button>
                    <span className="w-9 text-center text-lg font-bold">{l.quantity}</span>
                    <button type="button" className="btn-secondary px-0 text-lg" aria-label={`${t("more")}: ${l.item.title}`} onClick={() => setQuantity(l.uid, 1)}>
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
            {/* below lg the bar at the bottom carries this action, so only one is ever visible */}
            <button type="button" className="btn-go hidden w-full lg:inline-flex" disabled={!canQuote} onClick={startQuote}>
              {t("getQuote")}
            </button>
          </div>
        </aside>
      </div>
      {cart.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-[5] border-t border-line bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <a href="#cart" className="flex min-h-12 min-w-0 flex-1 flex-col justify-center">
              <span className="text-sm text-muted">
                {t("cart")}: {itemCount}
              </span>
              <span className="text-xl leading-tight font-bold">
                ≈ {money(preview)} <span className="text-sm font-semibold text-muted">{catalog?.currency}</span>
              </span>
            </a>
            <button type="button" className="btn-go" disabled={!canQuote} onClick={startQuote}>
              {t("getQuote")}
            </button>
          </div>
        </div>
      )}
      {picking && <ModifierPicker item={picking} onCancel={() => setPicking(null)} onAdd={(ids) => addLine(picking, ids)} />}
    </Shell>
  );
}

function ModifierPicker({ item, onCancel, onAdd }: { item: MenuItem; onCancel: () => void; onAdd: (ids: string[]) => void }) {
  const t = useT();
  // a required group starts on its cheapest option (S for size), so the usual drink is one tap on Add
  const [selected, setSelected] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      item.modifierGroups
        .filter((g) => g.minSelected > 0)
        .map((g) => [
          g.id,
          [...g.options]
            .sort((a, b) => cents(a.priceDelta) - cents(b.priceDelta) || a.title.localeCompare(b.title))
            .slice(0, g.minSelected)
            .map((o) => o.id),
        ]),
    ),
  );
  const valid = item.modifierGroups.every((g) => {
    const n = selected[g.id]?.length ?? 0;
    return n >= g.minSelected && n <= g.maxSelected;
  });
  const chosen = Object.values(selected).flat();
  const panel = useRef<HTMLDivElement>(null);

  // focus moves into the dialog on open (the chosen option, else the first control) and back to the tile on close
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target =
      panel.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? panel.current?.querySelector<HTMLElement>("button");
    target?.focus();
    return () => opener?.focus();
  }, []);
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
    // Escape closes; Tab stays inside the dialog instead of walking the page behind it
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
      if (e.key !== "Tab" || !panel.current) return;
      const focusable = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled])")];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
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
      <div ref={panel} className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-enamel">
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
