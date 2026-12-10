import type { ReactNode } from 'react';
import { ExternalLink } from '../../components/ReleaseWidgets';
import { demoUrl } from '../../services/demoWorker';
import { repositoryUrl } from '../../services/github';
import type { ReleaseJob, ReleasePhase } from '../../services/releaseProtocol';
import { formatReleaseInstant } from './releasePlan';

export type ReleaseActivity = 'unlock' | 'refresh' | 'start' | 'schedule' | 'cancel' | 'close';

type Status = {
  title: string;
  detail?: ReactNode;
  tone: 'neutral' | 'active' | 'scheduled' | 'success' | 'error' | 'warning';
};

const activityLabels: Record<ReleaseActivity, string> = {
  unlock: 'Freigabe-Code wird geprüft',
  refresh: 'Veröffentlichungsstatus wird abgerufen',
  start: 'Start wird angefordert',
  schedule: 'Termin wird gespeichert',
  cancel: 'Termin wird abgesagt',
  close: 'GitHub-Start wird abgeglichen',
};

const phaseLabels: Record<ReleasePhase, Pick<Status, 'title' | 'detail'>> = {
  queued: { title: 'In der Warteschlange', detail: 'GitHub hat den Auftrag angenommen und wartet auf den Start.' },
  preparing: { title: 'Version wird vorbereitet', detail: 'GitHub prüft den Git-Tag, führt die Tests aus und erstellt die Version.' },
  deploying: { title: 'Version wird veröffentlicht', detail: 'Cloudflare stellt die neue Version der Demo-Website bereit.' },
  verifying: { title: 'Demo-Website wird geprüft', detail: 'GitHub prüft, welche Version die öffentliche Website ausliefert.' },
};

const steps = [
  { phase: 'preparing', label: 'Vorbereitung' },
  { phase: 'deploying', label: 'Veröffentlichung' },
  { phase: 'verifying', label: 'Live-Prüfung' },
] as const;

const stepStates = {
  waiting: { symbol: '', label: 'Ausstehend' },
  active: { symbol: '', label: 'Läuft' },
  done: { symbol: '✓', label: 'Erledigt' },
  error: { symbol: '!', label: 'Fehler' },
  cancelled: { symbol: '–', label: 'Abgebrochen' },
} as const;

const statusSymbols: Record<Status['tone'], string> = {
  neutral: '•', active: '', scheduled: '◷', success: '✓', error: '!', warning: '!',
};

function statusForJob(job: ReleaseJob, zone?: string): Status {
  switch (job.state) {
    case 'scheduled':
      return job.mode === 'now'
        ? { tone: 'active', title: 'Start vorgemerkt', detail: 'Der Veröffentlichungsdienst übergibt den Auftrag an GitHub.' }
        : { tone: 'scheduled', title: 'Termin bestätigt', detail: <>
          Start am <time dateTime={job.runAt}>{formatReleaseInstant(job.runAt, zone)}</time>.
        </> };
    case 'dispatching':
      return { tone: 'active', title: 'GitHub Actions wird gestartet', detail: 'Der Veröffentlichungsdienst wartet auf die Bestätigung von GitHub.' };
    case 'running':
      return {
        tone: 'active',
        ...(job.phase ? phaseLabels[job.phase] : {
          title: 'GitHub verarbeitet den Auftrag',
          detail: 'Der aktuelle Arbeitsschritt wird abgerufen.',
        }),
      };
    case 'succeeded':
      return { tone: 'success', title: 'Veröffentlichung erfolgreich',
        detail: 'GitHub hat ' + job.tag + ' nach der Veröffentlichung auf der Demo-Website bestätigt.' };
    case 'failed':
      return { tone: 'error', title: 'Veröffentlichung fehlgeschlagen',
        detail: job.message ?? 'Der Vorgang ist mit einem Fehler beendet. Details findest du im GitHub-Lauf.' };
    case 'cancelled':
      return job.runId
        ? { tone: 'neutral', title: 'Veröffentlichung abgebrochen', detail: 'GitHub hat den Lauf beendet.' }
        : { tone: 'neutral', title: 'Termin abgesagt', detail: 'Du kannst einen neuen Termin wählen oder jetzt veröffentlichen.' };
    case 'unconfirmed':
      return { tone: 'warning', title: 'Start unbestätigt',
        detail: job.message ?? 'Prüfe, ob GitHub den Auftrag angenommen hat.' };
  }
}

