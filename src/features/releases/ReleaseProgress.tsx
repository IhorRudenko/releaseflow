import { useEffect, useState, type ReactNode } from 'react';
import { ExternalLink } from '../../components/ReleaseWidgets';
import { demoUrl } from '../../services/demoWorker';
import { repositoryUrl } from '../../services/github';
import type { ReleaseJob, ReleasePhase } from '../../services/releaseProtocol';
import { formatReleaseInstant, type ReleasePlan } from './releasePlan';

export type ReleaseActivity = 'unlock' | 'refresh' | 'start' | 'schedule' | 'cancel' | 'close';

export const strategyDetails = {
  'big-bang': {
    title: 'Alle gleichzeitig',
    detail: 'Sobald die Version gebaut und geprüft ist, schaltet Cloudflare alle Besuche auf die neue Version um.',
    stages: ['handoff', 'preparing', 'deploying', 'verifying'],
  },
  canary: {
    title: 'Schrittweise für mehr Besucher',
    detail: 'Cloudflare beginnt mit einem kleinen Anteil der Besuche. Nach den Prüfungen steigt der Anteil bis auf 100 %.',
    stages: ['handoff', 'preparing', 'canary', 'deploying', 'verifying'],
  },
  'blue-green': {
    title: 'Vorschau prüfen, dann umschalten',
    detail: 'Die neue Worker-Version wird unter einer Vorschauadresse geprüft. Danach wechselt der öffentliche Link in einem Schritt zur geprüften Version.',
    stages: ['handoff', 'preparing', 'preview', 'deploying', 'verifying'],
  },
  rolling: {
    title: 'Instanzen nacheinander austauschen',
    detail: 'Rolling braucht mehrere getrennt steuerbare Instanzen. Für den einzelnen Cloudflare-Worker stehen Big Bang, Canary und Blue-Green per Vorschau zur Verfügung.',
    stages: [],
  },
} as const;

const stageLabels = {
  handoff: { label: 'Auftrag annehmen', detail: 'GitHub nimmt den Startauftrag entgegen.' },
  preparing: { label: 'Code vorbereiten', detail: 'GitHub lädt den ausgewählten Code, führt Tests aus und baut die Version.' },
  canary: { label: 'Traffic stufenweise umstellen', detail: 'Cloudflare gibt einen Teil der Besuche an die neue Version und prüft die Antworten.' },
  preview: { label: 'Vorschau prüfen', detail: 'GitHub prüft die neue Version unter ihrer Vorschauadresse. Der öffentliche Link folgt nach der Prüfung.' },
  deploying: { label: 'Öffentlich umschalten', detail: 'Cloudflare aktiviert die neue Version für alle Besuche.' },
  verifying: { label: 'Demo-Website prüfen', detail: 'GitHub ruft die öffentliche Demo auf und vergleicht Versionsnummer und Code.' },
  rollback: { label: 'Bisherige Version wiederherstellen', detail: 'GitHub versucht, die vorherige Cloudflare-Bereitstellung wiederherzustellen.' },
};

type Stage = keyof typeof stageLabels;
type Tone = 'neutral' | 'active' | 'scheduled' | 'success' | 'error' | 'warning';
type Status = { title: string; detail: ReactNode; tone: Tone };

const activityLabels: Record<ReleaseActivity, string> = {
  unlock: 'Freigabe-Code wird geprüft',
  refresh: 'Aktueller Stand wird abgerufen',
  start: 'Startauftrag wird gesendet',
  schedule: 'Termin wird gespeichert',
  cancel: 'Termin wird abgesagt',
  close: 'GitHub-Start wird abgeglichen',
};

const phaseTitles: Record<ReleasePhase, string> = {
  queued: 'Auftrag wartet in GitHub',
  preparing: 'GitHub bereitet die Version vor',
  canary: 'Cloudflare prüft die Version mit echtem Traffic',
  preview: 'GitHub prüft die separate Vorschau',
  deploying: 'Cloudflare stellt die neue Version online',
  verifying: 'GitHub prüft die öffentliche Website',
  rollback: 'GitHub versucht, die bisherige Version wiederherzustellen',
};

