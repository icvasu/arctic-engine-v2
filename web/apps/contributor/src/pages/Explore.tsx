import { CATEGORIES } from "@arctic/ui/catalog.ts";
import { Empty, Loading, PageHead, StatusBadge } from "@arctic/ui/components.tsx";
import { humanize } from "@arctic/ui/format.ts";
import type { ExploreCard, JobCard } from "@arctic/ui/model.ts";
import { ArrowRight, Clock, IndianRupee, MapPin, Users, X } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { STAGE_COPY } from "../stage";
import { isSignedIn, useExplore, useExploreJob, useLanguageName, useLanguages } from "../queries";

export const categoryName = (id: string) => CATEGORIES.find((c) => c.id === id)?.name ?? humanize(id);

export function ExplorePage() {
  const { jobId } = useParams();
  const [params, setParams] = useSearchParams();
  const language = params.get("language") ?? "";
  const category = params.get("category") ?? "";
  const q = useExplore(language, category);
  const langs = useLanguages();
  const cards = q.data?.pages.flatMap((p) => p.items) ?? [];
  const setFilter = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHead
        eyebrow="Opportunities"
        title="Find paid AI data work"
        sub="Record, transcribe, label and review data in your language. Pick a job, pass a short test, and get paid to UPI for every accepted task."
      />
      <div className="st-row" style={{ flexWrap: "wrap", marginBottom: 20, gap: 12 }}>
        <select className="st-select" style={{ width: 220 }} aria-label="Language" value={language} onChange={(e) => setFilter("language", e.target.value)}>
          <option value="">All languages</option>
          {Object.entries(langs.data ?? {})
            .sort((a, b) => a[1].localeCompare(b[1]))
            .map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
        </select>
        <div className="st-seg" role="group" aria-label="Category">
          <button type="button" aria-pressed={!category} onClick={() => setFilter("category", "")}>
            All
          </button>
          {CATEGORIES.map((c) => (
            <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => setFilter("category", c.id)}>
              {c.name}
            </button>
          ))}
        </div>
      </div>

      <div className={jobId ? "st-split" : undefined}>
        <div style={jobId ? { minWidth: 0 } : undefined} className={jobId ? "st-hide-mobile" : undefined}>
          {q.isPending ? (
            <Loading rows={5} />
          ) : q.isError ? (
            <Empty title="Couldn't load jobs" text="Check your connection and try again." action={<button className="st-btn" onClick={() => void q.refetch()}>Retry</button>} />
          ) : cards.length === 0 ? (
            <Empty
              title="No open jobs match"
              text="Try another language or category. New jobs open every week."
              action={
                (language || category) && (
                  <button className="st-btn" onClick={() => setParams({}, { replace: true })}>
                    Clear filters
                  </button>
                )
              }
            />
          ) : (
            <div className={`st-grid ${jobId ? "st-grid-2" : "st-grid-3"}`}>
              {cards.map((c) => (
                <JobTile key={c.job.id} card={c} selected={c.job.id === jobId} search={params.toString()} />
              ))}
            </div>
          )}
          {q.hasNextPage && (
            <div style={{ textAlign: "center", marginTop: 20 }}>
              <button className="st-btn" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                {q.isFetchingNextPage ? "Loading…" : "Show more jobs"}
              </button>
            </div>
          )}
        </div>
        {jobId && <DetailPanel jobId={jobId} closeTo={`/explore${params.toString() ? `?${params}` : ""}`} />}
      </div>
    </>
  );
}

function JobTile({ card, selected, search }: { card: ExploreCard; selected: boolean; search: string }) {
  const j = card.job;
  return (
    <Link
      to={`/explore/${j.id}${search ? `?${search}` : ""}`}
      className="st-card st-job-card"
      style={selected ? { borderColor: "var(--st-accent)", boxShadow: "0 0 0 3px var(--st-tint)" } : undefined}
      aria-current={selected ? "true" : undefined}
    >
      <div className="st-row-between">
        <span className="st-eyebrow" style={{ margin: 0 }}>
          {categoryName(j.category)}
        </span>
        {card.enrollment && <StatusBadge status={card.enrollment.stage} label={STAGE_COPY[card.enrollment.stage]} />}
      </div>
      <h3 style={{ fontSize: 17 }}>{j.title}</h3>
      <div className="st-small st-muted" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
        {j.summary}
      </div>
      <JobFacts job={j} />
    </Link>
  );
}

