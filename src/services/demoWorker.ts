import { defaultProjectName, isReleaseTag } from '../features/releases/releasePlan';

export const demoUrl = 'https://releaseflow-demo.i-rudenko108.workers.dev';
export const versionApiUrl = demoUrl + '/api/version';

export type ObservedDeployment = {
  reportedVersion: string;
  reportedCommit: string | null;
  checkedAt: string;
  source: 'demo-worker-api';
};

export async function fetchDemoVersion(signal: AbortSignal): Promise<ObservedDeployment> {
  let response: Response;
  try {
    response = await fetch(versionApiUrl, { signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]) });
  } catch {
    throw new Error('Der Demo-Worker ist zurzeit nicht erreichbar.');
  }
  if (!response.ok) throw new Error('Die Versions-API meldet einen Fehler (' + response.status + ').');

  const data = await response.json().catch(() => null) as {
    app?: unknown;
    version?: unknown;
    commit?: unknown;
    status?: unknown;
  } | null;
  if (!data || data.app !== defaultProjectName || data.status !== 'ok' ||
      typeof data.version !== 'string' || !isReleaseTag(data.version) ||
      (data.commit !== null && (typeof data.commit !== 'string' || !/^[a-f0-9]{7,40}$/i.test(data.commit)))) {
    throw new Error('Der Demo-Worker hat ungültige Versionsdaten geliefert.');
  }
  return {
    reportedVersion: data.version,
    reportedCommit: data.commit?.toLowerCase() ?? null,
    checkedAt: new Date().toISOString(),
    source: 'demo-worker-api',
  };
}
