import { Shell, type NavGroup } from "@arctic/ui/components.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { Compass, Hammer, Home, Inbox, UserRound, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import { EarningsPage } from "./pages/Earnings";
import { ExplorePage } from "./pages/Explore";
import { HomePage } from "./pages/Home";
import { JobPage } from "./pages/Job";
import { LoginPage } from "./pages/Login";
import { MyTasksPage } from "./pages/MyTasks";
import { ProfilePage } from "./pages/Profile";
import { SubmissionsPage } from "./pages/Submissions";
import { TaskPage } from "./pages/Task";
import { PublicFrame } from "./PublicFrame";
import { isSignedIn, useMe } from "./queries";

const NAV: NavGroup[] = [
  {
    label: "Work",
    items: [
      { to: "/home", label: "Home", icon: Home },
      { to: "/explore", label: "Explore jobs", icon: Compass },
      { to: "/tasks", label: "My tasks", icon: Hammer },
      { to: "/submissions", label: "Submissions", icon: Inbox }
    ]
  },
  { label: "Money", items: [{ to: "/earnings", label: "Earnings", icon: Wallet }] },
  { label: "Account", items: [{ to: "/profile", label: "Profile", icon: UserRound }] }
];

/** Signed-in frame: sidebar + user chip. Sends signed-out visitors to /login and back afterwards. */
function SignedIn({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  if (!isSignedIn()) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return (
    <Shell
      caption="Contributor"
      groups={NAV}
      user={{ name: me.data?.name ?? "…", meta: me.data?.phone ?? me.data?.email ?? "" }}
      onSignOut={() => {
        api.token.clear();
        qc.clear();
        nav("/explore");
      }}
    >
      {children}
    </Shell>
  );
}

/** Explore is public: signed-in people get the sidebar, visitors get the top bar. */
function Adaptive({ children }: { children: ReactNode }) {
  return isSignedIn() ? <SignedIn>{children}</SignedIn> : <PublicFrame>{children}</PublicFrame>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/explore" element={<Adaptive><ExplorePage /></Adaptive>} />
      <Route path="/explore/:jobId" element={<Adaptive><ExplorePage /></Adaptive>} />
      <Route path="/home" element={<SignedIn><HomePage /></SignedIn>} />
      <Route path="/jobs/:jobId" element={<SignedIn><JobPage /></SignedIn>} />
      <Route path="/tasks" element={<SignedIn><MyTasksPage /></SignedIn>} />
      <Route path="/tasks/:itemId" element={<SignedIn><TaskPage /></SignedIn>} />
      <Route path="/submissions" element={<SignedIn><SubmissionsPage /></SignedIn>} />
      <Route path="/earnings" element={<SignedIn><EarningsPage /></SignedIn>} />
      <Route path="/profile" element={<SignedIn><ProfilePage /></SignedIn>} />
      <Route path="*" element={<Navigate to={isSignedIn() ? "/home" : "/explore"} replace />} />
    </Routes>
  );
}
