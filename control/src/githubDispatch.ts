import type { ReleaseJob, ReleaseJobState } from '../../src/services/releaseProtocol.ts';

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

export async function fetchRunResult(token: string, runId: number): Promise<ReleaseJobState | null> {
  const response = await request(token, '/runs/' + runId);
  if (!response.ok) return null;
  const run = await response.json() as { id?: number; status?: string; conclusion?: string };
  if (run?.id !== runId || run.status !== 'completed') return null;
  if (run.conclusion === 'success') return 'succeeded';
  if (run.conclusion === 'cancelled') return 'cancelled';
  return 'failed';
}
