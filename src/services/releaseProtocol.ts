import type { ReleaseChecklist } from '../features/releases/releasePlan';

export type ReleaseMode = 'scheduled' | 'now';
export type ReleasePhase = 'queued' | 'preparing' | 'deploying' | 'verifying';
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
  phase?: ReleasePhase;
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
  strategy: 'big-bang';
  checklist: ReleaseChecklist;
};

export function blocksPlanChanges(job: ReleaseJob) {
  return job.state === 'scheduled' || job.state === 'dispatching' ||
    job.state === 'running' || job.state === 'unconfirmed';
}
