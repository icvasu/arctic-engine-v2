import { BrandLockup, Field } from "@arctic/ui/components.tsx";
import { errorMessage } from "@arctic/ui/http.ts";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { api, fetchers, type OtpTarget } from "../api";
import { keys } from "../queries";

const RESEND_AFTER_S = 30;

/** utm_* and apna_job_id from the landing URL, so we know which channel brought each person (audit A10). */
function sourceFrom(params: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  params.forEach((v, k) => {
    if (k.startsWith("utm_") || k === "apna_job_id") out[k] = v;
  });
  return out;
}

export function LoginPage() {
  const [params] = useSearchParams();
  const next = params.get("next") || "/home";
  const nav = useNavigate();
  const qc = useQueryClient();
  const [mode, setMode] = useState<"phone" | "email">("phone");
  const [handle, setHandle] = useState("");
  const [step, setStep] = useState<"handle" | "code">("handle");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  // Remember the landing source across the next-redirect, since the login URL may not carry it.
  useEffect(() => {
    const s = sourceFrom(params);
    if (Object.keys(s).length) sessionStorage.setItem("arctic.source", JSON.stringify(s));
  }, [params]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const target = (): OtpTarget => (mode === "phone" ? { phone: normalizePhone(handle) } : { email: handle.trim().toLowerCase() });
  const valid = mode === "phone" ? /^\+?[0-9]{10,15}$/.test(normalizePhone(handle)) : /^\S+@\S+\.\S+$/.test(handle.trim());

  async function requestCode() {
    setBusy(true);
    try {
      const r = await fetchers.otpRequest(target());
      setDevCode(r.dev_code ?? null);
      setStep("code");
      setWait(RESEND_AFTER_S);
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (e) {
      toast.error(errorMessage(e).title, { description: errorMessage(e).description });
    } finally {
      setBusy(false);
    }
  }

  async function verify(c = code) {
    if (c.length !== 6) return;
    setBusy(true);
    try {
      let source: Record<string, string> = {};
      try {
        source = JSON.parse(sessionStorage.getItem("arctic.source") ?? "{}") as Record<string, string>;
      } catch {
        /* no stored source */
      }
      const t = await fetchers.otpVerify({ ...target(), code: c, source });
      api.token.set(t.access_token);
      qc.clear();
      qc.setQueryData(keys.me, t.user);
      nav(next, { replace: true });
    } catch (e) {
      setCode("");
      toast.error(errorMessage(e).title, { description: errorMessage(e).description });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="st-auth">
      <div className="st-card st-auth-card">
        <BrandLockup caption="Contributor sign in" />
        {step === "handle" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) void requestCode();
            }}
          >
            <h2 style={{ marginBottom: 6 }}>Sign in or create an account</h2>
            <p className="st-muted st-small" style={{ marginTop: 0, marginBottom: 18 }}>
              We'll send you a 6-digit code. No password needed.
            </p>
            <div className="st-seg" style={{ marginBottom: 16 }}>
              <button type="button" aria-pressed={mode === "phone"} onClick={() => setMode("phone")}>
                Phone
              </button>
              <button type="button" aria-pressed={mode === "email"} onClick={() => setMode("email")}>
                Email
              </button>
            </div>
            <Field label={mode === "phone" ? "Mobile number" : "Email address"}>
              <input
                className="st-input"
                autoFocus
                inputMode={mode === "phone" ? "tel" : "email"}
                autoComplete={mode === "phone" ? "tel" : "email"}
                placeholder={mode === "phone" ? "98765 43210" : "you@example.com"}
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
              />
            </Field>
            <button className="st-btn st-btn-primary st-btn-lg" style={{ width: "100%" }} disabled={!valid || busy}>
              {busy ? "Sending…" : "Send code"} <ArrowRight size={16} />
            </button>
          </form>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
          >
            <button type="button" className="st-btn st-btn-ghost st-btn-sm" style={{ marginBottom: 12, paddingLeft: 0 }} onClick={() => setStep("handle")}>
              <ArrowLeft size={14} /> Change {mode === "phone" ? "number" : "email"}
            </button>
            <h2 style={{ marginBottom: 6 }}>Enter the code</h2>
            <p className="st-muted st-small" style={{ marginTop: 0, marginBottom: 18 }}>
              Sent to <b>{handle}</b>
            </p>
            <Field label="6-digit code">
              <input
                ref={codeRef}
                className="st-input st-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  const c = e.target.value.replace(/\D/g, "").slice(0, 6);
                  setCode(c);
                  if (c.length === 6) void verify(c);
                }}
              />
            </Field>
            {devCode && (
              <div className="st-small st-muted" style={{ marginTop: -8, marginBottom: 14 }}>
                Local demo: your code is <span className="st-mono">{devCode}</span>
              </div>
            )}
            <button className="st-btn st-btn-primary st-btn-lg" style={{ width: "100%" }} disabled={code.length !== 6 || busy}>
              {busy ? "Checking…" : "Continue"}
            </button>
            <div className="st-small st-muted" style={{ textAlign: "center", marginTop: 14 }}>
              {wait > 0 ? (
                `Resend code in ${wait}s`
              ) : (
                <button type="button" className="st-btn st-btn-ghost st-btn-sm" onClick={() => void requestCode()}>
                  Resend code
                </button>
              )}
            </div>
          </form>
        )}
        <div className="st-small st-muted" style={{ textAlign: "center", marginTop: 22 }}>
          <Link to="/explore">Browse jobs without signing in</Link>
        </div>
      </div>
    </div>
  );
}

/** "98765 43210" → "+919876543210"; already-international numbers are kept. */
function normalizePhone(raw: string): string {
  const d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return d;
  return d.length === 10 ? `+91${d}` : d;
}
