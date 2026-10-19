import { Empty, Loading, MoreFooter, PageHead, Stat, StatusBadge } from "@arctic/ui/components.tsx";
import { rupees, shortDate } from "@arctic/ui/format.ts";
import { CircleCheck, Clock, Landmark, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import { useEarnings, useMe } from "../queries";

const STATUS_COPY = { pending: "Awaiting approval", approved: "Next payout", paid: "Paid", failed: "Payout failed" } as const;

export function EarningsPage() {
  const q = useEarnings();
  const me = useMe();
  const totals = q.data?.pages[0]?.totals;
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHead eyebrow="Money" title="Earnings" sub="You earn when QC accepts a task. Approved money is sent to your UPI in the next payout run." />

      <div className="st-card st-card-pad st-row-between" style={{ marginBottom: 20, flexWrap: "wrap" }}>
        <div className="st-row">
          <span className="st-stat-icon" style={{ margin: 0 }}>
            <Landmark size={16} />
          </span>
          <div>
            <div className="st-stat-label">Payout method</div>
            {me.data?.upi_id ? <b>{me.data.upi_id}</b> : <span style={{ color: "var(--st-amber)" }}>No UPI ID yet: payouts can't be sent</span>}
          </div>
        </div>
        <Link className={`st-btn${me.data?.upi_id ? "" : " st-btn-primary"}`} to="/profile#payout">
          {me.data?.upi_id ? "Change" : "Add UPI ID"}
        </Link>
      </div>

      <div className="st-grid st-grid-3" style={{ marginBottom: 20 }}>
        <Stat icon={Clock} label="Awaiting approval" value={totals ? rupees(totals.pending) : "—"} />
        <Stat icon={Wallet} label="Next payout" value={totals ? rupees(totals.approved) : "—"} />
        <Stat icon={CircleCheck} label="Paid to you" value={totals ? rupees(totals.paid) : "—"} />
      </div>

      {q.isPending ? (
        <Loading rows={5} />
      ) : rows.length === 0 ? (
        <Empty title="No earnings yet" text="Finish tasks in an active job. Each accepted task adds a row here." action={<Link className="st-btn st-btn-primary" to="/tasks">Go to my tasks</Link>} />
      ) : (
        <div className="st-card" style={{ overflowX: "auto" }}>
          <table className="st-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Job</th>
                <th style={{ textAlign: "right" }}>Units</th>
                <th style={{ textAlign: "right" }}>Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id}>
                  <td className="st-muted" style={{ whiteSpace: "nowrap" }}>
                    {shortDate(l.created_at)}
                  </td>
                  <td>{l.job_title ?? "—"}</td>
                  <td style={{ textAlign: "right" }} className="st-mono">
                    {l.units}
                  </td>
                  <td style={{ textAlign: "right", fontWeight: 600 }}>{rupees(l.amount_paise)}</td>
                  <td>
                    <StatusBadge status={l.status} label={STATUS_COPY[l.status]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <MoreFooter shown={rows.length} hasMore={Boolean(q.hasNextPage)} loading={q.isFetchingNextPage} onMore={() => void q.fetchNextPage()} />
        </div>
      )}
    </>
  );
}
