import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge, ExternalLink } from '../../components/ReleaseWidgets';
import { releaseWorkflowUrl } from '../../services/github';
import { fetchReleaseControl, ReleaseControlError, requestReleaseJob } from '../../services/releaseControl';
import { blocksPlanChanges, type ReleaseJob, type ReleaseMode } from '../../services/releaseProtocol';
import { useRequest } from '../../services/useRequest';
import { ReleaseProgress, type ReleaseActivity } from './ReleaseProgress';
import { defaultProjectName, formatReleaseInstant, strategyLabels, type ReleasePlan } from './releasePlan';

export type PendingChange = (id: string, pending: boolean, activation?: ReleasePlan) => string | null;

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
  const [activity, setActivity] = useState<ReleaseActivity | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = useRef(false);
  const knownJob = useRef<ReleaseJob | null>(null);
  const busy = activity !== null;
  const scheduledForLater = job?.state === 'scheduled' && job.mode === 'scheduled';
  const available = service.kind === 'ready' && service.data;
  const demoProject = plan.projectName === defaultProjectName;
  const automated = plan.strategy === 'big-bang' && demoProject;
  const readyToDeploy = automated && plan.planStatus === 'ready' && Boolean(commit);
  const active = job ? blocksPlanChanges(job) : false;
  const waitingForStatus = needsRefresh || Boolean(plan.releasePending && !active);
  const allowed = available && readyToDeploy && Boolean(code) && !busy && !waitingForStatus;
  const futureTime = plan.plannedTime !== undefined && Date.parse(plan.plannedTime.instant) > Date.now();
  const canSchedule = allowed && !active && futureTime;
  const canRelease = allowed && (!active || scheduledForLater);
  const zone = plan.plannedTime?.timeZone;
  const actionHint = plan.planStatus === 'archived' ? 'Dieser Release-Plan ist archiviert.'
    : plan.planStatus !== 'ready' ? 'Vervollständige zuerst die Release-Checkliste.'
      : !commit ? (tagLoading ? 'Git-Tag wird geprüft …' : 'Für den Start muss der Git-Tag im Demo-Repository verfügbar sein.')
        : code && !futureTime ? 'Für eine Veröffentlichung zum Termin speichere ein zukünftiges Datum mit Uhrzeit.'
          : null;

  const applyJob = useCallback((next: ReleaseJob | null) => {
    const previous = knownJob.current;
    knownJob.current = next;
    setJob(next);
    setNeedsRefresh(false);
    setError(onPendingChange(plan.id, next !== null && blocksPlanChanges(next)));
    if (next?.state === 'succeeded' && (previous?.id !== next.id || previous.state !== 'succeeded')) onPublished();
  }, [plan.id, onPendingChange, onPublished]);

  const reportFailure = useCallback((failure: unknown) => {
    if (failure instanceof ReleaseControlError && failure.status === 401) setCode('');
    setError(failure instanceof Error ? failure.message : 'Die Veröffentlichung konnte nicht verarbeitet werden.');
  }, []);

  useEffect(() => {
    if (!code || busy || needsRefresh || !job ||
        job.state === 'unconfirmed' || !blocksPlanChanges(job)) return;
    const controller = new AbortController();
    const delay = scheduledForLater ? Math.min(60_000, Math.max(4_000, Date.parse(job.runAt) - Date.now())) : 4_000;
    const timer = window.setTimeout(async () => {
      if (working.current) return;
      try {
        const next = await requestReleaseJob(plan.id, code, { method: 'GET', signal: controller.signal });
        if (!controller.signal.aborted && !working.current && knownJob.current === job) applyJob(next);
      } catch (failure) {
        if (!controller.signal.aborted && !working.current) {
          setNeedsRefresh(true);
          reportFailure(failure);
        }
      }
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [code, busy, needsRefresh, job, plan.id, scheduledForLater, applyJob, reportFailure]);

  async function checkStatus(accessCode: string, request: 'unlock' | 'refresh') {
    if (working.current) return;
    working.current = true;
    setActivity(request);
    setError(null);
    try {
      applyJob(await requestReleaseJob(plan.id, accessCode, { method: 'GET' }));
      setCode(accessCode);
      setEnteredCode('');
    } catch (failure) {
      reportFailure(failure);
      setNeedsRefresh(true);
    } finally {
      working.current = false;
      setActivity(null);
    }
  }

  function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void checkStatus(enteredCode.trim(), 'unlock');
  }

  async function start(mode: ReleaseMode) {
    if (working.current || !commit || (mode === 'scheduled' ? !canSchedule : !canRelease)) return;
    const planned = plan.plannedTime?.instant;
    const when = mode === 'scheduled' && planned ? ' am ' + formatReleaseInstant(planned, zone) : ' jetzt';
    const replace = mode === 'now' && scheduledForLater ? ' Der vorgemerkte Termin wird dadurch ersetzt.' : '';
    if (!window.confirm(plan.gitTag + when + ' per Big Bang für 100 % des Traffics veröffentlichen?' + replace)) return;
    const saveError = onPendingChange(plan.id, true, plan);
    if (saveError) {
      setError(saveError);
      return;
    }
    working.current = true;
    setActivity(mode === 'now' ? 'start' : 'schedule');
    setError(null);
    try {
      applyJob(await requestReleaseJob(plan.id, code, { method: 'POST', release: {
        id: crypto.randomUUID(), mode, tag: plan.gitTag, commit, scheduledAt: mode === 'scheduled' ? planned : undefined,
        strategy: 'big-bang', checklist: plan.checklist,
      } }));
    } catch (failure) {
      setNeedsRefresh(true);
      reportFailure(failure);
    } finally {
      working.current = false;
      setActivity(null);
    }
  }

  async function changeJob(method: 'DELETE' | 'PATCH') {
    if (!job || !code || busy || working.current) return;
    if (method === 'PATCH' && !window.confirm(
      'Hast du in GitHub Actions geprüft, dass für diese Anfrage kein Lauf gestartet wurde? Danach kann ein neuer Start angefordert werden.',
    )) return;
    working.current = true;
    setActivity(method === 'DELETE' ? 'cancel' : 'close');
    setError(null);
    try {
      applyJob(await requestReleaseJob(plan.id, code, { method, requestId: job.id }));
    } catch (failure) {
      setNeedsRefresh(true);
      reportFailure(failure);
    } finally {
      working.current = false;
      setActivity(null);
    }
  }

  return (
    <section className="panel details-panel release-controls" aria-labelledby="publication-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="publication-heading">Veröffentlichung</h2>
        <Badge>{strategyLabels[plan.strategy]}</Badge>
      </div>
      <ReleaseProgress job={job} activity={activity} error={error} zone={zone}
        unlocked={Boolean(code)} ready={readyToDeploy} liveConfirmed={liveConfirmed}>
        {Boolean(code && (active || waitingForStatus)) && <>
          {scheduledForLater && <button className="button button-secondary" type="button" disabled={busy || waitingForStatus}
            onClick={() => void changeJob('DELETE')}>Termin absagen</button>}
          <button className="button button-secondary" type="button" disabled={busy} onClick={() => void checkStatus(code, 'refresh')}>
            Veröffentlichung prüfen
          </button>
          {job?.state === 'unconfirmed' && <button className="button button-secondary" type="button" disabled={busy || waitingForStatus}
            onClick={() => void changeJob('PATCH')}>Unbestätigten Start abschließen</button>}
        </>}
      </ReleaseProgress>
      <div className="release-actions">
        <button className={'button ' + (job?.state === 'succeeded' ? 'button-secondary' : 'button-primary')}
          type="button" disabled={!canRelease} onClick={() => void start('now')}>
          Jetzt veröffentlichen
        </button>
        <button className="button button-secondary" type="button" disabled={!canSchedule} onClick={() => void start('scheduled')}>
          Zum Termin veröffentlichen
        </button>
        <ExternalLink href={releaseWorkflowUrl} className="button button-secondary">Manuell in GitHub öffnen</ExternalLink>
      </div>
      {!automated && !plan.releasePending && <p className="section-description">
        {demoProject
          ? 'Wähle unter Bearbeiten die Strategie Big Bang, um aus ReleaseFlow zu veröffentlichen.'
          : 'Für eine Veröffentlichung aus ReleaseFlow wähle unter Bearbeiten das Projekt ' + defaultProjectName + ' und die Strategie Big Bang.'}
      </p>}
      {plan.strategy === 'rolling' && <p className="section-description">Rolling ist als Simulation vorgesehen.</p>}
      {plan.strategy === 'blue-green' && <p className="section-description">Blue-Green ist als Konzept vorgesehen.</p>}
      {(automated || plan.releasePending) && (
        <>
          {service.kind === 'loading' && <p className="section-description" role="status">Veröffentlichungsdienst wird geprüft …</p>}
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
            <button type="submit" className="button button-secondary" disabled={busy}>Freischalten</button>
          </form>}
          {available && automated && !active && actionHint && <p className="section-description">{actionHint}</p>}
          {plan.releasePending && <p className="section-description">
            {waitingForStatus ? 'Rufe den Status ab, bevor du den Plan änderst.'
              : 'Der Plan kann nach Abschluss oder Absage der Veröffentlichung wieder bearbeitet werden.'}
          </p>}
        </>
      )}
    </section>
  );
}
