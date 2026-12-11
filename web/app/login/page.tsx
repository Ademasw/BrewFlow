"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Shell } from "@/components/Shell";
import { api, ApiError, NoResponseError, setCsrf, type LoginResponse } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { homeFor } from "@/lib/session";

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const [login, setLogin] = useState("");
  const [credential, setCredential] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // a fresh login (or staff switch) gets a new session and a new CSRF token
      setCsrf(null);
      const me = await api.post<LoginResponse>("/auth/login", { login, credential });
      setCsrf(me.csrf);
      setCredential("");
      router.replace(me.mustChangeCredential ? "/change-credential" : homeFor(me.role));
    } catch (err) {
      if (err instanceof ApiError && err.code === "TOO_MANY_ATTEMPTS") setError(t("locked"));
      else if (err instanceof NoResponseError) setError(t("offline"));
      else setError(t("wrongCredential"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell me={null} title={t("signIn")}>
      <div className="mx-auto mt-6 grid max-w-3xl overflow-hidden rounded-3xl border border-line bg-enamel md:mt-12 md:grid-cols-[1fr_1.1fr]">
        <div className="flex flex-col justify-between gap-6 bg-board p-8 text-white">
          <p className="font-display text-4xl leading-none font-extrabold tracking-tight md:text-5xl">
            Brew
            <br />
            Flow
          </p>
          <p className="max-w-[22ch] text-white/75">{t("loginTagline")}</p>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4 p-6 md:p-8">
          <h1 className="text-2xl font-bold">{t("signIn")}</h1>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t("login")}</span>
            <input
              className="field"
              autoComplete="username"
              autoCapitalize="none"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              required
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t("credential")}</span>
            <input
              className="field tracking-widest"
              type="password"
              autoComplete="current-password"
              value={credential}
              onChange={(e) => setCredential(e.target.value)}
              required
            />
          </label>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <button className="btn-primary mt-2" disabled={busy}>
            {t("signIn")}
          </button>
        </form>
      </div>
    </Shell>
  );
}