export function JobFacts({ job }: { job: JobCard }) {
  return (
    <div className="st-row st-small" style={{ flexWrap: "wrap", gap: "6px 14px", marginTop: "auto", color: "var(--st-ink-2)" }}>
      <span className="st-row" style={{ gap: 4, fontWeight: 600, color: "var(--st-accent)" }}>
        <IndianRupee size={14} />
        {job.pay.label}
      </span>
      <span className="st-row" style={{ gap: 4 }}>
        <Clock size={14} />~{job.est_minutes} min per task
      </span>
      <span>{job.language_name}</span>
      {job.active_contributors > 0 && (
        <span className="st-row st-muted" style={{ gap: 4 }}>
          <Users size={14} />
          {job.active_contributors} working
        </span>
      )}
    </div>
  );
}

function DetailPanel({ jobId, closeTo }: { jobId: string; closeTo: string }) {
  const q = useExploreJob(jobId);
  const nav = useNavigate();
  const langName = useLanguageName();
  if (q.isPending) return <Loading rows={8} />;
  if (q.isError || !q.data) return <Empty title="Job not available" text="It may have closed. Pick another job from the list." />;
  const { job, enrollment } = q.data;
  const cta = !isSignedIn()
    ? { label: "Sign in to apply", to: `/login?next=${encodeURIComponent(`/jobs/${job.id}`)}` }
    : enrollment
      ? { label: enrollment.stage === "active" ? "Go to work" : "Continue", to: `/jobs/${job.id}` }
      : { label: "Apply now", to: `/jobs/${job.id}` };

  return (
    <aside className="st-card st-card-pad st-sticky" aria-label="Job details" style={{ maxHeight: "calc(100vh - 100px)", overflow: "auto" }}>
      <div className="st-row-between" style={{ alignItems: "flex-start" }}>
        <div>
          <div className="st-eyebrow">{categoryName(job.category)}</div>
          <h2>{job.title}</h2>
        </div>
        <button type="button" className="st-icon-btn" aria-label="Close details" onClick={() => nav(closeTo)}>
          <X size={18} />
        </button>
      </div>
      <div className="st-row st-small st-muted" style={{ gap: 6, margin: "8px 0 14px" }}>
        <MapPin size={14} />
        {[job.location, langName(job.language)].filter(Boolean).join(" · ")}
      </div>
      <JobFacts job={job} />
      <Link className="st-btn st-btn-primary st-btn-lg" style={{ width: "100%", margin: "18px 0" }} to={cta.to}>
        {cta.label} <ArrowRight size={16} />
      </Link>

      {job.overview.map((s) => (
        <section key={s.title} style={{ marginBottom: 16 }}>
          <h3 style={{ marginBottom: 4 }}>{s.title}</h3>
          <p className="st-small" style={{ margin: 0, whiteSpace: "pre-wrap", color: "var(--st-ink-2)" }}>
            {s.body}
          </p>
        </section>
      ))}
      {job.requirements.length > 0 && (
        <section style={{ marginBottom: 16 }}>
          <h3 style={{ marginBottom: 4 }}>You'll need</h3>
          <ul className="st-small" style={{ margin: 0, paddingLeft: 18, color: "var(--st-ink-2)" }}>
            {job.requirements.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      )}
      {job.steps_to_qualify.length > 0 && (
        <section>
          <h3 style={{ marginBottom: 8 }}>How to get started</h3>
          <ol className="st-stack" style={{ gap: 6, margin: 0, padding: 0, listStyle: "none" }}>
            {job.steps_to_qualify.map((s, i) => (
              <li key={s} className="st-row st-small">
                <span className="st-flow-num">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </section>
      )}
    </aside>
  );
}
