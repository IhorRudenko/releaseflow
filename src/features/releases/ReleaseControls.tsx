import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge, ExternalLink } from '../../components/ReleaseWidgets';
import { releaseWorkflowUrl } from '../../services/github';
import { fetchReleaseControl, ReleaseControlError, requestReleaseJob } from '../../services/releaseControl';
import { blocksPlanChanges, isAutomatedStrategy, type ReleaseJob, type ReleaseMode } from '../../services/releaseProtocol';
import { useRequest } from '../../services/useRequest';
import { ReleaseProgress, strategyDetails, type ReleaseActivity } from './ReleaseProgress';
import { defaultProjectName, formatReleaseInstant, strategyLabels, type ReleasePlan } from './releasePlan';

export type PendingChange = (id: string, pending: boolean, activation?: ReleasePlan) => string | null;

function temporary(failure: unknown) {
  return failure instanceof ReleaseControlError && (failure.status === 0 || failure.status >= 500);
}

export function ReleaseControls({ plan, commit, tagLoading, revision, onPendingChange, onPublished, liveConfirmed }: {
  plan: ReleasePlan;
  commit: string | null;
  tagLoading: boolean;
  revision: number;
  onPendingChange: PendingChange;
  onPublished: () => void;
  liveConfirmed: boolean;
}) {
  const service = useRequest(fetchReleaseControl, revision);
  const [enteredCode, setEnteredCode] = useState('');
  const [code, setCode] = useState('');
  const [job, setJob] = useState<ReleaseJob | null>(null);
  const [request, setRequest] = useState<{ activity: ReleaseActivity; startedAt: number } | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const [review, setReview] = useState<ReleaseMode | null>(null);
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const working = useRef(false);
  const knownJob = useRef<ReleaseJob | null>(null);
  const activity = request?.activity ?? null;
  const busy = request !== null;
  const scheduledForLater = job?.state === 'scheduled' && job.mode === 'scheduled';
  const available = service.kind === 'ready' && service.data;
  const demoProject = plan.projectName === defaultProjectName;
  const automated = isAutomatedStrategy(plan.strategy) && demoProject;
  const readyToDeploy = automated && plan.planStatus === 'ready' && Boolean(commit);
  const active = job ? blocksPlanChanges(job) : false;
  const waitingForStatus = needsRefresh || Boolean(plan.releasePending && !active);
  const allowed = available && readyToDeploy && Boolean(code) && !busy && !waitingForStatus;
  const futureTime = plan.plannedTime !== undefined && Date.parse(plan.plannedTime.instant) > Date.now();
  const canSchedule = allowed && !active && futureTime;
  const canRelease = allowed && (!active || scheduledForLater);
  const zone = plan.plannedTime?.timeZone;
  const actionHint = !demoProject ? 'Wähle unter Bearbeiten das Projekt ' + defaultProjectName + '.'
    : !automated ? 'Wähle unter Bearbeiten eine unterstützte Strategie für den Start.'
      : plan.planStatus === 'archived' ? 'Dieser Release-Plan ist archiviert.'
        : plan.planStatus !== 'ready' ? 'Vervollständige die Release-Checkliste.'
          : !commit ? (tagLoading ? 'Die Version wird in GitHub gesucht …' : 'GitHub muss die Version im Demo-Repository finden können.')
            : !code ? 'Gib den Freigabe-Code ein, um die Startaktionen zu öffnen.'
              : !futureTime ? 'Für einen automatischen Start speichere unter Bearbeiten einen zukünftigen Termin mit Uhrzeit.'
                : null;

  const applyJob = useCallback((next: ReleaseJob | null) => {
    const previous = knownJob.current;
    knownJob.current = next;
    setJob(next);
    setLastChecked(Date.now());
    setNeedsRefresh(false);
    setRetry(0);
    setError(onPendingChange(plan.id, next !== null && blocksPlanChanges(next)));
    if (next?.state === 'succeeded' && (previous?.id !== next.id || previous.state !== 'succeeded')) onPublished();
  }, [plan.id, onPendingChange, onPublished]);

  const reportFailure = useCallback((failure: unknown) => {
    if (failure instanceof ReleaseControlError && failure.status === 401) setCode('');
    setError(failure instanceof Error ? failure.message : 'Die Veröffentlichung konnte nicht verarbeitet werden.');
  }, []);

  useEffect(() => {
    if (!code || busy || (!retry && (needsRefresh || !job ||
        job.state === 'unconfirmed' || !blocksPlanChanges(job)))) return;
    const controller = new AbortController();
    const delay = retry ? Math.min(20_000, 3_000 * retry)
      : scheduledForLater ? Math.min(15_000, Math.max(2_000, Date.parse(job.runAt) - Date.now())) : 2_000;
    let checking = false;
    async function refresh() {
      if (working.current || checking) return;
      checking = true;
      try {
        const next = await requestReleaseJob(plan.id, code, { method: 'GET', signal: controller.signal });
        if (!controller.signal.aborted && !working.current && knownJob.current === job) applyJob(next);
      } catch (failure) {
        if (!controller.signal.aborted && !working.current && knownJob.current === job) {
          setNeedsRefresh(true);
          setRetry(current => temporary(failure) ? current + 1 : 0);
          reportFailure(failure);
        }
      } finally {
        checking = false;
      }
    }
    const timer = window.setTimeout(() => void refresh(), delay);
    function checkOnReturn() {
      if (!document.hidden) void refresh();
    }
    document.addEventListener('visibilitychange', checkOnReturn);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      document.removeEventListener('visibilitychange', checkOnReturn);
    };
  }, [code, busy, needsRefresh, retry, job, plan.id, scheduledForLater, applyJob, reportFailure]);

  useEffect(() => {
    if (review && !reviewDialog.current?.open) reviewDialog.current?.showModal();
  }, [review]);

  async function checkStatus(accessCode: string, request: 'unlock' | 'refresh') {
    if (working.current) return;
    working.current = true;
    setRequest({ activity: request, startedAt: Date.now() });
    setError(null);
    try {
      applyJob(await requestReleaseJob(plan.id, accessCode, { method: 'GET' }));
      setCode(accessCode);
      setEnteredCode('');
    } catch (failure) {
      reportFailure(failure);
      setNeedsRefresh(true);
      setRetry(request === 'refresh' && temporary(failure) ? 1 : 0);
    } finally {
      working.current = false;
      setRequest(null);
    }
  }

  function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void checkStatus(enteredCode.trim(), 'unlock');
  }

  async function start(mode: ReleaseMode) {
    reviewDialog.current?.close();
    if (working.current || !commit || !isAutomatedStrategy(plan.strategy) ||
        (mode === 'scheduled' ? !canSchedule : !canRelease)) return;
    const planned = plan.plannedTime?.instant;
    const saveError = onPendingChange(plan.id, true, plan);
    if (saveError) {
      setError(saveError);
      return;
    }
    working.current = true;
    setRequest({ activity: mode === 'now' ? 'start' : 'schedule', startedAt: Date.now() });
    setError(null);
    try {
      applyJob(await requestReleaseJob(plan.id, code, { method: 'POST', release: {
        id: crypto.randomUUID(), mode, tag: plan.gitTag, commit, scheduledAt: mode === 'scheduled' ? planned : undefined,
        strategy: plan.strategy, checklist: plan.checklist,
      } }));
    } catch (failure) {
      setNeedsRefresh(true);
      setRetry(temporary(failure) ? 1 : 0);
      reportFailure(failure);
    } finally {
      working.current = false;
      setRequest(null);
    }
  }

  async function changeJob(method: 'DELETE' | 'PATCH') {
    if (!job || !code || busy || working.current) return;
    if (method === 'PATCH' && !window.confirm(
      'Hast du in GitHub Actions geprüft, dass für diese Anfrage kein Lauf gestartet wurde? Danach kann ein neuer Start angefordert werden.',
    )) return;
    working.current = true;
    setRequest({ activity: method === 'DELETE' ? 'cancel' : 'close', startedAt: Date.now() });
    setError(null);
    try {
      applyJob(await requestReleaseJob(plan.id, code, { method, requestId: job.id }));
    } catch (failure) {
      setNeedsRefresh(true);
      setRetry(temporary(failure) ? 1 : 0);
      reportFailure(failure);
    } finally {
      working.current = false;
      setRequest(null);
    }
  }

  return (
    <section className="panel details-panel release-controls" aria-labelledby="publication-heading">
      <div className="release-heading">
        <div>
          <h2 id="publication-heading">Veröffentlichung</h2>
          <p>{strategyDetails[plan.strategy].title}</p>
        </div>
        <Badge>{plan.strategy === 'blue-green' ? 'Blue-Green per Vorschau' : strategyLabels[plan.strategy]}</Badge>
      </div>
      <p className="section-description release-strategy-detail">{strategyDetails[plan.strategy].detail}</p>
      <div className="release-start-controls">
        {(automated || plan.releasePending) && <>
          {service.kind === 'error' && <p className="section-description" role="status">{service.message}</p>}
          {service.kind === 'ready' && !service.data &&
            <p className="section-description" role="status">
              Prüfe im Cloudflare-Worker releaseflow-control die Secrets GITHUB_DISPATCH_TOKEN und RELEASE_ACCESS_KEY.
              Der Freigabe-Code benötigt 24 bis 128 Zeichen ohne Leerzeichen.
            </p>}
          {available && !code && <form className="release-access" onSubmit={unlock}>
            <div className="field">
              <label htmlFor="release-access-key">Freigabe-Code</label>
              <input id="release-access-key" type="password" autoComplete="off" minLength={24} maxLength={128}
                value={enteredCode} onChange={event => setEnteredCode(event.target.value)} required />
            </div>
            <button type="submit" className="button button-primary" disabled={busy}>
              {activity === 'unlock' ? 'Code wird geprüft …' : 'Freischalten'}
            </button>
          </form>}
          {plan.releasePending && <p className="section-description">
            {waitingForStatus ? (code ? 'Rufe den Status ab, bevor du den Plan änderst.'
              : 'Schalte den Zugriff frei, um den laufenden Auftrag zu sehen.')
              : 'Der Plan kann nach Abschluss oder Absage der Veröffentlichung wieder bearbeitet werden.'}
          </p>}
        </>}
        {!active && actionHint && (available || !automated) && <p className="section-description">{actionHint}</p>}
        {automated && (Boolean(code) || !available) && (!active || scheduledForLater) && (
          <div className="release-actions">
            <button className={'button ' + (job?.state === 'succeeded' ? 'button-secondary' : 'button-primary')}
              type="button" disabled={!canRelease} onClick={() => setReview('now')}>
              Jetzt veröffentlichen
            </button>
            {!scheduledForLater && <button className="button button-secondary" type="button" disabled={!canSchedule}
              onClick={() => setReview('scheduled')}>Zum Termin veröffentlichen</button>}
          </div>
        )}
      </div>
      {(automated || job || plan.releasePending || liveConfirmed) &&
      <ReleaseProgress strategy={plan.strategy} job={job} activity={activity} error={error} zone={zone}
        unlocked={Boolean(code)} ready={readyToDeploy && !waitingForStatus && available} liveConfirmed={liveConfirmed}
        lastChecked={lastChecked} retrying={retry > 0} refreshRequired={needsRefresh} loading={service.kind === 'loading' && automated}
        activityStartedAt={request?.startedAt}>
        {Boolean(code && (active || waitingForStatus)) && <>
          {scheduledForLater && <button className="button button-secondary" type="button" disabled={busy || waitingForStatus}
            onClick={() => void changeJob('DELETE')}>Termin absagen</button>}
          <button className="button button-secondary" type="button" disabled={busy} onClick={() => void checkStatus(code, 'refresh')}>
            Release-Status prüfen
          </button>
          {job?.state === 'unconfirmed' && <button className="button button-secondary" type="button" disabled={busy || waitingForStatus}
            onClick={() => void changeJob('PATCH')}>Unbestätigten Start abschließen</button>}
        </>}
      </ReleaseProgress>}
      <ExternalLink href={releaseWorkflowUrl}>Release-Workflow in GitHub öffnen</ExternalLink>
      <dialog ref={reviewDialog} className="release-confirmation" onClose={() => setReview(null)} aria-labelledby="confirm-release">
        {review && <div>
          <h3 id="confirm-release">{review === 'now' ? 'Veröffentlichung starten?' : 'Automatischen Start bestätigen?'}</h3>
          <p><strong>{plan.gitTag} · {strategyLabels[plan.strategy]}</strong></p>
          <p>{review === 'scheduled' && plan.plannedTime
            ? 'ReleaseFlow startet am ' + formatReleaseInstant(plan.plannedTime.instant, zone) + '.'
            : strategyDetails[plan.strategy].detail}</p>
          {review === 'now' && scheduledForLater && <p>Der sofortige Start ersetzt den gespeicherten Termin.</p>}
          <div className="release-actions">
            <form method="dialog"><button className="button button-secondary" autoFocus>Zurück</button></form>
            <button className="button button-primary" type="button" onClick={() => void start(review)}>
              {review === 'now' ? 'Start bestätigen' : 'Termin bestätigen'}
            </button>
          </div>
        </div>}
      </dialog>
    </section>
  );
}
