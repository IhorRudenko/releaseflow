import { defaultProjectName } from '../features/releases/releasePlan';

const slug = 'IhorRudenko/' + defaultProjectName;
const api = 'https://api.github.com/repos/' + slug;
export const repositoryUrl = 'https://github.com/' + slug;
export const ciWorkflowUrl = repositoryUrl + '/actions/workflows/ci.yml';
export const releaseWorkflowUrl = repositoryUrl + '/actions/workflows/release.yml';

export type GitHubRun = {
  id: number;
  title: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  headSha: string;
  createdAt: string;
};

const fullSha = /^[a-f0-9]{40}$/i;

export function tagUrl(tag: string) {
  return repositoryUrl + '/tree/' + encodeURIComponent(tag);
}

export function commitUrl(sha: string) {
  return repositoryUrl + '/commit/' + encodeURIComponent(sha);
}

export function isCommitSha(value: unknown): value is string {
  return typeof value === 'string' && fullSha.test(value);
}

async function githubRequest(path: string, signal: AbortSignal) {
  try {
    return await fetch(api + path, { signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]) });
  } catch {
    throw new Error('GitHub ist zurzeit nicht erreichbar.');
  }
}

async function githubBody(response: Response): Promise<unknown> {
  if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
    throw new Error('Das GitHub-API-Limit ist erreicht. Versuche es später erneut.');
  }
  if (!response.ok) throw new Error('GitHub meldet einen Fehler (' + response.status + ').');
  try {
    return await response.json();
  } catch {
    throw new Error('GitHub hat keine gültigen Daten geliefert.');
  }
}

function gitTarget(payload: unknown) {
  const data = payload as { object?: { sha?: unknown; type?: unknown } } | null;
  if (!isCommitSha(data?.object?.sha) || typeof data?.object?.type !== 'string') {
    throw new Error('GitHub hat keine gültige Git-Referenz geliefert.');
  }
  return { sha: data.object.sha.toLowerCase(), type: data.object.type };
}

export async function fetchTagCommit(tag: string, signal: AbortSignal): Promise<string | null> {
  const response = await githubRequest('/git/ref/tags/' + encodeURIComponent(tag), signal);
  if (response.status === 404) return null;
  let target = gitTarget(await githubBody(response));
  const seen = new Set<string>();

  while (target.type === 'tag') {
    if (seen.has(target.sha)) throw new Error('GitHub meldet einen ungültigen Tag-Verweis.');
    seen.add(target.sha);
    const annotated = await githubRequest('/git/tags/' + target.sha, signal);
    target = gitTarget(await githubBody(annotated));
  }
  if (target.type !== 'commit') throw new Error('Dieser Git-Tag verweist auf keinen Commit.');
  return target.sha;
}

export async function fetchCiRun(signal: AbortSignal, headSha?: string): Promise<GitHubRun | null> {
  const query = new URLSearchParams({ per_page: '1' });
  if (headSha) query.set('head_sha', headSha);
  const response = await githubRequest('/actions/workflows/ci.yml/runs?' + query, signal);
  const result = await githubBody(response) as { workflow_runs?: unknown } | null;
  if (!Array.isArray(result?.workflow_runs)) throw new Error('GitHub hat keine gültige Liste von CI-Läufen geliefert.');
  if (result.workflow_runs.length === 0) return null;

  const run = result.workflow_runs[0];
  if (!run || !Number.isSafeInteger(run.id) || run.id <= 0 ||
      typeof run.display_title !== 'string' || typeof run.status !== 'string' ||
      (typeof run.conclusion !== 'string' && run.conclusion !== null) ||
      !isCommitSha(run.head_sha) || typeof run.created_at !== 'string' ||
      !Number.isFinite(Date.parse(run.created_at))) {
    throw new Error('GitHub hat keinen gültigen CI-Lauf geliefert.');
  }
  const runSha = run.head_sha.toLowerCase();
  if (headSha && headSha !== runSha) return null;
  return {
    id: run.id,
    title: run.display_title,
    status: run.status,
    conclusion: run.conclusion,
    htmlUrl: repositoryUrl + '/actions/runs/' + run.id,
    headSha: runSha,
    createdAt: run.created_at,
  };
}
