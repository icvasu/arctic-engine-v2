import { Empty, Loading, PageHead } from "@arctic/ui/components.tsx";
import { errorMessage } from "@arctic/ui/http.ts";
import type { JobCard } from "@arctic/ui/model.ts";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { fetchers } from "../api";
import { categoryName, JobFacts } from "./Explore";
import { useMyAttempts, useMyJobs } from "../queries";

/** Jobs I can work on right now, with rework items listed first. */
export function MyTasksPage() {
  const jobs = useMyJobs();
  const attempts = useMyAttempts();
  const rework = (attempts.data?.pages.flatMap((p) => p.items) ?? []).filter((a) => a.attempt.state === "rework" && a.attempt.work_item_id);
  const active = (jobs.data ?? []).filter((c) => c.enrollment?.stage === "active");

  if (jobs.isPending) return <Loading rows={5} />;
  return (
    <>
      <PageHead eyebrow="Work" title="My tasks" sub="Pick up where you left off, or start the next task in any active job." />
      {rework.length > 0 && (
        <section style={{ marginBottom: 24 }}>
          <div className="st-eyebrow">Sent back for a fix</div>
          <div className="st-card">
            <table className="st-table">
              <tbody>
                {rework.map((r) => (
                  <tr key={r.attempt.id}>
                    <td>
                      <b>{r.job_title}</b>
                      <div className="st-small st-muted">{[...(r.last_review?.reasons ?? []), r.last_review?.comment].filter(Boolean).join(" · ") || "See QC notes"}</div>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Link className="st-btn st-btn-sm st-btn-primary" to={`/tasks/${r.attempt.work_item_id}`}>
                        Fix
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {active.length === 0 ? (
        <Empty title="No active jobs yet" text="Pass a job's test and accept the offer to start earning." action={<Link className="st-btn st-btn-primary" to="/explore">Explore jobs</Link>} />
      ) : (
        <div className="st-grid st-grid-2">
          {active.map((c) => (
            <ActiveTile key={c.job.id} job={c.job} />
          ))}
        </div>
      )}
    </>
  );
}

function ActiveTile({ job }: { job: JobCard }) {
  const nav = useNavigate();
  const claim = useMutation({
    mutationFn: () => fetchers.claim(job.id),
    onSuccess: (item) => (item ? nav(`/tasks/${item.id}`) : toast("No tasks left right now", { description: "New items arrive regularly." })),
    onError: (e) => toast.error(errorMessage(e).title, { description: errorMessage(e).description })
  });
  return (
    <div className="st-card st-job-card">
      <span className="st-eyebrow" style={{ margin: 0 }}>
        {categoryName(job.category)}
      </span>
      <h3>{job.title}</h3>
      <JobFacts job={job} />
      <button type="button" className="st-btn st-btn-primary" style={{ alignSelf: "flex-start", marginTop: 6 }} disabled={claim.isPending} onClick={() => claim.mutate()}>
        {claim.isPending ? "Finding…" : "Start next task"} <ArrowRight size={15} />
      </button>
    </div>
  );
}