function StepList({ job }: { job: ReleaseJob | null }) {
  const phaseIndex = steps.findIndex(step => step.phase === job?.phase);
  return (
    <ol className="release-steps" aria-label="Schritte der Veröffentlichung">
      {steps.map((step, index) => {
        let state: keyof typeof stepStates = 'waiting';
        if (job?.state === 'succeeded' || index < phaseIndex) state = 'done';
        else if (index === phaseIndex) {
          if (job?.state === 'failed') state = 'error';
          else if (job?.state === 'cancelled') state = 'cancelled';
          else state = 'active';
        }
        return (
          <li key={step.phase} data-step-state={state} aria-current={state === 'active' ? 'step' : undefined}>
            <span className="release-step-mark" aria-hidden="true">{stepStates[state].symbol}</span>
            <div className="release-step-copy">
              <strong>{step.label}</strong>
              <span>{stepStates[state].label}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ReleaseProgress({ job, activity, error, zone, unlocked, ready, liveConfirmed, children }: {
  job: ReleaseJob | null;
  activity: ReleaseActivity | null;
  error: string | null;
  zone?: string;
  unlocked: boolean;
  ready: boolean;
  liveConfirmed: boolean;
  children?: ReactNode;
}) {
  const starting = activity === 'start' || activity === 'schedule';
  const visibleJob = starting ? null : job;
  let status: Status | undefined;
  if (visibleJob) status = statusForJob(visibleJob, zone);
  else if (activity) status = { tone: 'active', title: activityLabels[activity] };
  else if (liveConfirmed) status = { tone: 'success', title: 'Demo-Version bestätigt',
    detail: 'Die Demo-Website liefert die Version dieses Plans aus.' };
  else if (unlocked) status = ready
    ? { tone: 'neutral', title: 'Bereit zur Veröffentlichung', detail: 'Wähle den sofortigen Start oder den gespeicherten Termin.' }
    : { tone: 'neutral', title: 'Zugriff freigeschaltet' };

  const showSteps = starting || Boolean(visibleJob && (
    visibleJob.phase || visibleJob.state === 'running' || visibleJob.state === 'dispatching' ||
    visibleJob.state === 'scheduled' || visibleJob.state === 'succeeded'
  ));
  const showDemo = visibleJob?.state === 'succeeded' || (!visibleJob && !activity && liveConfirmed);

  return (
    <>
      <div role="status" aria-atomic="true" className="sr-only">
        {activity ? activityLabels[activity] : status?.title}
      </div>
      {status && (
        <div className="release-progress" data-tone={status.tone}>
          <div className="release-progress-head">
            <span className="release-progress-icon" aria-hidden="true">{statusSymbols[status.tone]}</span>
            <div className="release-progress-copy" key={status.title}>
              <strong>{status.title}</strong>
              {status.detail && <p>{status.detail}</p>}
            </div>
            {visibleJob && <code className="release-progress-tag">{visibleJob.tag}</code>}
          </div>
          {showSteps && <StepList job={visibleJob} />}
          {activity && visibleJob && <p className="release-request-status">
            <span aria-hidden="true" />{activityLabels[activity]} …
          </p>}
          {(showDemo || visibleJob?.runId || children) && <div className="release-result-actions">
            {showDemo && <ExternalLink href={demoUrl} className="button button-primary">Demo-Website öffnen</ExternalLink>}
            {children}
            {visibleJob?.runId && <ExternalLink href={repositoryUrl + '/actions/runs/' + visibleJob.runId}>
              GitHub-Lauf öffnen
            </ExternalLink>}
          </div>}
        </div>
      )}
      {error && <div className="release-request-error" role="alert">
        <strong>Anfrage konnte nicht abgeschlossen werden</strong>
        <p>{error}</p>
      </div>}
    </>
  );
}
