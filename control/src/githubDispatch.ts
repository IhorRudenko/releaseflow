import type { ReleaseJob, ReleasePhase, ReleaseTraffic } from '../../src/services/releaseProtocol.ts';

const gitHub = 'https://api.github.com/repos/IhorRudenko/releaseflow-demo/actions';
const workflow = '/workflows/release.yml';
const canaryHoldMs = 30_000;

function actionFor(job: ReleaseJob) {
  return 'deploy-' + (job.strategy ?? 'big-bang');
}

function request(token: string, path: string, init?: RequestInit) {
  return fetch(gitHub + path, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      'User-Agent': 'releaseflow-control',
      'X-GitHub-Api-Version': '2026-03-10',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
}

export function isRunId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export class DispatchRejected extends Error {}

export async function dispatchRelease(token: string, job: ReleaseJob): Promise<number> {
  const response = await request(token, workflow + '/dispatches', {
    method: 'POST',
    body: JSON.stringify({
      ref: 'main',
      inputs: { tag: job.tag, action: actionFor(job), expected_commit: job.commit, request_id: job.id },
    }),
  });
  if (response.status >= 300 && response.status < 500 && response.status !== 408) {
    throw new DispatchRejected('GitHub hat den Start abgelehnt (HTTP ' + response.status + ').');
  }
  const result = response.ok ? await response.json() as { workflow_run_id?: unknown } | null : null;
  if (!isRunId(result?.workflow_run_id)) throw new Error('Der GitHub-Start ist noch nicht bestätigt.');
  return result.workflow_run_id;
}

export async function findReleaseRun(token: string, job: ReleaseJob): Promise<number | null> {
  const since = new Date(Date.parse(job.startedAt ?? job.updatedAt) - 30_000).toISOString();
  const query = new URLSearchParams({ event: 'workflow_dispatch', branch: 'main', created: '>=' + since, per_page: '100' });
  const response = await request(token, workflow + '/runs?' + query);
  if (!response.ok) throw new Error('GitHub-Läufe konnten vorübergehend nicht geprüft werden.');
  const data = await response.json() as { workflow_runs?: { display_title: string; id: number }[] };
  if (!Array.isArray(data?.workflow_runs)) throw new Error('GitHub hat keine gültige Liste von Läufen geliefert.');
  const title = job.tag + ' (' + actionFor(job) + ') · ' + job.id;
  const run = data.workflow_runs.find(candidate => candidate?.display_title === title);
  return isRunId(run?.id) ? run.id : null;
}

type RunProgress = {
  state: 'running' | 'succeeded' | 'failed' | 'cancelled';
  phase?: ReleasePhase;
  phaseStartedAt?: string;
  traffic?: ReleaseTraffic;
  message?: string;
};

type GitHubStep = { name?: string; status?: string; conclusion?: string | null; started_at?: string | null };

async function fetchRunSteps(token: string, runId: number): Promise<GitHubStep[]> {
  const response = await request(token, '/runs/' + runId + '/jobs?filter=latest');
  if (!response.ok) return [];
  const data = await response.json() as { jobs?: { name?: string; steps?: GitHubStep[] }[] } | null;
  const job = Array.isArray(data?.jobs) ? data.jobs.find(candidate => candidate?.name === 'release') : undefined;
  return Array.isArray(job?.steps) ? job.steps.filter(step => typeof step?.name === 'string') : [];
}

function asTimestamp(value?: string | null) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined;
}

function phaseFromSteps(steps: GitHubStep[], job: ReleaseJob): Pick<RunProgress, 'phase' | 'phaseStartedAt' | 'traffic'> {
  const started = (step: GitHubStep) => step.status === 'in_progress' ||
    (step.status === 'completed' && step.conclusion != null && step.conclusion !== 'skipped');
  const reached = (name: string) => steps.find(step => step.name === name && started(step));
  const from = (phase: ReleasePhase, step: GitHubStep) => ({ phase, phaseStartedAt: asTimestamp(step.started_at) });

  const restored = reached('Vorherige Version wiederherstellen');
  if (restored) return from('rollback', restored);
  const verifying = reached('Aktive Version prüfen');
  if (verifying) return from('verifying', verifying);
  const promoted = reached('Neue Version für alle aktivieren');
  if (promoted) return from('deploying', promoted);

  if (job.strategy === 'canary') {
    const split = reached('Canary-Traffic aufteilen');
    const hold = reached('Canary mit 10 % prüfen');
    if (hold || split) {
      const observed = from('canary', hold ?? split!);
      if (split?.conclusion !== 'success') return observed;
      const holdStart = asTimestamp(hold?.started_at);
      return {
        ...observed,
        traffic: { previous: 90, candidate: 10,
          holdUntil: holdStart ? new Date(Date.parse(holdStart) + canaryHoldMs).toISOString() : undefined },
      };
    }
  }
  if (job.strategy === 'blue-green') {
    const preview = reached('Vorschau der neuen Version prüfen');
    if (preview) return from('preview', preview);
  }
  if ((job.strategy ?? 'big-bang') === 'big-bang') {
    const deploy = reached('Cloudflare-Release ausführen');
    if (deploy) return from('deploying', deploy);
  }
  const preparing = steps.find(started);
  return preparing ? from('preparing', preparing) : {};
}

export async function fetchRunProgress(token: string, job: ReleaseJob): Promise<RunProgress | null> {
  const runId = job.runId;
  if (!runId) return null;
  const response = await request(token, '/runs/' + runId);
  if (!response.ok) return null;
  const run = await response.json() as { id?: number; status?: string; conclusion?: string | null } | null;
  if (run?.id !== runId || typeof run.status !== 'string') return null;
  if (run.status === 'completed' && run.conclusion === 'success') return { state: 'succeeded' };
  if (run.status === 'completed' && run.conclusion === 'cancelled') return { state: 'cancelled' };
  if (run.status !== 'completed' && run.status !== 'in_progress') return { state: 'running', phase: 'queued' };

  const steps = await fetchRunSteps(token, runId).catch(() => []);
  const progress = phaseFromSteps(steps, job);
  if (run.status === 'in_progress' || !run.conclusion) return { state: 'running', ...progress };
  const failed = steps.find(step => step.conclusion === 'failure' || step.conclusion === 'timed_out');
  return {
    state: 'failed',
    phase: progress.phase,
    phaseStartedAt: progress.phaseStartedAt,
    message: failed?.name ? 'Fehler im GitHub-Schritt „' + failed.name + '“.' : undefined,
  };
}