const stepStateLabels = {
  waiting: { symbol: '', label: 'Ausstehend' },
  active: { symbol: '', label: 'Läuft' },
  done: { symbol: '✓', label: 'Bestätigt' },
  error: { symbol: '!', label: 'Fehler' },
  cancelled: { symbol: '–', label: 'Abgebrochen' },
  skipped: { symbol: '–', label: 'Offen' },
} as const;

const statusSymbols: Record<Tone, string> = {
  neutral: '•', active: '', scheduled: '◷', success: '✓', error: '!', warning: '!',
};

function asStage(job: ReleaseJob): Stage {
  return job.phase && job.phase !== 'queued' ? job.phase : 'handoff';
}

function statusForJob(job: ReleaseJob, zone?: string): Status {
  switch (job.state) {
    case 'scheduled':
      return job.mode === 'now'
        ? { tone: 'active', title: 'Startauftrag gespeichert', detail: 'ReleaseFlow übergibt den Auftrag an GitHub.' }
        : { tone: 'scheduled', title: 'Start geplant', detail: <>
          ReleaseFlow startet automatisch am <time dateTime={job.runAt}>{formatReleaseInstant(job.runAt, zone)}</time>.
        </> };
    case 'dispatching':
      return { tone: 'active', title: 'GitHub-Start wird bestätigt', detail: 'ReleaseFlow wartet auf die Bestätigung, dass GitHub den Auftrag angenommen hat.' };
    case 'running':
      return {
        tone: 'active',
        title: job.phase ? phaseTitles[job.phase] : 'GitHub hat den Auftrag angenommen',
        detail: job.phase === 'queued' ? 'Die Wartezeit hängt davon ab, wann GitHub mit dem Auftrag beginnen kann.'
          : stageLabels[asStage(job)].detail,
      };
    case 'succeeded':
      return { tone: 'success', title: 'Veröffentlichung bestätigt',
        detail: 'Die öffentliche Demo lieferte bei der Abschlussprüfung die Version ' + job.tag + ' aus.' };
    case 'failed':
      return { tone: 'error', title: 'Veröffentlichung fehlgeschlagen',
        detail: job.message ?? 'GitHub meldet einen Fehler. Im GitHub-Lauf steht, welcher Schritt fehlgeschlagen ist.' };
    case 'cancelled':
      return job.runId
        ? { tone: 'neutral', title: 'Veröffentlichung abgebrochen', detail: 'GitHub hat den Lauf beendet.' }
        : { tone: 'neutral', title: 'Termin abgesagt', detail: 'Du kannst einen neuen Termin wählen oder sofort starten.' };
    case 'unconfirmed':
      return { tone: 'warning', title: 'Start noch unbestätigt',
        detail: job.message ?? 'Prüfe, ob GitHub den Auftrag angenommen hat.' };
  }
}

function secondsToClock(seconds: number) {
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds % 3_600 / 60);
  const secs = seconds % 60;
  const pad = (part: number) => String(part).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(minutes) + ':' + pad(secs);
}

function ageSince(instant: string, now: number) {
  return Math.max(0, Math.floor((now - Date.parse(instant)) / 1_000));
}

function clockUntil(instant: string, now: number) {
  return secondsToClock(Math.max(0, Math.ceil((Date.parse(instant) - now) / 1_000)));
}

function useLiveClock(ticking: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!ticking) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [ticking]);
  return now;
}

function trafficSplit({ previous, candidate }: NonNullable<ReleaseJob['traffic']>) {
  return (
    <div className="release-traffic">
      <div className="release-traffic-heading">
        <strong>Von Cloudflare bestätigter Traffic</strong>
        <span>Besuche auf der Demo-Website</span>
      </div>
      <div className="release-traffic-bar" aria-hidden="true">
        <span style={{ width: previous + '%' }} />
        <span style={{ width: candidate + '%' }} />
      </div>
      <div className="release-traffic-legend">
        <span><i aria-hidden="true" /> Bisherige Version <strong>{previous} %</strong></span>
        <span><i aria-hidden="true" /> Neue Version <strong>{candidate} %</strong></span>
      </div>
    </div>
  );
}

