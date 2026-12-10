import type { ReleaseJob, ReleasePhase } from '../../src/services/releaseProtocol.ts';

const gitHub = 'https://api.github.com/repos/IhorRudenko/releaseflow-demo/actions';
const workflow = '/workflows/release.yml';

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
      inputs: { tag: job.tag, action: 'deploy-big-bang', expected_commit: job.commit, request_id: job.id },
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
  const title = job.tag + ' (deploy-big-bang) · ' + job.id;
  const run = data.workflow_runs.find(candidate => candidate?.display_title === title);
  return isRunId(run?.id) ? run.id : null;
}

type RunProgress = {
  state: 'running' | 'succeeded' | 'failed' | 'cancelled';
  phase?: ReleasePhase;
  message?: string;
};

type GitHubStep = { name?: string; status?: string; conclusion?: string | null };

async function fetchRunSteps(token: string, runId: number): Promise<GitHubStep[]> {
  const response = await request(token, '/runs/' + runId + '/jobs?filter=latest');
  if (!response.ok) return [];
  const data = await response.json() as { jobs?: { name?: string; steps?: GitHubStep[] }[] } | null;
  const job = Array.isArray(data?.jobs) ? data.jobs.find(candidate => candidate?.name === 'release') : undefined;
  return Array.isArray(job?.steps) ? job.steps.filter(step => typeof step?.name === 'string') : [];
}

function phaseFromSteps(steps: GitHubStep[]): ReleasePhase | undefined {
  const reached = (name: string) => steps.some(step => step.name === name &&
    (step.status === 'in_progress' || (step.status === 'completed' && step.conclusion !== 'skipped')));

  if (reached('Aktive Version prüfen')) return 'verifying';
  if (reached('Cloudflare-Release ausführen')) return 'deploying';
  if (steps.some(step => step.status === 'in_progress' || step.conclusion === 'success' || step.conclusion === 'failure')) {
    return 'preparing';
  }
}

export async function fetchRunProgress(token: string, runId: number): Promise<RunProgress | null> {
  const response = await request(token, '/runs/' + runId);
  if (!response.ok) return null;
  const run = await response.json() as { id?: number; status?: string; conclusion?: string | null } | null;
  if (run?.id !== runId || typeof run.status !== 'string') return null;
  if (run.status === 'completed' && run.conclusion === 'success') return { state: 'succeeded' };
  if (run.status === 'completed' && run.conclusion === 'cancelled') return { state: 'cancelled' };
  if (run.status !== 'completed' && run.status !== 'in_progress') return { state: 'running', phase: 'queued' };

  const steps = await fetchRunSteps(token, runId).catch(() => []);
  const phase = phaseFromSteps(steps);
  if (run.status === 'in_progress' || !run.conclusion) return { state: 'running', phase };
  const failed = steps.find(step => step.conclusion === 'failure' || step.conclusion === 'timed_out');
  return {
    state: 'failed',
    phase,
    message: failed?.name ? 'Fehler im GitHub-Schritt „' + failed.name + '“.' : undefined,
  };
}
