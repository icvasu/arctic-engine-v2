import { Empty, Loading, MoreFooter, PageHead, StatusBadge } from "@arctic/ui/components.tsx";
import { dateTime, duration } from "@arctic/ui/format.ts";
import type { AttemptState } from "@arctic/ui/model.ts";
import { Link } from "react-router-dom";
import { useMyAttempts } from "../queries";

const STATE_COPY: Partial<Record<AttemptState, string>> = {
  submitted: "In review",
  accepted: "Accepted",
  rejected: "Not accepted",
  rework: "Needs a fix",
  superseded: "Replaced by fix"
};

export function SubmissionsPage() {
  const q = useMyAttempts();
  const rows = (q.data?.pages.flatMap((p) => p.items) ?? []).filter((r) => r.attempt.state !== "draft");

  return (
    <>
      <PageHead eyebrow="Work" title="Submissions" sub="Everything you've handed in, and where it stands. We show the expected review time so you're never left guessing." />
      {q.isPending ? (
        <Loading rows={6} />
      ) : rows.length === 0 ? (
        <Empty title="Nothing submitted yet" text="Your tests and tasks will show here." action={<Link className="st-btn st-btn-primary" to="/tasks">Go to my tasks</Link>} />
      ) : (
        <div className="st-card" style={{ overflowX: "auto" }}>
          <table className="st-table">
            <thead>
              <tr>
                <th>Job</th>
                <th>Type</th>
                <th>Submitted</th>
                <th>Status</th>
                <th aria-label="Action" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ attempt: a, job_title, expected_review_minutes, last_review }) => (
                <tr key={a.id}>
                  <td>
                    <b>{job_title}</b>
                    {last_review && (a.state === "rework" || a.state === "rejected") && (
                      <div className="st-small st-muted">{[...last_review.reasons, last_review.comment].filter(Boolean).join(" · ")}</div>
                    )}
                  </td>
                  <td className="st-muted">{a.kind === "assessment" ? "Test" : "Task"}</td>
                  <td className="st-muted" style={{ whiteSpace: "nowrap" }}>
                    {dateTime(a.submitted_at)}
                  </td>
                  <td>
                    <StatusBadge status={a.state} label={STATE_COPY[a.state]} />
                    {a.state === "submitted" && expected_review_minutes != null && (
                      <div className="st-small st-muted" style={{ marginTop: 4 }}>
                        ~{duration(expected_review_minutes * 60)} to review
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {a.state === "rework" && a.work_item_id && (
                      <Link className="st-btn st-btn-sm st-btn-primary" to={`/tasks/${a.work_item_id}`}>
                        Fix
                      </Link>
                    )}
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
