import type { ReleaseChecklist } from '../features/releases/releasePlan';

export type ReleaseMode = 'scheduled' | 'now';
export type AutomatedStrategy = 'big-bang' | 'canary' | 'blue-green';
export type ReleasePhase = 'queued' | 'preparing' | 'preview' | 'canary' | 'deploying' | 'verifying' | 'rollback';
export type ReleaseTraffic = { previous: number; candidate: number; holdUntil?: string };

export function isAutomatedStrategy(value: unknown): value is AutomatedStrategy {
  return value === 'big-bang' || value === 'canary' || value === 'blue-green';
}
export type ReleaseJobState =
  | 'scheduled'
  | 'dispatching'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'unconfirmed';

export type ReleaseJob = {
  id: string;
  tag: string;
  commit: string;
  mode: ReleaseMode;
  runAt: string;
  state: ReleaseJobState;
  strategy?: AutomatedStrategy;
  phase?: ReleasePhase;
  phaseStartedAt?: string;
  checkedAt?: string;
  traffic?: ReleaseTraffic;
  runId?: number;
  startedAt?: string;
  message?: string;
  updatedAt: string;
};

export type ReleaseRequest = {
  id: string;
  tag: string;
  commit: string;
  mode: ReleaseMode;
  scheduledAt?: string;
  strategy: AutomatedStrategy;
  checklist: ReleaseChecklist;
};

export function blocksPlanChanges(job: ReleaseJob) {
  return job.state === 'scheduled' || job.state === 'dispatching' ||
    job.state === 'running' || job.state === 'unconfirmed';
}
