import { DurableObject } from 'cloudflare:workers';
import { checklistItems, isReleaseTag } from '../../src/features/releases/releasePlan.ts';
import { isAutomatedStrategy, type ReleaseJob, type ReleaseJobState, type ReleaseRequest } from '../../src/services/releaseProtocol.ts';
import { DispatchRejected, dispatchRelease, fetchRunProgress, findReleaseRun } from './githubDispatch.ts';

type Env = {
  DASHBOARD_ORIGIN?: string;
  RELEASE_JOBS: DurableObjectNamespace<ReleaseCoordinator>;
  RELEASE_ACCESS_KEY?: string;
  GITHUB_DISPATCH_TOKEN?: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const pathPattern = /^\/v1\/releases\/([^/]+)$/;
const defaultDashboardOrigin = 'https://ihorrudenko.github.io';
const accessKey = /^[\x21-\x7e]{24,128}$/;
const sha = /^[0-9a-f]{40}$/;
const progressInterval = 3_000;
const checkAfter = 20_000;
const confirmWithin = 150_000;
const jobKey = 'release';
const encoder = new TextEncoder();

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function problem(message: string, status: number) {
  return json({ message }, status);
}

function configured(env: Env) {
  return Boolean(env.GITHUB_DISPATCH_TOKEN && accessKey.test(env.RELEASE_ACCESS_KEY ?? ''));
}

async function authorized(request: Request, key: string) {
  const header = request.headers.get('Authorization') ?? '';
  if (!header.startsWith('Bearer ')) return false;
  const candidate = header.slice(7);
  if (!accessKey.test(candidate)) return false;
  const [presented, expected] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(candidate)),
    crypto.subtle.digest('SHA-256', encoder.encode(key)),
  ]);
  return crypto.subtle.timingSafeEqual(presented, expected);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const cors = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
    if (origin && origin === (env.DASHBOARD_ORIGIN ?? defaultDashboardOrigin)) {
      cors.set('Access-Control-Allow-Origin', origin);
    }

    async function route(): Promise<Response> {
      if (origin && !cors.has('Access-Control-Allow-Origin')) return problem('Diese Herkunft ist nicht zugelassen.', 403);
      const planId = url.pathname.match(pathPattern)?.[1];
      if (request.method === 'OPTIONS' && (url.pathname === '/health' || (planId && uuid.test(planId)))) {
        cors.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, PATCH, OPTIONS');
        cors.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        cors.set('Access-Control-Max-Age', '600');
        return new Response(null, { status: 204 });
      }
      if (url.pathname === '/health' && request.method === 'GET') return json({ configured: configured(env) });
      if (!planId || !uuid.test(planId)) return problem('Release-Plan nicht gefunden.', 404);
      if (!configured(env)) return problem('Der Veröffentlichungsdienst ist noch nicht eingerichtet.', 503);
      if (!await authorized(request, env.RELEASE_ACCESS_KEY!)) return problem('Der Freigabe-Code ist ungültig.', 401);
      return env.RELEASE_JOBS.getByName(planId).fetch(request);
    }

    let response: Response;
    try {
      response = await route();
    } catch {
      response = problem('Der Veröffentlichungsdienst ist vorübergehend nicht erreichbar.', 503);
    }
    const headers = new Headers(response.headers);
    cors.forEach((value, name) => headers.set(name, value));
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<Env>;

async function readRelease(request: Request): Promise<ReleaseRequest | null> {
  let value: Partial<ReleaseRequest> | null;
  try {
    let body = '';
    const reader = request.body?.pipeThrough(new TextDecoderStream()).getReader();
    if (!reader) return null;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      body += part.value;
      if (body.length > 4096) {
        await reader.cancel();
        return null;
      }
    }
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (!value || typeof value.id !== 'string' || !uuid.test(value.id) ||
      typeof value.tag !== 'string' || value.tag.length > 64 || !isReleaseTag(value.tag) ||
      typeof value.commit !== 'string' || !sha.test(value.commit) ||
      (value.mode !== 'now' && value.mode !== 'scheduled') || !isAutomatedStrategy(value.strategy) ||
      !checklistItems.every(({ key }) => value.checklist?.[key] === true)) return null;
  if (value.mode === 'scheduled' && (typeof value.scheduledAt !== 'string' ||
      !Number.isFinite(Date.parse(value.scheduledAt)) ||
      new Date(value.scheduledAt).toISOString() !== value.scheduledAt)) return null;
  return value as ReleaseRequest;
}

