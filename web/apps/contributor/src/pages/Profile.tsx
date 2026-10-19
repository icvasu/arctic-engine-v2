import { Field, Loading, PageHead } from "@arctic/ui/components.tsx";
import { errorMessage } from "@arctic/ui/http.ts";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useLanguages, useMe, useUpdateMe } from "../queries";

const UPI_RE = /^[\w.-]{2,256}@[a-zA-Z]{2,64}$/;

export function ProfilePage() {
  const me = useMe();
  const langs = useLanguages();
  const update = useUpdateMe();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [upi, setUpi] = useState("");
  const [languages, setLanguages] = useState<string[]>([]);
  const [dialects, setDialects] = useState<string[]>([]);
  const [dialect, setDialect] = useState("");

  useEffect(() => {
    if (!me.data) return;
    setName(me.data.name);
    setEmail(me.data.email ?? "");
    setUpi(me.data.upi_id ?? "");
    setLanguages(me.data.languages);
    setDialects(me.data.dialects);
  }, [me.data]);

  if (me.isPending || !me.data) return <Loading rows={6} />;
  const upiOk = upi === "" || UPI_RE.test(upi.trim());

  const save = () =>
    update.mutate(
      { name: name.trim(), email: email.trim() || undefined, languages, dialects, upi_id: upi.trim() || undefined },
      {
        onSuccess: () => toast.success("Profile saved"),
        onError: (e) => toast.error(errorMessage(e).title, { description: errorMessage(e).description })
      }
    );

  return (
    <div style={{ maxWidth: 720 }}>
      <PageHead eyebrow="Account" title="Profile" sub="We use this to match you to jobs and to prefill applications, so you only type it once." />
      <div className="st-card st-card-pad" style={{ marginBottom: 16 }}>
        <h3 style={{ marginBottom: 14 }}>About you</h3>
        <Field label="Full name">
          <input className="st-input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="st-grid st-grid-2" style={{ gap: 12 }}>
          <Field label="Phone" hint="Used to sign in. Contact support to change it.">
            <input className="st-input" value={me.data.phone ?? "—"} disabled />
          </Field>
          <Field label="Email">
            <input className="st-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
      </div>

      <div className="st-card st-card-pad" style={{ marginBottom: 16 }}>
        <h3 style={{ marginBottom: 4 }}>Languages</h3>
        <div className="st-small st-muted" style={{ marginBottom: 12 }}>
          Every language you add opens more jobs.
        </div>
        <div className="st-row" style={{ flexWrap: "wrap", gap: 6 }}>
          {Object.entries(langs.data ?? {})
            .sort((a, b) => a[1].localeCompare(b[1]))
            .map(([code, label]) => {
              const on = languages.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  className={`st-badge${on ? " solid" : ""}`}
                  style={{ cursor: "pointer", textTransform: "none", letterSpacing: 0, fontSize: 13, padding: "4px 12px" }}
                  aria-pressed={on}
                  onClick={() => setLanguages(on ? languages.filter((l) => l !== code) : [...languages, code])}
                >
                  {on && <Check size={12} />} {label}
                </button>
              );
            })}
        </div>
        <Field label="Dialects or regional variants" hint="For example: Bhojpuri-influenced Hindi, Madurai Tamil.">
          <form
            className="st-row"
            onSubmit={(e) => {
              e.preventDefault();
              const d = dialect.trim();
              if (d && !dialects.includes(d)) setDialects([...dialects, d]);
              setDialect("");
            }}
          >
            <input className="st-input" value={dialect} onChange={(e) => setDialect(e.target.value)} placeholder="Add a dialect" />
            <button className="st-btn">Add</button>
          </form>
        </Field>
        {dialects.length > 0 && (
          <div className="st-row" style={{ flexWrap: "wrap", gap: 6, marginTop: -6 }}>
            {dialects.map((d) => (
              <span key={d} className="st-chip">
                {d}
                <button type="button" className="st-icon-btn" style={{ padding: 1 }} aria-label={`Remove ${d}`} onClick={() => setDialects(dialects.filter((x) => x !== d))}>
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="st-card st-card-pad" id="payout" style={{ marginBottom: 20 }}>
        <h3 style={{ marginBottom: 14 }}>Payouts</h3>
        <Field label="UPI ID" hint="Approved earnings are sent here.">
          <input className="st-input" placeholder="name@bank" value={upi} onChange={(e) => setUpi(e.target.value)} aria-invalid={!upiOk} />
        </Field>
        {!upiOk && (
          <div className="st-small" style={{ color: "var(--st-red)", marginTop: -8 }}>
            That doesn't look like a UPI ID (for example, priya@okaxis).
          </div>
        )}
      </div>

      <button type="button" className="st-btn st-btn-primary st-btn-lg" disabled={!name.trim() || !upiOk || update.isPending} onClick={save}>
        {update.isPending ? "Saving…" : "Save profile"}
      </button>
    </div>
  );
}
