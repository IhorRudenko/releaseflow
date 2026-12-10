import { Badge, ExternalLink } from './ReleaseWidgets';
import { ciWorkflowUrl, commitUrl, type GitHubRun } from '../services/github';
import { demoUrl, versionApiUrl, type ObservedDeployment } from '../services/demoWorker';
import type { RequestState } from '../services/useRequest';

const dateTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>;
}

export function SourceError({ message }: { message: string }) {
  return (
    <div className="source-error" role="status">
      <strong>Status momentan nicht verfügbar</strong>
      <p>{message}</p>
    </div>
  );
}

function RunBadge({ run }: { run: GitHubRun }) {
  if (run.status === 'in_progress') return <Badge tone="active">Läuft</Badge>;
  if (run.status !== 'completed') return <Badge tone="warning">Wartet</Badge>;
  switch (run.conclusion) {
    case 'success': return <Badge tone="good">Erfolgreich</Badge>;
    case 'failure': return <Badge tone="bad">Fehlgeschlagen</Badge>;
    case 'timed_out': return <Badge tone="bad">Zeitlimit erreicht</Badge>;
    case 'cancelled': return <Badge>Abgebrochen</Badge>;
    case 'skipped': return <Badge>Übersprungen</Badge>;
    case 'action_required': return <Badge tone="warning">Aktion erforderlich</Badge>;
    default: return <Badge>Abgeschlossen</Badge>;
  }
}

export function CiRunDetails({ run }: { run: GitHubRun }) {
  return (
    <div className="ci-run">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RunBadge run={run} />
        <ExternalLink href={run.htmlUrl}>Lauf #{run.id}</ExternalLink>
      </div>
      <p className="run-title">{run.title}</p>
      <dl className="fact-list">
        <div>
          <dt>Gestartet</dt>
          <dd><Timestamp value={run.createdAt} /></dd>
        </div>
        <div>
          <dt>Commit</dt>
          <dd><ExternalLink href={commitUrl(run.headSha)}><code>{run.headSha.slice(0, 12)}</code></ExternalLink></dd>
        </div>
      </dl>
    </div>
  );
}

export function LatestCiCard({ request }: { request: RequestState<GitHubRun | null> }) {
  return (
    <section className="panel source-panel" aria-label="GitHub Actions">
      <div className="panel-heading">
        <div className="flex items-center gap-3">
          <span className="source-mark source-mark-ci" aria-hidden="true">✓</span>
          <div><h2>GitHub Actions</h2><p>Letzter CI-Lauf</p></div>
        </div>
        <ExternalLink href={ciWorkflowUrl}>Workflow</ExternalLink>
      </div>
      {request.kind === 'loading' && <p className="source-message" role="status">CI-Status wird geladen …</p>}
      {request.kind === 'error' && <SourceError message={request.message} />}
      {request.kind === 'ready' && (request.data
        ? <CiRunDetails run={request.data} />
        : <p className="source-message">GitHub meldet noch keine CI-Läufe.</p>)}
    </section>
  );
}

export function WorkerCard({ request, planned }: {
  request: RequestState<ObservedDeployment>;
  planned?: { tag: string; sha: string | null };
}) {
  const observed = request.kind === 'ready' ? request.data : null;
  const observedThisRelease = observed && planned && observed.reportedVersion === planned.tag &&
    observed.reportedCommit && planned.sha?.startsWith(observed.reportedCommit);

  return (
    <section className="panel source-panel" aria-label="Demo-Worker">
      <div className="panel-heading">
        <div className="flex items-center gap-3">
          <span className="source-mark source-mark-worker" aria-hidden="true">◉</span>
          <div><h2>Demo-Worker</h2><p>Zuletzt ausgelieferte Version</p></div>
        </div>
        <ExternalLink href={demoUrl}>Demo öffnen</ExternalLink>
      </div>
      {request.kind === 'loading' && <p className="source-message" role="status">Worker-Version wird abgefragt …</p>}
      {request.kind === 'error' && <SourceError message={request.message} />}
      {observed && (
        <div className="worker-reading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="observed-version">{observed.reportedVersion}</p>
            <Badge tone="good">Live beobachtet</Badge>
          </div>
          <dl className="fact-list">
            <div>
              <dt>Commit</dt>
              <dd>{observed.reportedCommit
                ? <ExternalLink href={commitUrl(observed.reportedCommit)}><code>{observed.reportedCommit.slice(0, 12)}</code></ExternalLink>
                : 'Keine Commit-ID gemeldet'}</dd>
            </div>
            <div><dt>Letzte Abfrage</dt><dd><Timestamp value={observed.checkedAt} /></dd></div>
          </dl>
          {observedThisRelease && <p className="source-match">Tag und Commit stimmen mit diesem Release-Plan überein.</p>}
          <ExternalLink href={versionApiUrl}>Versions-API</ExternalLink>
        </div>
      )}
    </section>
  );
}
