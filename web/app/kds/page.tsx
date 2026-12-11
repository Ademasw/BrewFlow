"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { STATUS_STRIP, Shell, StatusBadge } from "@/components/Shell";
import { api, ApiError, type PrepStatus, type Ticket } from "@/lib/api";
import { useT, type MessageKey } from "@/lib/i18n";
import { useMe } from "@/lib/session";

type Snapshot = { snapshotAt: string; tickets: Ticket[] };

const NEXT: Partial<Record<PrepStatus, { to: PrepStatus; label: MessageKey }>> = {
  NEW: { to: "PREPARING", label: "start" },
  PREPARING: { to: "READY", label: "ready" },
  READY: { to: "CLEARED", label: "clear" },
};

const COLUMNS: PrepStatus[] = ["NEW", "PREPARING", "READY"];
const LANE_RULE: Record<string, string> = { NEW: "border-sky-500", PREPARING: "border-amber-500", READY: "border-emerald-600" };
const RECONNECT_MS = 5_000;
// the server sends a heartbeat every 25 s; two missed beats mean the stream died without telling us
const SILENCE_MS = 60_000;

/** Minutes a ticket has waited; the colour turns at 5 and 10 minutes so a late order stands out in a rush. */
function Age({ placedAt, now }: { placedAt: string; now: number }) {
  const t = useT();
  const minutes = Math.max(0, Math.floor((now - Date.parse(placedAt)) / 60_000));
  const tone = minutes >= 10 ? "bg-rose-600 text-white" : minutes >= 5 ? "bg-amber-200 text-amber-950" : "bg-counter text-muted";
  const amount =
    minutes < 60
      ? `${minutes} ${t("minutesShort")}`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)} ${t("hoursShort")}`
        : `${Math.floor(minutes / 1440)} ${t("daysShort")}`;
  return (
    <span className={`rounded-lg px-2 py-0.5 text-sm font-semibold ${tone}`}>
      {t("waiting")} {amount}
    </span>
  );
}

export default function KdsPage() {
  const t = useT();
  const router = useRouter();
  const me = useMe(["BARISTA", "ADMIN"]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // the database snapshot is the truth; SSE events are only hints to reload it
  const reload = useCallback(
    () =>
      api
        .get<Snapshot>("/kds/open-tickets")
        .then(setSnapshot)
        .catch((e) => {
          if (e instanceof ApiError && e.status === 401) router.replace("/login");
          else setStale(true);
        }),
    [router],
  );

  useEffect(() => {
    if (!me) return;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    let lastSeen = Date.now();

    const connect = () => {
      lastSeen = Date.now();
      source = new EventSource("/api/v1/kds/stream");
      source.onopen = () => {
        lastSeen = Date.now();
        setStale(false);
        void reload();
      };
      source.addEventListener("ticket.changed", () => {
        lastSeen = Date.now();
        void reload();
      });
      source.addEventListener("heartbeat", () => {
        lastSeen = Date.now();
      });
      source.onerror = () => {
        setStale(true);
        if (source?.readyState === EventSource.CLOSED && !stopped) {
          // the browser gave up (for example the session ended): check the session, then reconnect
          api
            .get("/auth/me")
            .then(() => {
              if (!stopped) timer = setTimeout(connect, RECONNECT_MS);
            })
            .catch((e) => {
              if (e instanceof ApiError && e.status === 401) router.replace("/login");
              else if (!stopped) timer = setTimeout(connect, RECONNECT_MS);
            });
        }
      };
    };

    // a silent network drop leaves the stream "open" with nothing arriving: reopen it and take a fresh snapshot
    const restart = () => {
      if (stopped) return;
      clearTimeout(timer);
      source?.close();
      connect();
    };
    const watchdog = setInterval(() => {
      if (Date.now() - lastSeen > SILENCE_MS) {
        setStale(true);
        restart();
      }
    }, 10_000);

    const onFocus = () => void reload();
    void reload();
    connect();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", restart);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(watchdog);
      source?.close();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", restart);
    };
  }, [me, reload, router]);

  async function advance(ticket: Ticket) {
    const next = NEXT[ticket.prepStatus];
    if (!next) return;
    setBusy(ticket.orderId);
    try {
      await api.patch(`/orders/${ticket.orderId}/prep-status`, { prepStatus: next.to, expectedVersion: ticket.version });
    } catch (e) {
      // 409: someone else moved it first, and the reload shows the truth; anything else is worth saying aloud
      setNotice(
        e instanceof ApiError && e.status === 409
          ? `№ ${ticket.humanNo}: ${t("movedByOther")}`
          : e instanceof ApiError
            ? `№ ${ticket.humanNo}: ${e.message}`
            : t("offline"),
      );
    } finally {
      setBusy(null);
      void reload();
    }
  }

  const tickets = snapshot?.tickets ?? [];
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);

  return (
    <Shell me={me} title={t("kds")}>
      {stale && (
        <p role="status" className="alert mb-3 font-semibold">
          {t("stale")}
        </p>
      )}
      {notice && (
        <p role="status" className="mb-3 flex items-center justify-between gap-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3 font-semibold text-amber-950">
          {notice}
          <button type="button" className="btn-secondary" onClick={() => setNotice(null)}>
            {t("dismiss")}
          </button>
        </p>
      )}
      <p className="mb-4 text-sm text-muted">
        {t("lastUpdated")}: {snapshot ? new Date(snapshot.snapshotAt).toLocaleTimeString() : "—"}
      </p>
      {snapshot && tickets.length === 0 && <p className="mb-4 text-xl text-muted">{t("noTickets")}</p>}
      <div className="grid gap-4 md:grid-cols-3">
        {COLUMNS.map((column) => {
          const inColumn = tickets.filter((x) => x.prepStatus === column);
          return (
            // each lane scrolls on its own, so a long queue in one never pushes the others off screen
            <section
              key={column}
              aria-labelledby={`lane-${column}`}
              className="flex min-w-0 flex-col gap-3 md:max-h-[calc(100dvh-11rem)] md:overflow-y-auto md:overscroll-contain md:pr-1"
            >
              <h2
                id={`lane-${column}`}
                className={`sticky top-0 z-[1] flex items-center justify-between gap-2 border-b-[3px] bg-counter pt-1 pb-2 ${LANE_RULE[column]}`}
              >
                <StatusBadge status={column} />
                <span className="text-2xl font-bold text-muted">{inColumn.length}</span>
              </h2>
              {inColumn.map((ticket, index) => {
                const next = NEXT[ticket.prepStatus];
                // the lane is oldest first: only the ticket at the head gets the crema action
                const head = index === 0;
                return (
                  <article key={ticket.orderId} className="flex shrink-0 flex-col overflow-hidden rounded-2xl border border-line bg-white">
                    <div className={`h-2 ${STATUS_STRIP[ticket.prepStatus] ?? ""}`} />
                    <div className="flex flex-col gap-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-display text-4xl leading-none font-extrabold tracking-tight">№ {ticket.humanNo}</span>
                        <span className="sr-only">{t(ticket.prepStatus as "NEW")}</span>
                        <Age placedAt={ticket.placedAt} now={now} />
                      </div>
                      <ul className="flex flex-col">
                        {ticket.lines.map((l) => (
                          <li key={l.lineNo} className="rule-dashed py-2 break-words first:border-t-0 first:pt-0">
                            <span className="text-lg font-semibold">
                              {l.quantity} × {l.title}
                            </span>
                            {l.modifiers.length > 0 && (
                              <span className="block font-medium text-crema-dark">{l.modifiers.map((m) => m.title).join(", ")}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                      {next && (
                        <button
                          type="button"
                          aria-label={`${t(next.label)} № ${ticket.humanNo}`}
                          className={head ? "btn-go" : "btn-secondary min-h-12 text-base font-semibold"}
                          disabled={busy === ticket.orderId}
                          onClick={() => void advance(ticket)}
                        >
                          {t(next.label)}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
    </Shell>
  );
}
