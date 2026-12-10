import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge, ExternalLink } from '../../components/ReleaseWidgets';
import { releaseWorkflowUrl, repositoryUrl } from '../../services/github';
import { fetchReleaseControl, ReleaseControlError, requestReleaseJob } from '../../services/releaseControl';
import { blocksPlanChanges, type ReleaseJob, type ReleaseJobState, type ReleaseMode } from '../../services/releaseProtocol';
import { useRequest } from '../../services/useRequest';
import { defaultProjectName, formatReleaseInstant, strategyLabels, type ReleasePlan } from './releasePlan';

const stateLabels: Record<ReleaseJobState, string> = {
  scheduled: 'Termin vorgemerkt',
  dispatching: 'GitHub-Start wird geprüft',
  running: 'GitHub Actions läuft',
  succeeded: 'Veröffentlicht',
  failed: 'Fehlgeschlagen',
  cancelled: 'Abgesagt',
  unconfirmed: 'Start unbestätigt',
};

const stateTones = {
  scheduled: 'active', dispatching: 'active', running: 'active', succeeded: 'good',
  failed: 'bad', cancelled: 'neutral', unconfirmed: 'warning',
} as const;

export type PendingChange = (id: string, pending: boolean, activation?: ReleasePlan) => string | null;

export function ReleaseControls({ plan, commit, tagLoading, revision, onPendingChange }: {
  plan: ReleasePlan;
  commit: string | null;
  tagLoading: boolean;
  revision: number;
  onPendingChange: PendingChange;
}) {
  const service = useRequest(fetchReleaseControl, revision);
  const [enteredCode, setEnteredCode] = useState('');
  const [code, setCode] = useState('');
  const [job, setJob] = useState<ReleaseJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = useRef(false);
  const knownJob = useRef<ReleaseJob | null>(null);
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

  const applyJob = useCallback((next: ReleaseJob | null) => {
    knownJob.current = next;
    setJob(next);
    setNeedsRefresh(false);
    setError(onPendingChange(plan.id, next !== null && blocksPlanChanges(next)));
  }, [plan.id, onPendingChange]);

  const reportFailure = useCallback((failure: unknown) => {
    if (failure instanceof ReleaseControlError && failure.status === 401) setCode('');
    setError(failure instanceof Error ? failure.message : 'Die Veröffentlichung konnte nicht verarbeitet werden.');
  }, []);

  useEffect(() => {
    if (!code || busy || needsRefresh || !job ||
        job.state === 'unconfirmed' || !blocksPlanChanges(job)) return;
    const controller = new AbortController();
    const delay = scheduledForLater ? Math.min(60_000, Math.max(12_000, Date.parse(job.runAt) - Date.now())) : 12_000;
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

  async function checkStatus(accessCode: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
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
      setBusy(false);
    }
  }

  function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void checkStatus(enteredCode.trim());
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
    setBusy(true);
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
      setBusy(false);
    }
  }

  async function changeJob(method: 'DELETE' | 'PATCH') {
    if (!job || !code || busy || working.current) return;
    if (method === 'PATCH' && !window.confirm(
      'Hast du in GitHub Actions geprüft, dass für diese Anfrage kein Lauf gestartet wurde? Danach kann ein neuer Start angefordert werden.',
    )) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      applyJob(await requestReleaseJob(plan.id, code, { method, requestId: job.id }));
    } catch (failure) {
      setNeedsRefresh(true);
      reportFailure(failure);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="panel details-panel release-controls" aria-labelledby="publication-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="publication-heading">Veröffentlichung</h2>
        {job && <span role="status"><Badge tone={stateTones[job.state]}>
          {job.state === 'scheduled' && job.mode === 'now' ? 'Start vorgemerkt' : stateLabels[job.state]}
        </Badge></span>}
      </div>
      <div className="release-actions">
        <button className="button button-primary" type="button" disabled={!canRelease} onClick={() => void start('now')}>
          Jetzt veröffentlichen
        </button>
        <button className="button button-secondary" type="button" disabled={!canSchedule} onClick={() => void start('scheduled')}>
          Zum Termin veröffentlichen
        </button>
        <ExternalLink href={releaseWorkflowUrl} className="button button-secondary">Manuell in GitHub öffnen</ExternalLink>
      </div>
      <dl className="fact-list">
        <div><dt>Strategie</dt><dd>{strategyLabels[plan.strategy]}</dd></div>
        {job && <div><dt>{job.mode === 'scheduled' ? 'Geplanter Start' : 'Angeforderter Start'}</dt>
          <dd><time dateTime={job.runAt}>{formatReleaseInstant(job.runAt, job.mode === 'scheduled' ? zone : undefined)}</time></dd>
        </div>}
      </dl>
      {job?.message && <p className="section-description" role="status">{job.message}</p>}
      {job?.runId && <ExternalLink href={repositoryUrl + '/actions/runs/' + job.runId}>GitHub-Lauf öffnen</ExternalLink>}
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
          {available && automated && !active && (
            <p className="section-description">
              {plan.planStatus === 'archived' ? 'Dieser Release-Plan ist archiviert.'
                : plan.planStatus !== 'ready' ? 'Vervollständige zuerst die Release-Checkliste.'
                : !commit ? (tagLoading ? 'Git-Tag wird geprüft …' : 'Für den Start muss der Git-Tag im Demo-Repository verfügbar sein.')
                  : !code ? 'Gib den Freigabe-Code ein und wähle Freischalten.'
                  : !futureTime
                    ? 'Für einen Termin speichere ein zukünftiges Datum mit Uhrzeit. Der sofortige Start ist unabhängig vom Termin.'
                    : 'Zum Termin startet GitHub Actions. Anschließend laufen Tests und Deployment.'}
            </p>
          )}
          {plan.releasePending && <p className="section-description">
            {waitingForStatus ? 'Rufe den Status ab, bevor du den Plan änderst.'
              : 'Der Plan kann nach Abschluss oder Absage der Veröffentlichung wieder bearbeitet werden.'}
          </p>}
          {code && (active || waitingForStatus) && <div className="release-actions">
            {scheduledForLater && <button className="button button-secondary" type="button" disabled={busy || waitingForStatus}
              onClick={() => void changeJob('DELETE')}>Termin absagen</button>}
            <button className="button button-secondary" type="button" disabled={busy} onClick={() => void checkStatus(code)}>
              Veröffentlichung prüfen
            </button>
            {job?.state === 'unconfirmed' && <button className="button button-secondary" type="button" disabled={busy || waitingForStatus}
              onClick={() => void changeJob('PATCH')}>Unbestätigten Start abschließen</button>}
          </div>}
          {busy && <p className="section-description" role="status">Anfrage läuft …</p>}
          {error && <p className="field-error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
