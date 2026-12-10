import { useCallback } from 'react';
import { Link } from 'react-router';
import { PlanBadge, ReadinessProgress } from '../../components/ReleaseWidgets';
import { LatestCiCard, WorkerCard } from '../../components/Sources';
import type { ObservedDeployment } from '../../services/demoWorker';
import { fetchTagCommit, type GitHubRun } from '../../services/github';
import { useRequest, type RequestState } from '../../services/useRequest';
import { completedChecks, formatReleaseDate, strategyLabels, type ReleasePlan } from './releasePlan';

function Metric({ label, value, icon, variant }: { label: string; value: number | string; icon: string; variant: string }) {
  return (
    <div className="metric panel">
      <span className={'metric-icon metric-' + variant} aria-hidden="true">{icon}</span>
      <div><p>{label}</p><strong>{value}</strong></div>
    </div>
  );
}

export function Dashboard({ plans, ci, worker, revision }: {
  plans: ReleasePlan[];
  ci: RequestState<GitHubRun | null>;
  worker: RequestState<ObservedDeployment>;
  revision: number;
}) {
  const observed = worker.kind === 'ready' ? worker.data : null;
  const observedTag = observed?.reportedCommit && plans.some(plan => plan.gitTag === observed.reportedVersion)
    ? observed.reportedVersion
    : null;
  const lookup = useCallback((signal: AbortSignal) => observedTag
    ? fetchTagCommit(observedTag, signal).then(sha => ({ tag: observedTag, sha }))
    : Promise.resolve(null), [observedTag]);
  const tagCommit = useRequest(lookup, revision);
  const confirmedLive = tagCommit.kind === 'ready' && tagCommit.data && tagCommit.data.tag === observedTag &&
    observed?.reportedCommit && tagCommit.data.sha?.startsWith(observed.reportedCommit);
  const liveCount = worker.kind !== 'ready' || (observedTag && tagCommit.kind !== 'ready')
    ? '—'
    : confirmedLive ? 1 : 0;
  const ordered = [...plans].sort((left, right) => left.plannedAt.localeCompare(right.plannedAt) ||
    (left.plannedTime?.local ?? '').localeCompare(right.plannedTime?.local ?? '') ||
    left.createdAt.localeCompare(right.createdAt));

  return (
    <>
      <div className="page-heading">
        <h1>Release-Übersicht</h1>
        <Link className="button button-primary" to="/releases/new"><span aria-hidden="true">＋</span> Neuen Release erstellen</Link>
      </div>
      <div className="metrics" aria-label="Release-Status">
        <Metric label="Entwürfe" value={plans.filter(plan => plan.planStatus === 'draft').length} icon="≡" variant="draft" />
        <Metric label="Bereit" value={plans.filter(plan => plan.planStatus === 'ready').length} icon="✓" variant="ready" />
        <Metric label="Live beobachtet" value={liveCount} icon="◉" variant="live" />
      </div>
      <div className="dashboard-layout">
        <section className="panel plans-panel" aria-label="Release-Pläne">
          <div className="panel-heading">
            <div><h2>Release-Pläne</h2><p>In diesem Browser gespeichert</p></div>
            <span className="counter" aria-label={plans.length + ' Pläne'}>{plans.length}</span>
          </div>
          {ordered.length === 0 ? (
            <div className="empty-state">
              <div className="empty-symbol" aria-hidden="true"><span /><span /><span /></div>
              <h3>Noch keine Release-Pläne</h3>
              <Link className="button button-secondary" to="/releases/new">Ersten Plan anlegen <span aria-hidden="true">→</span></Link>
            </div>
          ) : (
            <ul className="plan-list">
              {ordered.map(plan => (
                <li key={plan.id}>
                  <Link className="plan-row" to={'/releases/' + encodeURIComponent(plan.id)}>
                    <div className="plan-identity"><strong>{plan.gitTag}</strong><span>{plan.projectName}</span></div>
                    <div className="plan-timing">
                      <time dateTime={plan.plannedTime?.instant ?? plan.plannedAt}>{formatReleaseDate(plan)}</time>
                      <span>{strategyLabels[plan.strategy]}</span>
                    </div>
                    <div className="plan-readiness">
                      <PlanBadge status={plan.planStatus} />
                      <ReadinessProgress completed={completedChecks(plan.checklist)} />
                    </div>
                    <span className="plan-chevron" aria-hidden="true">›</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="source-stack">
          <WorkerCard request={worker} />
          <LatestCiCard request={ci} />
        </div>
      </div>
    </>
  );
}
