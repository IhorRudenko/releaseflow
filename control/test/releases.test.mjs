import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Miniflare, Response } from 'miniflare';

const origin = 'https://ihorrudenko.github.io';
const code = 'local-test-release-access-only';
const headers = { Origin: origin, Authorization: 'Bearer ' + code };
const checklist = { developmentCompleted: true, codeReviewed: true, testsPassed: true, approved: true };
const commit = 'e3256634b9f0b46acbc710f1a6ce8dde9a175177';
const runs = new Map();
const dispatches = [];
const api = '/repos/IhorRudenko/releaseflow-demo/actions';
async function github(request) {
  const url = new URL(request.url);
  assert.equal(url.origin, 'https://api.github.com');
  assert.equal(request.headers.get('Authorization'), 'Bearer local-test-github-token');
  assert.equal(request.headers.get('X-GitHub-Api-Version'), '2026-03-10');
  if (url.pathname === api + '/workflows/release.yml/dispatches' && request.method === 'POST') {
    const body = await request.json();
    const id = runs.size + 1;
    const title = body.inputs.tag + ' (' + body.inputs.action + ') · ' + body.inputs.request_id;
    dispatches.push({ body, at: Date.now() });
    runs.set(id, { id, display_title: title });
    if (body.inputs.tag === 'v1.2.3') return new Response(null, { status: 503 });
    return Response.json({ workflow_run_id: id });
  }
  if (url.pathname === api + '/workflows/release.yml/runs') {
    return Response.json({ workflow_runs: [...runs.values()] });
  }
  const match = url.pathname.match(/^.*\/actions\/runs\/(\d+)(\/jobs)?$/);
  const run = match && runs.get(Number(match[1]));
  if (!run) return new Response(null, { status: 404 });
  if (match[2]) return Response.json({ jobs: [{ name: 'release', steps: run.steps ?? [] }] });
  return Response.json({ status: 'completed', conclusion: 'success', ...run });
}

const worker = new Miniflare({
  workers: [{
    config: {
      name: 'releaseflow-test',
      compatibilityDate: '2026-12-10',
      manifest: {
        mainModule: 'index.js',
        modulesRoot: process.cwd(),
        modules: { 'index.js': { type: 'esm', contents: readFileSync('dist/index.js', 'utf8') } },
      },
      env: {
        RELEASE_ACCESS_KEY: { type: 'text', value: code },
        GITHUB_DISPATCH_TOKEN: { type: 'text', value: 'local-test-github-token' },
        RELEASE_JOBS: { type: 'durable-object', worker: 'releaseflow-test', exportName: 'ReleaseCoordinator' },
      },
      exports: { ReleaseCoordinator: { type: 'durable-object', storage: 'sqlite' } },
    },
    dev: { outboundService: { type: 'fetcher', handler: github } },
  }],
});
after(() => worker.dispose());

function endpoint(planId) {
  return 'http://worker.test/v1/releases/' + planId;
}

async function submit(planId, release) {
  return worker.dispatchFetch(endpoint(planId), {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(release),
  });
}

function release(mode = 'scheduled', input = {}) {
  return {
    id: randomUUID(), strategy: 'big-bang', mode, tag: 'v1.2.0', commit, checklist,
    scheduledAt: new Date(Date.now() + 2_500).toISOString(),
    ...input,
  };
}

async function job(planId) {
  const response = await worker.dispatchFetch(endpoint(planId), { headers });
  assert.equal(response.status, 200);
  return (await response.json()).job;
}

async function until(get, match, timeout = 8_000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await get();
    if (match(value)) return value;
    await delay(200);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for release state');
}

const seen = requestId => dispatches.filter(({ body }) => body.inputs.request_id === requestId);

test('allows the production dashboard by default and rejects unauthorized or invalid plans', async () => {
  const planId = randomUUID();
  const preflight = await worker.dispatchFetch(endpoint(planId), { method: 'OPTIONS', headers: { Origin: origin } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  const hostile = await worker.dispatchFetch(endpoint(planId), { headers: { ...headers, Origin: 'https://example.test' } });
  assert.equal(hostile.status, 403);
  assert.equal(hostile.headers.get('Access-Control-Allow-Origin'), null);
  const unauthorized = await worker.dispatchFetch(endpoint(planId), { headers: { Origin: origin } });
  assert.equal(unauthorized.status, 401);
  assert.equal((await submit(planId, release('now', { checklist: { ...checklist, approved: false } }))).status, 400);
  assert.equal((await submit(planId, release('now', { strategy: 'rolling' }))).status, 400);
  assert.equal((await submit(planId, release('scheduled', { scheduledAt: new Date(Date.now() - 1_000).toISOString() }))).status, 409);
  assert.equal(await job(planId), null);
});

test('starts a scheduled job without browser traffic and reconciles the actual result', { timeout: 35_000 }, async () => {
  const planId = randomUUID();
  const input = release('scheduled', { scheduledAt: new Date(Date.now() + 1_800).toISOString() });
  const result = await submit(planId, input);
  assert.equal(result.status, 202);
  assert.equal((await result.json()).job.state, 'scheduled');
  assert.equal(seen(input.id).length, 0);
  const [dispatched] = await until(() => seen(input.id), matches => matches.length > 0);
  assert.ok(dispatched.at >= Date.parse(input.scheduledAt));
  assert.deepEqual(dispatched.body, {
    ref: 'main', inputs: { tag: input.tag, action: 'deploy-big-bang', expected_commit: commit, request_id: input.id },
  });
  assert.equal((await submit(planId, input)).status, 202);
  assert.equal(seen(input.id).length, 1);
  const completed = await until(() => job(planId), current => current.state === 'succeeded', 25_000);
  assert.ok(completed.runId > 0);
});

test('cancels the scheduled job and shields it from outdated cancellation requests', async () => {
  const planId = randomUUID();
  const input = release();
  assert.equal((await submit(planId, input)).status, 202);
  const cancel = id => worker.dispatchFetch(endpoint(planId) + '?requestId=' + id, { method: 'DELETE', headers });
  assert.equal((await cancel(randomUUID())).status, 409);
  const cancelled = await cancel(input.id);
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).job.state, 'cancelled');
  await delay(2_800);
  assert.equal(seen(input.id).length, 0);
});

