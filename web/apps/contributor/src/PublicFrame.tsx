import { BrandLockup } from "@arctic/ui/components.tsx";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

/** Top bar for visitors who haven't signed in yet. */
export function PublicFrame({ children }: { children: ReactNode }) {
  const loc = useLocation();
  return (
    <div className="st-public">
      <header className="st-public-bar">
        <div className="st-public-inner">
          <Link to="/explore" style={{ textDecoration: "none", color: "inherit" }}>
            <BrandLockup caption="Paid AI data work" />
          </Link>
          <Link className="st-btn st-btn-primary st-btn-sm" to={`/login?next=${encodeURIComponent(loc.pathname)}`}>
            Sign in
          </Link>
        </div>
      </header>
      <main className="st-public-main">{children}</main>
    </div>
  );
}
