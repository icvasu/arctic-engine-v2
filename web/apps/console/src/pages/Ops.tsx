import { Field, Loading, Modal, MoreFooter, PageHead, Seg, Stat, StatusBadge } from "@arctic/ui/components.tsx";
import { dateTime, duration, rupees } from "@arctic/ui/format.ts";
import { ROLE_LABEL, type LedgerPage, type LedgerStatus, type Role } from "@arctic/ui/model.ts";
import { Banknote, BriefcaseBusiness, CheckCheck, Clock, Inbox, UserPlus, Users, Wallet } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { keys, useAction, useOverview, usePaged } from "../queries";

export function OverviewPage() {
  const o = useOverview();
  const events = usePaged(keys.events({}), (cursor) => api.events({ cursor }));
  return (
    <>
      <PageHead eyebrow="Overview" title="Today across all projects" sub="Every number here comes from the same queries the detail pages use." />
      {o.isPending ? (
        <Loading rows={2} />
      ) : (
        o.data && (
          <div className="st-grid st-grid-4" style={{ marginBottom: 16 }}>
            <Stat icon={BriefcaseBusiness} label="Live jobs" value={o.data.live_jobs} />
            <Stat icon={Users} label="Active contributors" value={o.data.active_contributors} />
            <Stat icon={Inbox} label="Waiting for review" value={o.data.qc_pending} foot={`oldest ${duration(o.data.qc_oldest_age_s)} · median ${duration(o.data.qc_p50_wait_s)}`} />
            <Stat icon={Wallet} label="Paid out" value={rupees(o.data.paid_paise)} foot={`${rupees(o.data.approved_paise)} approved, not yet paid`} />
          </div>
        )
      )}
      <div className="st-card">
        <div className="st-card-pad" style={{ paddingBottom: 4 }}>
          <h3>Activity</h3>
        </div>
        <table className="st-table">
          <tbody>
            {events.items.map((e) => (
              <tr key={e.id}>
                <td className="st-muted st-small" style={{ width: 150 }}>
                  {dateTime(e.created_at)}
                </td>
                <td className="st-mono">{e.type}</td>
                <td>{e.actor_name ?? "system"}</td>
                <td className="st-small st-muted">{e.ref.collection}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {events.isPending && <Loading rows={3} />}
        <MoreFooter shown={events.items.length} hasMore={Boolean(events.hasNextPage)} loading={events.isFetchingNextPage} onMore={events.more} />
      </div>
    </>
  );
}

export function PayoutsPage({ role }: { role: Role }) {
  const [status, setStatus] = useState<LedgerStatus>("approved");
  const list = usePaged(keys.ledger({ status }), (cursor) => api.ledger({ status, cursor }));
  const totals = (list.first as LedgerPage | undefined)?.totals;
  const ids = list.items.map((l) => l.id);
  const approve = useAction(() => api.approve(ids), { invalidate: [["ledger"], keys.overview], success: (r) => `${r.moved.length} approved` });
  const pay = useAction(() => api.pay(ids), {
    invalidate: [["ledger"], keys.overview],
    success: (r) => `${r.moved.length} payouts sent to the payout provider`
  });

  return (
    <>
      <PageHead
        eyebrow="Finance"
        title="Payouts"
        sub="One money row per accepted task, created by the system and never edited. Managers approve; admins pay in a batch to UPI."
        action={
          status === "pending" ? (
            <button type="button" className="st-btn st-btn-primary" disabled={!ids.length || approve.isPending} onClick={() => approve.mutate(undefined)}>
              <CheckCheck size={15} /> Approve {ids.length} shown
            </button>
          ) : status === "approved" && role === "admin" ? (
            <button type="button" className="st-btn st-btn-primary" disabled={!ids.length || pay.isPending} onClick={() => pay.mutate(undefined)}>
              <Banknote size={15} /> Pay {ids.length} shown
            </button>
          ) : null
        }
      />
      {totals && (
        <div className="st-grid st-grid-4" style={{ marginBottom: 16 }}>
          <Stat icon={Clock} label="Pending approval" value={rupees(totals.pending)} />
          <Stat icon={CheckCheck} label="Approved" value={rupees(totals.approved)} />
          <Stat icon={Banknote} label="Paid" value={rupees(totals.paid)} />
          <Stat icon={Wallet} label="Failed" value={rupees(totals.failed)} foot="retried by approving again" />
        </div>
      )}
      <div style={{ marginBottom: 12 }}>
        <Seg<LedgerStatus>
          value={status}
          options={[
            ["pending", "Pending"],
            ["approved", "Approved"],
            ["paid", "Paid"],
            ["failed", "Failed"]
          ]}
          onChange={setStatus}
        />
      </div>
      <div className="st-card">
        <table className="st-table">
          <thead>
            <tr>
              <th>Contributor</th>
              <th>Job</th>
              <th style={{ textAlign: "right" }}>Units</th>
              <th style={{ textAlign: "right" }}>Amount</th>
              <th>Created</th>
              <th>Payout ref</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((l) => (
              <tr key={l.id}>
                <td style={{ fontWeight: 500 }}>{l.user_name}</td>
                <td>{l.job_title}</td>
                <td style={{ textAlign: "right" }} className="st-mono">
                  {l.units}
                </td>
                <td style={{ textAlign: "right" }} className="st-mono">
                  {rupees(l.amount_paise)}
                </td>
                <td className="st-muted">{dateTime(l.created_at)}</td>
                <td className="st-mono st-muted">{l.payout_ref ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.isPending ? <Loading rows={3} /> : list.items.length === 0 && <div className="st-card-pad st-muted" style={{ textAlign: "center" }}>Nothing {status}.</div>}
        <MoreFooter shown={list.items.length} hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onMore={list.more} />
      </div>
    </>
  );
}

const STAFF_ROLES: Role[] = ["admin", "manager", "qc", "reviewer"];

export function PeoplePage() {
  const [role, setRole] = useState<Role | "">("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const list = usePaged(keys.users({ role, q }), (cursor) => api.users({ role: role || undefined, q, cursor }));
  const patch = useAction(({ id, status }: { id: string; status: "active" | "blocked" }) => api.patchUser(id, { status }), {
    invalidate: [["users"]],
    success: (u) => `${u.name} ${u.status === "blocked" ? "blocked" : "re-activated"}`
  });

  return (
    <>
      <PageHead
        eyebrow="System"
        title="People"
        sub="Five fixed roles. Staff see projects through memberships; contributors reach jobs through their applications."
        action={
          <button type="button" className="st-btn st-btn-primary" onClick={() => setOpen(true)}>
            <UserPlus size={15} /> Add staff
          </button>
        }
      />
      <div className="st-row" style={{ marginBottom: 12, flexWrap: "wrap" }}>
        <input className="st-input" style={{ maxWidth: 300 }} placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="st-select" style={{ width: 200 }} value={role} onChange={(e) => setRole(e.target.value as Role | "")} aria-label="Role">
          <option value="">All roles</option>
          {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
      </div>
      <div className="st-card">
        <table className="st-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Languages</th>
              <th>Trust</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.items.map((u) => (
              <tr key={u.id}>
                <td>
                  <b style={{ fontWeight: 600 }}>{u.name}</b>
                  <div className="st-small st-muted">{u.email ?? u.phone}</div>
                </td>
                <td>
                  <span className="st-badge">{ROLE_LABEL[u.role]}</span>
                </td>
                <td className="st-small">{u.languages.join(", ") || "—"}</td>
                <td className="st-mono">{u.role === "contributor" ? u.trust : "—"}</td>
                <td>
                  <StatusBadge status={u.status === "active" ? "active" : u.status === "blocked" ? "rejected" : "pending"} label={u.status} />
                </td>
                <td style={{ textAlign: "right" }}>
                  <button
                    type="button"
                    className="st-btn st-btn-sm"
                    disabled={patch.isPending}
                    onClick={() => patch.mutate({ id: u.id, status: u.status === "blocked" ? "active" : "blocked" })}
                  >
                    {u.status === "blocked" ? "Unblock" : "Block"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.isPending && <Loading rows={3} />}
        <MoreFooter shown={list.items.length} hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onMore={list.more} />
      </div>
      {open && <AddStaff onClose={() => setOpen(false)} />}
    </>
  );
}

function AddStaff({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState({ name: "", email: "", role: "qc" as Role, password: "" });
  const create = useAction(api.createUser, { invalidate: [["users"]], success: (u) => `${u.name} added as ${ROLE_LABEL[u.role]}` });
  return (
    <Modal title="Add a staff account" onClose={onClose}>
      <div className="st-modal-body">
        <Field label="Name">
          <input className="st-input" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
        <Field label="Work email">
          <input className="st-input" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
        </Field>
        <Field label="Role">
          <select className="st-select" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Role })}>
            {STAFF_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Temporary password" hint="At least 8 characters. They can change it after signing in.">
          <input className="st-input" type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />
        </Field>
      </div>
      <div className="st-modal-foot">
        <button type="button" className="st-btn st-btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="st-btn st-btn-primary"
          disabled={!v.name || !v.email || v.password.length < 8 || create.isPending}
          onClick={() => create.mutate(v, { onSuccess: onClose })}
        >
          Add account
        </button>
      </div>
    </Modal>
  );
}

export function AuditPage() {
  const [refId, setRefId] = useState("");
  const list = usePaged(keys.events({ refId }), (cursor) => api.events({ ref_id: refId || undefined, cursor }));
  return (
    <>
      <PageHead eyebrow="System" title="Audit trail" sub="Every change, who made it and when. Paste any id (job, item, attempt, payout) to see its full history." />
      <input className="st-input st-mono" style={{ maxWidth: 420, marginBottom: 12 }} placeholder="Filter by id, e.g. att_01J…" value={refId} onChange={(e) => setRefId(e.target.value.trim())} />
      <div className="st-card">
        <table className="st-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Event</th>
              <th>Who</th>
              <th>Ref</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((e) => (
              <tr key={e.id}>
                <td className="st-muted st-small">{dateTime(e.created_at)}</td>
                <td className="st-mono">{e.type}</td>
                <td>{e.actor_name ?? "system"}</td>
                <td className="st-mono st-small">
                  <button type="button" className="st-btn st-btn-ghost st-btn-sm st-mono" onClick={() => setRefId(e.ref.id)}>
                    {e.ref.id}
                  </button>
                </td>
                <td className="st-mono st-small st-muted" style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {Object.keys(e.data).length ? JSON.stringify(e.data) : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.isPending && <Loading rows={3} />}
        <MoreFooter shown={list.items.length} hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onMore={list.more} />
      </div>
      <p className="st-small st-muted">
        Looking for a job's history? Open it from <Link to="/projects">Projects</Link> and paste its id here.
      </p>
    </>
  );
}