test('replaces the scheduled job when releasing now and sends a retried request once', async () => {
  const planId = randomUUID();
  const planned = release();
  const immediate = release('now');
  assert.equal((await submit(planId, planned)).status, 202);
  const responses = await Promise.all([submit(planId, immediate), submit(planId, immediate)]);
  assert.deepEqual(responses.map(response => response.status), [202, 202]);
  await until(() => seen(immediate.id), matches => matches.length > 0);
  await delay(2_800);
  assert.equal(seen(planned.id).length, 0);
  assert.equal(seen(immediate.id).length, 1);
  assert.equal((await job(planId)).id, immediate.id);
});

test('finds an accepted GitHub run after an ambiguous response without repeating the start', { timeout: 30_000 }, async () => {
  const planId = randomUUID();
  const input = release('now', { tag: 'v1.2.3' });
  assert.equal((await submit(planId, input)).status, 202);
  await until(() => job(planId), current => current.state === 'dispatching');
  const confirmed = await until(() => job(planId), current => current.state === 'running', 25_000);
  assert.ok(confirmed.runId > 0);
  assert.equal(seen(input.id).length, 1);
});

test('reports successive GitHub steps and identifies the step that failed', { timeout: 35_000 }, async () => {
  const planId = randomUUID();
  const input = release('now');
  assert.equal((await submit(planId, input)).status, 202);
  const started = await until(() => job(planId), current => current.state === 'running');
  const run = runs.get(started.runId);
  run.status = 'in_progress';
  const deployment = 'Cloudflare-Release ausführen';
  const verification = 'Aktive Version prüfen';
  const runningStep = name => ({ name, status: 'in_progress', conclusion: null });
  const phase = expected => until(() => job(planId), current => current.phase === expected);

  run.steps = [runningStep('Run npm test')];
  assert.equal((await phase('preparing')).state, 'running');
  run.steps = [runningStep(deployment)];
  assert.equal((await phase('deploying')).state, 'running');
  run.steps = [runningStep(verification)];
  assert.equal((await phase('verifying')).state, 'running');

  run.status = 'completed';
  run.conclusion = 'failure';
  run.steps = [{ name: verification, status: 'completed', conclusion: 'failure' }];
  const failed = await until(() => job(planId), current => current.state === 'failed');
  assert.equal(failed.phase, 'verifying');
  assert.match(failed.message, /Aktive Version prüfen/);
});

test('preserves the request ID when reconciling a Canary dispatch', { timeout: 28_000 }, async () => {
  const planId = randomUUID();
  const input = release('now', { strategy: 'canary', tag: 'v1.2.3' });
  assert.equal((await submit(planId, input)).status, 202);
  const acknowledged = await until(() => job(planId), current => current.state === 'running', 24_000);
  assert.equal(acknowledged.strategy, 'canary');
  assert.equal(seen(input.id).length, 1);
  assert.equal(seen(input.id)[0].body.inputs.action, 'deploy-canary');
});

test('describes the real Canary timer, promotion and Blue-Green preview', { timeout: 25_000 }, async () => {
  const canaryId = randomUUID();
  const blueGreenId = randomUUID();
  const canary = release('now', { strategy: 'canary' });
  const blueGreen = release('now', { strategy: 'blue-green' });
  await Promise.all([submit(canaryId, canary), submit(blueGreenId, blueGreen)].map(async response =>
    assert.equal((await response).status, 202)));
  const [canaryJob, blueGreenJob] = await Promise.all([canaryId, blueGreenId].map(id =>
    until(() => job(id), current => current.state === 'running')));
  const canaryRun = runs.get(canaryJob.runId);
  const previewRun = runs.get(blueGreenJob.runId);
  const started = new Date().toISOString();
  canaryRun.status = previewRun.status = 'in_progress';
  canaryRun.steps = [
    { name: 'Canary-Traffic aufteilen', status: 'completed', conclusion: 'success' },
    { name: 'Canary mit 10 % prüfen', status: 'in_progress', started_at: started },
  ];
  previewRun.steps = [{ name: 'Vorschau der neuen Version prüfen', status: 'in_progress' }];
  const [limited, preview] = await Promise.all([
    until(() => job(canaryId), current => current.phase === 'canary'),
    until(() => job(blueGreenId), current => current.phase === 'preview'),
  ]);
  assert.deepEqual(limited.traffic, {
    previous: 90, candidate: 10, holdUntil: new Date(Date.parse(started) + 30_000).toISOString(),
  });
  assert.equal(limited.phaseStartedAt, started);
  assert.ok(limited.checkedAt);
  assert.equal(preview.strategy, 'blue-green');
  assert.equal(preview.traffic, undefined);
  assert.equal(seen(blueGreen.id)[0].body.inputs.action, 'deploy-blue-green');

  canaryRun.steps.push({ name: 'Neue Version für alle aktivieren', status: 'in_progress' });
  const switching = await until(() => job(canaryId), current => current.phase === 'deploying');
  assert.equal(switching.traffic, undefined);
});