function runningCheckDelay(job: ReleaseJob) {
  const elapsed = Date.now() - Date.parse(job.startedAt ?? job.updatedAt);
  if (elapsed < 120_000) return progressInterval;
  if (elapsed < 600_000) return checkAfter;
  return elapsed < 3_600_000 ? 60_000 : 300_000;
}

export class ReleaseCoordinator extends DurableObject<Env> {
  async fetch(request: Request) {
    switch (request.method) {
      case 'GET': {
        const job = await this.ctx.storage.get<ReleaseJob>(jobKey);
        if (job?.state !== 'unconfirmed') return json({ job: job ?? null });
        await this.reconcileUnconfirmed(job);
        return json({ job: await this.ctx.storage.get<ReleaseJob>(jobKey) ?? null });
      }
      case 'POST':
        return this.enqueue(request);
      case 'DELETE':
        return this.cancel(new URL(request.url).searchParams.get('requestId'));
      case 'PATCH':
        return this.closeUnconfirmed(new URL(request.url).searchParams.get('requestId'));
      default:
        return problem('Diese Methode ist nicht verfügbar.', 405);
    }
  }

  private async enqueue(request: Request) {
    const input = await readRelease(request);
    if (!input) return problem('Git-Tag, Commit, Strategie oder Checkliste sind ungültig.', 400);
    const outcome = await this.ctx.storage.transaction(async storage => {
      const current = await storage.get<ReleaseJob>(jobKey);
      const receipt = 'request:' + input.id;
      if (await storage.get<boolean>(receipt)) return { job: current };
      if (current?.state === 'dispatching' || current?.state === 'running' || current?.state === 'unconfirmed' ||
          (current?.state === 'scheduled' && (current.mode === 'now' || input.mode === 'scheduled'))) {
        return { error: 'Für diesen Plan ist bereits eine Veröffentlichung vorgemerkt oder in Bearbeitung.' };
      }
      const now = Date.now();
      const due = input.mode === 'scheduled' ? Date.parse(input.scheduledAt!) : now;
      if (input.mode === 'scheduled' && due <= now) return { error: 'Der Veröffentlichungszeitpunkt liegt in der Vergangenheit.' };
      const job: ReleaseJob = {
        id: input.id, tag: input.tag, commit: input.commit, mode: input.mode, strategy: input.strategy,
        runAt: new Date(due).toISOString(), state: 'scheduled', updatedAt: new Date(now).toISOString(),
      };
      await storage.put({ [jobKey]: job, [receipt]: true });
      await storage.setAlarm(due);
      return { job };
    });
    return outcome.error ? problem(outcome.error, 409) : json({ job: outcome.job ?? null }, 202);
  }

  private async cancel(id: string | null) {
    const outcome = await this.ctx.storage.transaction(async storage => {
      const current = await storage.get<ReleaseJob>(jobKey);
      if (!current || current.id !== id) return null;
      if (current.state === 'cancelled') return current;
      if (current.state !== 'scheduled' || current.mode !== 'scheduled') return null;
      const job: ReleaseJob = { ...current, state: 'cancelled', updatedAt: new Date().toISOString() };
      await storage.put(jobKey, job);
      await storage.deleteAlarm();
      return job;
    });
    return outcome ? json({ job: outcome }) : problem('Der Termin kann jetzt nicht mehr abgesagt werden.', 409);
  }

