import type { ReleaseJob, ReleaseRequest } from './releaseProtocol';

const service = (import.meta.env.VITE_RELEASE_CONTROL_URL || 'https://releaseflow-control.i-rudenko108.workers.dev')
  .replace(/\/+$/, '');

export class ReleaseControlError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const timeout = AbortSignal.timeout(12_000);
  let response: Response;
  try {
    response = await fetch(service + path, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      redirect: 'error',
    });
  } catch {
    throw new ReleaseControlError('Der Veröffentlichungsdienst ist zurzeit nicht erreichbar.', 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (body as { message?: unknown } | null)?.message;
    throw new ReleaseControlError(typeof message === 'string'
      ? message : 'Der Veröffentlichungsdienst meldet einen Fehler (' + response.status + ').', response.status);
  }
  return body;
}

export async function fetchReleaseControl(signal: AbortSignal) {
  const result = await request('/health', { signal }) as { configured?: unknown } | null;
  if (typeof result?.configured !== 'boolean') throw new Error('Der Veröffentlichungsdienst konnte nicht geprüft werden.');
  return result.configured;
}

type JobAction =
  | { method: 'GET'; signal?: AbortSignal }
  | { method: 'POST'; release: ReleaseRequest }
  | { method: 'DELETE' | 'PATCH'; requestId: string };

export async function requestReleaseJob(planId: string, code: string, action: JobAction): Promise<ReleaseJob | null> {
  const path = '/v1/releases/' + encodeURIComponent(planId) +
    ('requestId' in action ? '?requestId=' + encodeURIComponent(action.requestId) : '');
  const headers: Record<string, string> = { Authorization: 'Bearer ' + code };
  if (action.method === 'POST') headers['Content-Type'] = 'application/json';
  const result = await request(path, {
    method: action.method,
    headers,
    body: action.method === 'POST' ? JSON.stringify(action.release) : undefined,
    signal: action.method === 'GET' ? action.signal : undefined,
  }) as { job?: ReleaseJob | null } | null;
  if (result?.job === undefined) throw new Error('Der Veröffentlichungsdienst hat keinen Status geliefert.');
  return result.job;
}
