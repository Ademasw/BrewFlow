"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ClientOnly } from "@/components/ClientOnly";
import { Shell } from "@/components/Shell";
import type { Quote } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { clearQuote, loadPending, loadQuote, savePending, useMe, type PendingSubmit } from "@/lib/session";
import { submitPending, type SubmitOutcome } from "@/lib/submit";

const LIVE_METHODS = ["CASH", "EXTERNAL_CARD", "EXTERNAL_QR"] as const;

export default function ConfirmExternalActionPage() {
  return (
    <ClientOnly>
      <ConfirmExternalActionPageScreen />
    </ClientOnly>
  );
}

function ConfirmExternalActionPageScreen() {
  const t = useT();
  const router = useRouter();
  const me = useMe(["CASHIER", "ADMIN"]);
  const [quote] = useState<Quote | null>(() => loadQuote<Quote>());
  const [method, setMethod] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<SubmitOutcome | null>(null);
  // once a submit is on its way the cart must not change: the same key may still create this order
  const [submitted] = useState(() => loadPending() !== null);

  function editOrder() {
    clearQuote();
    router.push("/pos");
  }

  // TRAINING hides live methods; LIVE hides TRAINING
  const methods: readonly string[] = me?.appMode === "LIVE" ? LIVE_METHODS : ["TRAINING"];
  const chosen = method ?? (methods.length === 1 ? methods[0] : null);

  async function record() {
    if (!quote || !chosen) return;
    setBusy(true);
    let pending = loadPending();
    if (!pending || pending.quoteId !== quote.quoteId) {
      const fresh: PendingSubmit = {
        key: crypto.randomUUID(),
        quoteId: quote.quoteId,
        quoteRef: quote.quoteRef,
        body: {
          quoteId: quote.quoteId,
          paymentMethod: chosen,
          externalReference: reference.trim() || null,
          confirmedExternalAction: true,
        },
      };
      // stored before the first send, so a refresh during the request keeps the same key
      savePending(fresh);
      pending = fresh;
    }
    const result = await submitPending(pending);
    setBusy(false);
    if (result.kind === "created") {
      router.replace(`/orders/${result.order.id}`);
    } else if (result.kind === "noResponse") {
      router.replace("/pos/recover-by-key");
    } else {
      setOutcome(result);
    }
  }

  if (outcome?.kind === "expired") {
    return (
      <Shell me={me} title={t("confirmTitle")}>
        <div role="alert" className="alert mx-auto mt-4 max-w-lg p-6">
          <h1 className="text-2xl font-bold">{t("expiredTitle")}</h1>
          <p className="mt-2">{t("expiredBody")}</p>
          <p className="mt-4 rounded-xl bg-white py-3 text-center font-mono text-4xl font-bold tracking-widest">{outcome.quoteRef}</p>
        </div>
      </Shell>
    );
  }

  const training = me?.appMode !== "LIVE";
  // a finished step turns into a tick, so the cashier sees what is left
  const step = (n: number, label: string, done: boolean) => (
    <span className="flex items-center gap-3 font-semibold">
      <span
        className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm transition-colors ${
          done ? "bg-emerald-600 text-white" : "bg-board text-white"
        }`}
      >
        {done ? (
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M3 8.5 6.5 12 13 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          n
        )}
        <span className="sr-only">{done ? ` ${t("stepDone")}` : ""}</span>
      </span>
      {label}
    </span>
  );
  const amount = (
    <b className="whitespace-nowrap">
      {quote?.total} {quote?.currency}
    </b>
  );

  return (
    <Shell me={me} title={t("confirmTitle")}>
      {!quote ? (
        <p className="text-muted">
          <Link className="underline" href="/pos">
            {t("posTab")}
          </Link>
        </p>
      ) : (
        <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[1fr_1.15fr]">
          <section className="flex h-fit flex-col rounded-2xl border border-line bg-white">
            <div className="px-5 pt-5 pb-3">
              <h1 className="text-xl font-bold">{t("orderSummary")}</h1>
              <p className="mt-1 text-sm text-muted">
                {t("quoteRef")} <span className="font-mono font-bold text-ink">{quote.quoteRef}</span>
                <span className="mx-2">/</span>
                {t("expiresAt")} {new Date(quote.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </p>
            </div>
            <ul className="flex flex-col">
              {quote.lines.map((l) => (
                <li key={l.lineNo} className="rule-dashed flex justify-between gap-3 px-5 py-2.5">
                  <span className="min-w-0 break-words">
                    <span className="font-semibold">
                      {l.quantity} × {l.title}
                    </span>
                    {l.modifiers.length > 0 && (
                      <span className="block text-sm text-muted">{l.modifiers.map((m) => m.title).join(", ")}</span>
                    )}
                  </span>
                  <span className="shrink-0">{l.lineTotal}</span>
                </li>
              ))}
            </ul>
            <p className="rule-dashed flex items-baseline justify-between gap-2 rounded-b-2xl bg-enamel px-5 py-4">
              <span className="font-semibold">{t("total")}</span>
              <span className="text-3xl font-bold">
                {quote.total} <span className="text-lg text-muted">{quote.currency}</span>
              </span>
            </p>
            {!submitted && (
              <button type="button" className="btn-secondary m-4 mt-0 min-h-12 text-base" disabled={busy} onClick={editOrder}>
                {t("editOrder")}
              </button>
            )}
          </section>

          <section className="flex flex-col gap-5 rounded-2xl border border-line bg-enamel p-5">
            {training ? (
              <div className="flex flex-col gap-2">
                {step(1, t("method"), true)}
                <p className="pl-11 text-muted">{t("trainingMethod")}</p>
              </div>
            ) : (
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-3">{step(1, t("method"), chosen !== null)}</legend>
                <div className="flex flex-wrap gap-2 pl-11">
                  {methods.map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={chosen === m}
                      className="btn-secondary min-h-12 px-5 text-base"
                      onClick={() => setMethod(m)}
                    >
                      {t(m as "CASH")}
                    </button>
                  ))}
                </div>
                <label className="flex flex-col gap-1 pl-11">
                  <span className="text-sm font-medium text-muted">{t("externalReference")}</span>
                  <input className="field" maxLength={64} value={reference} onChange={(e) => setReference(e.target.value)} />
                </label>
              </fieldset>
            )}
            <div className="flex flex-col gap-3">
              {step(2, training ? t("attestStepTraining") : t("attestStep"), attested)}
              {training && <p className="pl-11 text-sm text-muted">{t("trainingPayNote")}</p>}
              <label
                className={`ml-11 flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-2 p-3 transition-colors ${
                  attested ? "border-emerald-600 bg-white" : "border-line bg-white"
                }`}
              >
                <input type="checkbox" className="size-6 shrink-0 accent-board" checked={attested} onChange={(e) => setAttested(e.target.checked)} />
                <span className="font-medium">
                  {training ? t("attestTraining") : t("attest")} {amount}
                </span>
              </label>
            </div>
            <div className="flex flex-col gap-3">
              {step(3, t("recordStep"), false)}
              <div className="flex flex-col gap-3 pl-11">
                <p className="text-sm text-muted">{t("recordedNotVerified")}</p>
                {outcome?.kind === "consumed" && (
                  <div role="alert" className="alert">
                    <p className="font-semibold">{t("consumedTitle")}</p>
                    {outcome.orderId && (
                      <Link className="btn-primary mt-2" href={`/orders/${outcome.orderId}`}>
                        {t("openOrder")}
                      </Link>
                    )}
                  </div>
                )}
                {outcome?.kind === "rejected" && <p role="alert" className="alert">{outcome.message}</p>}
                <button type="button" className="btn-go" disabled={!attested || !chosen || busy} onClick={() => void record()}>
                  {t("recordOrder")}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </Shell>
  );
}