  private async closeUnconfirmed(id: string | null) {
    const current = await this.ctx.storage.get<ReleaseJob>(jobKey);
    if (!current || current.id !== id || current.state !== 'unconfirmed') {
      return problem('Dieser Start wartet nicht auf eine manuelle Prüfung.', 409);
    }
    const runId = await findReleaseRun(this.env.GITHUB_DISPATCH_TOKEN!, current);
    if (runId) {
      await this.transition(current, 'running', { runId, message: undefined }, progressInterval);
      return problem('Ein passender GitHub-Lauf wurde gefunden. Aktualisiere den Status.', 409);
    }
    const job = await this.transition(current, 'failed', { message: 'Der unbestätigte Start wurde manuell abgeschlossen.' });
    return job ? json({ job }) : problem('Der Startstatus hat sich bereits geändert.', 409);
  }

  private async transition(from: ReleaseJob, state: ReleaseJobState,
    changes: Partial<Pick<ReleaseJob, 'runId' | 'startedAt' | 'phase' | 'phaseStartedAt' | 'checkedAt' | 'traffic' | 'message'>> = {}, delay?: number) {
    return this.ctx.storage.transaction(async storage => {
      const current = await storage.get<ReleaseJob>(jobKey);
      if (current?.id !== from.id || current.state !== from.state || current.updatedAt !== from.updatedAt) return null;
      const job = { ...current, ...changes, state, updatedAt: new Date().toISOString() };
      await storage.put(jobKey, job);
      if (delay === undefined) await storage.deleteAlarm();
      else await storage.setAlarm(Date.now() + delay);
      return job;
    });
  }

  private async reconcileUnconfirmed(job: ReleaseJob) {
    const runId = await findReleaseRun(this.env.GITHUB_DISPATCH_TOKEN!, job);
    if (runId) await this.transition(job, 'running', { runId, message: undefined }, progressInterval);
  }

  async alarm() {
    const claim = await this.ctx.storage.transaction(async storage => {
      const job = await storage.get<ReleaseJob>(jobKey);
      if (!job) return null;
      const now = Date.now();
      if (job.state === 'scheduled') {
        const due = Date.parse(job.runAt);
        if (due > now) {
          await storage.setAlarm(due);
          return null;
        }
        const startedAt = new Date(now).toISOString();
        const claimed: ReleaseJob = { ...job, state: 'dispatching', startedAt, updatedAt: startedAt };
        await storage.put(jobKey, claimed);
        await storage.setAlarm(now + checkAfter);
        return { job: claimed, send: true };
      }
      if (job.state === 'dispatching' || job.state === 'running') {
        await storage.setAlarm(now + (job.state === 'running' ? runningCheckDelay(job) : checkAfter));
        return { job, send: false };
      }
      return null;
    });
    if (!claim) return;
    const { job, send } = claim;
    const token = this.env.GITHUB_DISPATCH_TOKEN;
    if (!token) {
      if (send) await this.transition(job, 'failed', { message: 'Der GitHub-Token fehlt im Veröffentlichungsdienst.' });
      return;
    }
    if (send) {
      try {
        const runId = await dispatchRelease(token, job);
        await this.transition(job, 'running', { runId }, progressInterval);
      } catch (error) {
        if (error instanceof DispatchRejected) {
          await this.transition(job, 'failed', { message: error.message });
        }
        // The watchdog reconciles an ambiguous response by request ID before allowing another start.
      }
      return;
    }
    if (job.state === 'dispatching') {
      const runId = await findReleaseRun(token, job).catch(() => null);
      if (runId) await this.transition(job, 'running', { runId }, progressInterval);
      else if (Date.now() - Date.parse(job.startedAt!) >= confirmWithin) {
        await this.transition(job, 'unconfirmed', { message: 'Der Start konnte bei GitHub noch nicht bestätigt werden.' });
      }
      return;
    }
    if (job.runId) {
      const progress = await fetchRunProgress(token, job).catch(() => null);
      if (!progress) return;
      const phase = progress.phase ?? job.phase;
      const phaseStartedAt = progress.phaseStartedAt ?? (phase === job.phase ? job.phaseStartedAt : undefined);
      const changes = { phase, phaseStartedAt, checkedAt: new Date().toISOString(), traffic: progress.traffic };
      if (progress.state === 'running') {
        await this.transition(job, 'running', changes, runningCheckDelay(job));
        return;
      }
      await this.transition(job, progress.state, { ...changes, message: progress.message });
    }
  }
}
