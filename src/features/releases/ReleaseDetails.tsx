import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Badge, ExternalLink, PlanBadge, ReadinessProgress } from '../../components/ReleaseWidgets';
import { CiRunDetails, SourceError, WorkerCard } from '../../components/Sources';
import type { ObservedDeployment } from '../../services/demoWorker';
import { ciWorkflowUrl, commitUrl, fetchCiRun, fetchTagCommit, releaseWorkflowUrl, tagUrl, type GitHubRun } from '../../services/github';
import { useRequest, type RequestState } from '../../services/useRequest';
import { checklistItems, completedChecks, formatPlannedDate, strategyLabels, type ChecklistKey, type ReleasePlan } from './releasePlan';

type TagCi = { commit: string | null; run: GitHubRun | null; error?: string };

async function fetchTagCi(tag: string, signal: AbortSignal): Promise<TagCi> {
  const commit = await fetchTagCommit(tag, signal);
  if (!commit) return { commit: null, run: null };
  try {
    return { commit, run: await fetchCiRun(signal, commit) };
  } catch (error) {
    return { commit, run: null, error: error instanceof Error ? error.message : 'CI-Läufe konnten nicht geladen werden.' };
  }
}

export function ReleaseDetails({ plan, worker, revision, onChecklistChange, onDelete }: {
  plan: ReleasePlan;
  worker: RequestState<ObservedDeployment>;
  revision: number;
  onChecklistChange: (id: string, key: ChecklistKey, checked: boolean) => string | null;
  onDelete: (id: string) => string | null;
}) {
  const navigate = useNavigate();
  const [storageError, setStorageError] = useState<string | null>(null);
  const load = useCallback((signal: AbortSignal) => fetchTagCi(plan.gitTag, signal), [plan.gitTag]);
  const ci = useRequest(load, revision);
  const ciData = ci.kind === 'ready' ? ci.data : null;
  const complete = completedChecks(plan.checklist);
  const openChecks = checklistItems.length - complete;
  const archive = plan.planStatus === 'archived';

  function deletePlan() {
    if (!window.confirm('Release-Plan ' + plan.gitTag + ' dauerhaft löschen?')) return;
    const error = onDelete(plan.id);
    if (error) setStorageError(error);
    else navigate('/');
  }

  return (
    <>
      <Link className="back-link" to="/"><span aria-hidden="true">←</span> Alle Releases</Link>
      <div className="page-heading">
        <div>
          <div className="flex flex-wrap items-center gap-3"><h1>{plan.gitTag}</h1><PlanBadge status={plan.planStatus} /></div>
          <p>{plan.projectName} <span aria-hidden="true">·</span> Geplant für <time dateTime={plan.plannedAt}>{formatPlannedDate(plan.plannedAt)}</time></p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="button button-delete" type="button" onClick={deletePlan}>Löschen</button>
          <Link className="button button-primary" to={'/releases/' + encodeURIComponent(plan.id) + '/edit'}>Bearbeiten</Link>
        </div>
      </div>
      {storageError && <p className="storage-notice" role="alert">{storageError}</p>}
      <div className="detail-layout">
        <div className="source-stack">
          <section className="panel details-panel">
            <h2>Release-Checkliste</h2>
            <p className="section-description" aria-live="polite">
              {archive ? 'Der Plan ist archiviert.' : openChecks === 0
                ? 'Alle Prüfpunkte sind erfüllt.'
                : openChecks === 1 ? 'Ein Prüfpunkt ist noch offen.' : openChecks + ' Prüfpunkte sind noch offen.'}
            </p>
            <ReadinessProgress completed={complete} />
            <div className="checklist">
              {checklistItems.map(item => (
                <label key={item.key} className="checklist-item">
                  <input type="checkbox" checked={plan.checklist[item.key]} disabled={archive}
                    onChange={event => setStorageError(onChecklistChange(plan.id, item.key, event.target.checked))} />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </section>
          <section className="panel details-panel">
            <h2>Beschreibung</h2>
            <p className="description">{plan.description}</p>
            <h3>Änderungen</h3>
            {plan.changeNotes.length > 0
              ? <ul className="change-notes">{plan.changeNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>
              : <p className="section-description">Keine Änderungen erfasst.</p>}
          </section>
          <section className="panel details-panel">
            <h2>Rollback-Plan</h2>
            <dl className="fact-list">
              <div><dt>Stabiler Git-Tag</dt><dd>{plan.rollbackGitTag
                ? <ExternalLink href={tagUrl(plan.rollbackGitTag)}><code>{plan.rollbackGitTag}</code></ExternalLink>
                : 'Offen'}</dd></div>
              <div><dt>Cloudflare-Version-ID</dt><dd>{plan.rollbackCloudflareVersionId
                ? <code>{plan.rollbackCloudflareVersionId}</code>
                : 'Offen'}</dd></div>
            </dl>
            <p className="section-description">Wähle bei Bedarf im Cloudflare-Deployment die stabile Worker-Version für den Rollback.</p>
            <ExternalLink href="https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/">Rollback-Anleitung</ExternalLink>
          </section>
        </div>
        <div className="source-stack">
          <section className="panel details-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>Deployment</h2><Badge>Geplant</Badge>
            </div>
            <dl className="fact-list">
              <div><dt>Strategie</dt><dd>{strategyLabels[plan.strategy]}</dd></div>
            </dl>
            {plan.strategy === 'rolling' && <p className="section-description">Rolling ist als Simulation vorgesehen.</p>}
            {plan.strategy === 'blue-green' && <p className="section-description">Blue-Green ist als Konzept vorgesehen.</p>}
            <ExternalLink href={releaseWorkflowUrl}>Manueller Release-Workflow</ExternalLink>
          </section>
          <WorkerCard request={worker} planned={{ tag: plan.gitTag, sha: ciData?.commit ?? null }} />
          <section className="panel source-panel" aria-label="GitHub CI zum Release">
            <div className="panel-heading">
              <div><h2>GitHub CI</h2><p>Prüfung für den Commit des Git-Tags</p></div>
              <ExternalLink href={ciWorkflowUrl}>Workflow</ExternalLink>
            </div>
            <div className="tag-links">
              <ExternalLink href={tagUrl(plan.gitTag)}>Git-Tag {plan.gitTag}</ExternalLink>
              {ciData?.commit && !ciData.run && <ExternalLink href={commitUrl(ciData.commit)}><code>{ciData.commit.slice(0, 12)}</code></ExternalLink>}
            </div>
            {ci.kind === 'loading' && <p className="source-message" role="status">Git-Tag und CI-Lauf werden geprüft …</p>}
            {ci.kind === 'error' && <SourceError message={ci.message} />}
            {ciData && (
              ciData.error ? <SourceError message={ciData.error} />
                : ciData.run ? <CiRunDetails run={ciData.run} />
                  : <p className="source-message">{ciData.commit
                    ? 'Für diesen Commit wurde kein CI-Lauf gefunden.'
                    : 'Dieser Git-Tag ist im Demo-Repository noch nicht vorhanden.'}</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
