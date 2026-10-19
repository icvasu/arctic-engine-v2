import { Empty, Loading, PageHead, Stat, StatusBadge } from "@arctic/ui/components.tsx";
import { rupees } from "@arctic/ui/format.ts";
import type { ExploreCard } from "@arctic/ui/model.ts";
import { ArrowRight, Briefcase, ClipboardList, Clock, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import { categoryName, JobFacts } from "./Explore";
import { STAGE_COPY, STAGE_PRIORITY } from "../stage";
import { useEarnings, useMe, useMyAttempts, useMyJobs } from "../queries";

interface NextStep {
  title: string;
  text: string;
  cta: string;
  to: string;
}

/** The single most useful thing to do now, across every job (audit C7). */
function pickNextStep(jobs: ExploreCard[], reworkItemId: string | null, reworkCount: number): NextStep {
  if (reworkItemId)
    return {
      title: `${reworkCount} item${reworkCount > 1 ? "s" : ""} sent back for a fix`,
      text: "QC left notes on what to change. Fixing them quickly keeps your trust score high.",
      cta: "Fix now",
      to: `/tasks/${reworkItemId}`
    };
  const sorted = [...jobs].filter((j) => j.enrollment).sort((a, b) => STAGE_PRIORITY[a.enrollment!.stage] - STAGE_PRIORITY[b.enrollment!.stage]);
  const top = sorted[0];
  if (top?.enrollment?.stage === "offered")
    return { title: `You're in: ${top.job.title}`, text: "Accept the offer and add your UPI ID to start earning.", cta: "Review offer", to: `/jobs/${top.job.id}` };
  if (top?.enrollment?.stage === "assessment")
    return { title: `Finish the test for ${top.job.title}`, text: `About ${top.job.est_minutes} minutes. Your answers save as you go.`, cta: "Continue test", to: `/jobs/${top.job.id}` };
  if (top?.enrollment?.stage === "active")
    return { title: `Ready for the next task?`, text: `${top.job.title} · ${top.job.pay.label}`, cta: "Start next task", to: `/jobs/${top.job.id}` };
  if (top?.enrollment?.stage === "assessment_review")
    return { title: "Your test is being reviewed", text: "Meanwhile, apply to another job in your language.", cta: "Explore jobs", to: "/explore" };
  return { title: "Find your first job", text: "Pick a job in your language. Most take a 10-minute test to qualify.", cta: "Explore jobs", to: "/explore" };
}

export function HomePage() {
  const me = useMe();
  const jobs = useMyJobs();
  const attempts = useMyAttempts();
  const earnings = useEarnings();
  const firstPage = attempts.data?.pages[0]?.items ?? [];
  const rework = firstPage.filter((a) => a.attempt.state === "rework");
  const pending = firstPage.filter((a) => a.attempt.state === "submitted").length;
  const totals = earnings.data?.pages[0]?.totals;
  const list = jobs.data ?? [];

  if (jobs.isPending) return <Loading rows={6} />;
  const next = pickNextStep(list, rework[0]?.attempt.work_item_id ?? null, rework.length);
  const groups = (["active", "offered", "assessment", "assessment_review", "rejected"] as const)
    .map((stage) => ({ stage, items: list.filter((c) => c.enrollment?.stage === stage) }))
    .filter((g) => g.items.length);

  return (
    <>
      <PageHead eyebrow="Home" title={`Welcome back${me.data?.name ? `, ${me.data.name.split(" ")[0]}` : ""}`} />

      <div className="st-card st-card-pad st-next st-row-between" style={{ flexWrap: "wrap", marginBottom: 20 }}>
        <div>
          <div className="st-eyebrow">Next step</div>
          <h2>{next.title}</h2>
          <div className="st-muted" style={{ marginTop: 4 }}>
            {next.text}
          </div>
        </div>
        <Link className="st-btn st-btn-primary st-btn-lg" to={next.to}>
          {next.cta} <ArrowRight size={16} />
        </Link>
      </div>

      <div className="st-grid st-grid-4" style={{ marginBottom: 24 }}>
        <Stat icon={ClipboardList} label="Applications" value={list.length} />
        <Stat icon={Briefcase} label="Active jobs" value={list.filter((c) => c.enrollment?.stage === "active").length} />
        <Stat icon={Clock} label="Pending review" value={pending} />
        <Stat icon={Wallet} label="Earned" value={totals ? rupees(totals.total) : "—"} foot={totals ? `${rupees(totals.paid)} paid out` : undefined} />
      </div>

      {groups.length === 0 ? (
        <Empty title="No applications yet" text="Your jobs will show here once you apply." action={<Link className="st-btn st-btn-primary" to="/explore">Explore jobs</Link>} />
      ) : (
        groups.map((g) => (
          <section key={g.stage} style={{ marginBottom: 22 }}>
            <div className="st-eyebrow">{STAGE_COPY[g.stage]}</div>
            <div className="st-grid st-grid-2">
              {g.items.map((c) => (
                <Link key={c.job.id} to={`/jobs/${c.job.id}`} className="st-card st-job-card">
                  <div className="st-row-between">
                    <span className="st-eyebrow" style={{ margin: 0 }}>
                      {categoryName(c.job.category)}
                    </span>
                    <StatusBadge status={c.enrollment!.stage} label={STAGE_COPY[c.enrollment!.stage]} />
                  </div>
                  <h3>{c.job.title}</h3>
                  <JobFacts job={c.job} />
                </Link>
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}
