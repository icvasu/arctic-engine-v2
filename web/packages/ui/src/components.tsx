// Shared building blocks for both apps. Keep this file to primitives; screens live in the apps.

import { LogOut, X, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { initials } from "./format";

export function BrandLockup({ caption }: { caption: string }) {
  return (
    <div className="st-brand">
      <img src="/logo.png" alt="" />
      <div>
        <div className="st-brand-name">Arctic Engine</div>
        <div className="st-brand-sub">{caption}</div>
      </div>
    </div>
  );
}

export interface NavGroup {
  label: string;
  items: { to: string; label: string; icon: LucideIcon; badge?: number }[];
}

/** Sidebar shell: brand, grouped nav, signed-in user chip. Same layout for contributor and console. */
export function Shell({
  caption,
  groups,
  user,
  onSignOut,
  children
}: {
  caption: string;
  groups: NavGroup[];
  user: { name: string; meta: string };
  onSignOut: () => void;
  children: ReactNode;
}) {
  return (
    <div className="st">
      <aside className="st-side">
        <BrandLockup caption={caption} />
        <nav className="st-nav" aria-label="Main">
          {groups.map((g) => (
            <div key={g.label}>
              <div className="st-nav-label">{g.label}</div>
              {g.items.map((n) => (
                <NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? "active" : "")}>
                  <n.icon size={17} strokeWidth={1.75} />
                  {n.label}
                  {n.badge ? <span className="st-badge accent">{n.badge}</span> : null}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="st-user">
          <span className="st-avatar">{initials(user.name)}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="st-user-name">{user.name}</div>
            <div className="st-user-meta">{user.meta}</div>
          </div>
          <button type="button" className="st-icon-btn" aria-label="Sign out" onClick={onSignOut}>
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      <main className="st-main">{children}</main>
    </div>
  );
}

export function PageHead({ eyebrow, title, sub, action }: { eyebrow?: string; title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="st-page-head">
      <div>
        {eyebrow && <div className="st-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {sub && <div className="st-sub">{sub}</div>}
      </div>
      {action}
    </div>
  );
}

export function Stat({ icon: Icon, label, value, foot }: { icon?: LucideIcon; label: string; value: ReactNode; foot?: ReactNode }) {
  return (
    <div className="st-card st-stat">
      {Icon && (
        <div className="st-stat-icon">
          <Icon size={16} strokeWidth={1.75} />
        </div>
      )}
      <div className="st-stat-label">{label}</div>
      <div className="st-stat-num">{value}</div>
      {foot && <div className="st-stat-foot">{foot}</div>}
    </div>
  );
}

/**
 * A labelled control. The <label> wraps the control so the two are linked for screen readers and clicks.
 * Use `group` for a set of controls (chips, radios): it renders a fieldset with a legend instead.
 */
export function Field({ label, hint, group, children }: { label: string; hint?: string; group?: boolean; children: ReactNode }) {
  const help = hint && <span className="st-small st-muted" style={{ display: "block", marginTop: 4 }}>{hint}</span>;
  return group ? (
    <fieldset className="st-field" style={{ border: 0, padding: 0, minWidth: 0 }}>
      <legend className="st-label" style={{ padding: 0 }}>
        {label}
      </legend>
      {children}
      {help}
    </fieldset>
  ) : (
    <label className="st-field" style={{ display: "block" }}>
      <span className="st-label">{label}</span>
      {children}
      {help}
    </label>
  );
}

export function Empty({ title, text, action }: { title?: string; text: string; action?: ReactNode }) {
  return (
    <div className="st-card st-card-pad" style={{ textAlign: "center", padding: 48 }}>
      {title && <h3 style={{ marginBottom: 6 }}>{title}</h3>}
      <div className="st-muted">{text}</div>
      {action && <div style={{ marginTop: 16 }}>{action}</div>}
    </div>
  );
}

export function Skeleton({ h = 18, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="st-skeleton" style={{ height: h, width: w }} />;
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="st-card st-card-pad st-stack" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} w={`${90 - i * 12}%`} />
      ))}
    </div>
  );
}

export function Modal({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  return (
    <div className="st-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="st-modal" role="dialog" aria-modal="true" aria-label={title} style={wide ? undefined : { width: "min(520px, 100%)" }}>
        <div className="st-modal-head st-row-between">
          <h2>{title}</h2>
          <button type="button" className="st-icon-btn" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className="st-switch" onClick={() => onChange(!on)} />;
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="st-seg">
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** "Load more" footer for cursor-paginated tables. */
export function MoreFooter({ shown, hasMore, loading, onMore }: { shown: number; hasMore: boolean; loading: boolean; onMore: () => void }) {
  return (
    <div className="st-table-foot">
      <span>{shown} shown</span>
      {hasMore && (
        <button type="button" className="st-btn st-btn-sm" disabled={loading} onClick={onMore}>
          {loading ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}

export const STATUS_TONE: Record<string, string> = {
  draft: "",
  live: "green",
  paused: "amber",
  closed: "",
  pending: "amber",
  approved: "blue",
  paid: "green",
  failed: "red",
  accepted: "green",
  rejected: "red",
  rework: "amber",
  submitted: "blue",
  active: "green",
  offered: "accent",
  assessment: "blue",
  assessment_review: "amber",
  removed: "red"
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <span className={`st-badge ${STATUS_TONE[status] ?? ""}`}>{label ?? status.replace(/_/g, " ")}</span>;
}
