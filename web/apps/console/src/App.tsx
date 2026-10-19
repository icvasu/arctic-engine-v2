import { useQueryClient } from "@tanstack/react-query";
import { BrandLockup, Field, Loading, Shell, type NavGroup } from "@arctic/ui/components.tsx";
import { errorMessage } from "@arctic/ui/http.ts";
import { ROLE_LABEL, type Role } from "@arctic/ui/model.ts";
import { FolderKanban, LayoutDashboard, ScrollText, ShieldCheck, Users, Wallet } from "lucide-react";
import { useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { api, http } from "./api";
import { JobPage } from "./pages/Job";
import { AuditPage, OverviewPage, PayoutsPage, PeoplePage } from "./pages/Ops";
import { ProjectPage, ProjectsPage } from "./pages/Projects";
import { QcQueuePage, QcReviewPage } from "./pages/Qc";
import { keys, useMe, useOverview } from "./queries";

const STAFF: Role[] = ["admin", "manager", "qc", "reviewer"];
const HOME: Record<Role, string> = { admin: "/overview", manager: "/overview", qc: "/qc", reviewer: "/qc", contributor: "/admin/login" };

function navFor(role: Role, qcPending: number): NavGroup[] {
  const can = (...r: Role[]) => r.includes(role);
  const groups: NavGroup[] = [
    {
      label: "Work",
      items: [
        ...(can("admin", "manager") ? [{ to: "/overview", label: "Overview", icon: LayoutDashboard }] : []),
        ...(can("admin", "manager") ? [{ to: "/projects", label: "Projects", icon: FolderKanban }] : [])
      ]
    },
    { label: "Quality", items: [{ to: "/qc", label: "Review queue", icon: ShieldCheck, badge: qcPending }] },
    { label: "Finance", items: can("admin", "manager") ? [{ to: "/payouts", label: "Payouts", icon: Wallet }] : [] },
    {
      label: "System",
      items: [
        ...(can("admin") ? [{ to: "/people", label: "People", icon: Users }] : []),
        ...(can("admin", "manager") ? [{ to: "/audit", label: "Audit trail", icon: ScrollText }] : [])
      ]
    }
  ];
  return groups.filter((g) => g.items.length);
}

export function App() {
  const location = useLocation();
  if (location.pathname === "/admin/login") return <LoginPage />;
  return <Authed />;
}

function Authed() {
  const me = useMe();
  const overview = useOverview();
  const qc = useQueryClient();
  const nav = useNavigate();
  const location = useLocation();

  if (me.isPending) return <div style={{ padding: 40 }}><Loading /></div>;
  if (me.isError || !me.data) return <Navigate to={`/admin/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (!STAFF.includes(me.data.role)) {
    http.token.clear();
    return <Navigate to="/admin/login" replace />;
  }
  const role = me.data.role;
  const signOut = () => {
    http.token.clear();
    qc.clear();
    nav("/admin/login");
  };

  return (
    <Shell caption="Console" groups={navFor(role, overview.data?.qc_pending ?? 0)} user={{ name: me.data.name, meta: ROLE_LABEL[role] }} onSignOut={signOut}>
      <Routes>
        <Route index element={<Navigate to={HOME[role]} replace />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:projectId" element={<ProjectPage />} />
        <Route path="jobs/:jobId/:tab?" element={<JobPage />} />
        <Route path="qc" element={<QcQueuePage role={role} />} />
        <Route path="qc/:attemptId" element={<QcReviewPage role={role} />} />
        <Route path="payouts" element={<PayoutsPage role={role} />} />
        <Route path="people" element={<PeoplePage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="*" element={<Navigate to={HOME[role]} replace />} />
      </Routes>
    </Shell>
  );
}

const DEMO = [
  ["Aditi Rao", "Admin", "aditi@arctic.ai"],
  ["Rohan Mehta", "Project manager", "rohan@arctic.ai"],
  ["Meera Iyer", "QC (vendor)", "meera@vendor.qc"],
  ["Kabir Shah", "Reviewer", "kabir@arctic.ai"]
] as const;

function LoginPage() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    try {
      const t = await api.login(email.trim(), password);
      http.token.set(t.access_token);
      qc.setQueryData(keys.me, t.user);
      nav(params.get("next") || "/", { replace: true });
    } catch (err) {
      const m = errorMessage(err);
      toast.error(m.title, { description: m.description });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="st-auth">
      <div>
        <form className="st-card st-auth-card" onSubmit={signIn}>
          <BrandLockup caption="Console" />
          <h2 style={{ textAlign: "center", marginBottom: 4 }}>Sign in to the console</h2>
          <p className="st-muted st-small" style={{ textAlign: "center", marginTop: 0, marginBottom: 22 }}>
            For the Arctic team, QC partners and project managers.
          </p>
          <Field label="Work email">
            <input className="st-input" type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password">
            <input className="st-input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <button className="st-btn st-btn-primary st-btn-lg" style={{ width: "100%" }} disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <p className="st-small st-muted" style={{ textAlign: "center", marginBottom: 0 }}>
            Contributor? Sign in at the <a href="http://localhost:5183/login">contributor app</a>.
          </p>
        </form>
        {import.meta.env.DEV && (
          <div className="st-card st-card-pad" style={{ marginTop: 12, width: "min(420px, 100%)" }}>
            <div className="st-eyebrow">Local demo accounts · password arctic-demo-2026</div>
            {DEMO.map(([name, role, mail]) => (
              <button
                key={mail}
                type="button"
                className="st-opt"
                onClick={() => {
                  setEmail(mail);
                  setPassword("arctic-demo-2026");
                }}
              >
                <span style={{ flex: 1 }}>{name}</span>
                <span className="st-small st-muted">{role}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