function StepList({ stages, job, starting }: { stages: readonly Stage[]; job: ReleaseJob | null; starting: boolean }) {
  const future = job?.state === 'scheduled' && job.mode === 'scheduled';
  const stageIndex = job && !future && job.state !== 'unconfirmed' ? stages.indexOf(asStage(job)) : starting ? 0 : -1;
  const completed = job?.state === 'succeeded' ? stages.length : Math.max(0, stageIndex);
  const stopped = job?.state === 'failed' || job?.state === 'cancelled';
  return (
    <div className="release-stepper">
      <div className="release-stepper-heading">
        <strong>Veröffentlichungsschritte</strong>
        <span>{completed} von {stages.length} bestätigt</span>
      </div>
      <progress className="release-stage-meter" max={stages.length} value={completed}
        aria-label="Bestätigte Veröffentlichungsschritte" />
      <ol className="release-steps" aria-label="Schritte der Veröffentlichung">
        {stages.map((stage, index) => {
          let state: keyof typeof stepStateLabels = 'waiting';
          if (index < completed) state = 'done';
          else if (index === stageIndex && job?.state === 'failed') state = 'error';
          else if (index === stageIndex && job?.state === 'cancelled') state = 'cancelled';
          else if (index === stageIndex) state = 'active';
          else if (stopped) state = 'skipped';
          const step = stepStateLabels[state];
          return (
            <li key={stage} data-step-state={state} aria-current={state === 'active' ? 'step' : undefined}>
              <span className="release-step-mark" aria-hidden="true">{step.symbol || index + 1}</span>
              <div className="release-step-copy">
                <strong>{stageLabels[stage].label}</strong>
                <span>{step.label}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ReleaseProgress({ strategy, job, activity, error, zone, unlocked, ready, liveConfirmed,
  lastChecked, retrying, refreshRequired, loading, activityStartedAt, children }: {
  strategy: ReleasePlan['strategy'];
  job: ReleaseJob | null;
  activity: ReleaseActivity | null;
  error: string | null;
  zone?: string;
  unlocked: boolean;
  ready: boolean;
  liveConfirmed: boolean;
  lastChecked: number | null;
  retrying: boolean;
  refreshRequired: boolean;
  loading: boolean;
  activityStartedAt?: number;
  children?: ReactNode;
}) {
  const starting = activity === 'start' || activity === 'schedule';
  const visibleJob = starting ? null : job;
  const running = Boolean(visibleJob && (visibleJob.state === 'dispatching' || visibleJob.state === 'running' ||
    (visibleJob.state === 'scheduled' && visibleJob.mode === 'now')));
  const scheduled = visibleJob?.state === 'scheduled' && visibleJob.mode === 'scheduled' ? visibleJob : null;
  const now = useLiveClock(Boolean(running || scheduled || activity || retrying));
  const renderedStrategy = visibleJob ? visibleJob.strategy ?? 'big-bang' : strategy;
  const stages = strategyDetails[renderedStrategy].stages;
  const showDemo = visibleJob?.state === 'succeeded' || (!visibleJob && !activity && liveConfirmed);
  const holdUntil = visibleJob?.traffic?.holdUntil;
  const holdIsActive = holdUntil && Date.parse(holdUntil) > now;

  let status: Status;
  if (visibleJob) status = statusForJob(visibleJob, zone);
  else if (activity) status = { tone: 'active', title: activityLabels[activity], detail:
    activity === 'unlock' ? 'ReleaseFlow öffnet die Startfunktionen und ruft den aktuellen Stand ab.'
      : starting ? 'ReleaseFlow wartet auf die Bestätigung des Auftrags.' : 'ReleaseFlow wartet auf eine Antwort.' };
  else if (liveConfirmed) status = { tone: 'success', title: 'Diese Version ist bereits auf der Demo',
    detail: 'Die öffentliche Demo hat die Versionsnummer und den Git-Stand dieses Plans bestätigt.' };
  else if (loading) status = { tone: 'active', title: 'Veröffentlichungsdienst wird geprüft',
    detail: 'ReleaseFlow prüft, ob der Startdienst antwortet.' };
  else if (unlocked && ready) status = { tone: 'neutral', title: 'Bereit zum Start', detail: 'Wähle „Jetzt veröffentlichen“ oder „Zum Termin veröffentlichen“.' };
  else if (unlocked) status = { tone: 'neutral', title: 'Zugriff freigeschaltet', detail: 'Prüfe unten, welche Startvoraussetzung noch offen ist.' };
  else status = { tone: 'neutral', title: 'Veröffentlichung vorbereiten',
    detail: 'Die Schritte zeigen, was nach deiner Startbestätigung passiert.' };

  return (
    <>
      <div role="status" aria-atomic="true" className="sr-only">
        {activity ? activityLabels[activity] : status.title}
      </div>
      <div className="release-progress" data-tone={status.tone}>
        <div className="release-progress-head">
          <span className="release-progress-icon" aria-hidden="true">{statusSymbols[status.tone]}</span>
          <div className="release-progress-copy" key={status.title}>
            <strong>{status.title}</strong>
            <p>{status.detail}</p>
          </div>
          {visibleJob && <code className="release-progress-tag">{visibleJob.tag}</code>}
        </div>
        {(activity || running || scheduled || retrying) && <div className="release-time">
          {activity && activityStartedAt && !running && !scheduled && <div>
            <small>Anfrage läuft seit</small><strong>{secondsToClock(Math.max(0, Math.floor((now - activityStartedAt) / 1_000)))}</strong>
          </div>}
          {scheduled && <div><small>Geplanter Start</small><strong>{clockUntil(scheduled.runAt, now)}</strong></div>}
          {running && visibleJob && <div><small>Seit Startauftrag</small><strong>{secondsToClock(ageSince(visibleJob.startedAt ?? visibleJob.runAt, now))}</strong></div>}
          {running && visibleJob?.phaseStartedAt && !holdUntil && <div><small>In diesem Schritt</small><strong>{secondsToClock(ageSince(visibleJob.phaseStartedAt, now))}</strong></div>}
          {holdUntil && <div><small>{holdIsActive ? 'Prüffenster endet in' : 'Prüffenster abgelaufen'}</small><strong>{holdIsActive ? clockUntil(holdUntil, now) : 'Warte auf Ergebnis'}</strong></div>}
          {(running || scheduled) && lastChecked !== null && <div>
            <small>{visibleJob?.checkedAt ? 'Letzte GitHub-Meldung' : 'Letzte Verbindung'}</small>
            <strong>vor {Math.max(0, Math.floor((now - (visibleJob?.checkedAt ? Date.parse(visibleJob.checkedAt) : lastChecked)) / 1_000))} s</strong>
          </div>}
          {(running || scheduled || retrying) && <p className="release-connection" data-retrying={retrying || refreshRequired || !unlocked}>
            <span aria-hidden="true" />{retrying ? 'Verbindung unterbrochen. Neuer Versuch folgt automatisch.'
              : !unlocked ? 'Schalte den Zugriff frei, um weitere Meldungen zu empfangen.'
                : refreshRequired ? 'Rufe den aktuellen Stand über „Release-Status prüfen“ ab.'
                  : scheduled && Date.parse(scheduled.runAt) <= now ? 'Geplante Zeit erreicht. Warte auf die Startbestätigung.'
                    : running && !holdUntil ? 'Automatische Statusabfrage · Dauer abhängig von GitHub und Cloudflare'
                      : 'Automatische Statusabfrage aktiv'}
          </p>}
        </div>}
        {visibleJob?.traffic && trafficSplit(visibleJob.traffic)}
        {renderedStrategy === 'blue-green' && visibleJob?.phase === 'preview' && visibleJob.state === 'running' &&
          <div className="release-environments" aria-label="Öffentliche Website und Vorschau">
            <div><small>Öffentliche Website</small><strong>Umschaltung ausstehend</strong></div>
            <div><small>Neue Version in der Vorschau</small><strong>{visibleJob.tag} wird geprüft</strong></div>
          </div>}
        {stages.length > 0 && visibleJob?.phase !== 'rollback' && (!showDemo || visibleJob) &&
          <StepList stages={stages} job={visibleJob} starting={activity === 'start'} />}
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
      {error && <div className="release-request-error" role="alert">
        <strong>{retrying ? 'Status vorübergehend nicht verfügbar' : 'Anfrage konnte nicht abgeschlossen werden'}</strong>
        <p>{error}</p>
      </div>}
    </>
  );
}
