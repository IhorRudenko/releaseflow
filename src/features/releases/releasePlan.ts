export const checklistItems = [
  { key: 'developmentCompleted', label: 'Entwicklung abgeschlossen' },
  { key: 'codeReviewed', label: 'Code Review' },
  { key: 'testsPassed', label: 'Tests erfolgreich' },
  { key: 'approved', label: 'Freigabe erteilt' },
] as const;

export const strategyLabels = {
  'big-bang': 'Big Bang',
  canary: 'Canary',
  'blue-green': 'Blue-Green',
  rolling: 'Rolling',
} as const;

export const planStatusLabels = {
  draft: 'Entwurf',
  ready: 'Bereit',
  archived: 'Archiviert',
} as const;

export type ChecklistKey = (typeof checklistItems)[number]['key'];
export type ReleaseChecklist = Record<ChecklistKey, boolean>;
export type DeploymentStrategy = keyof typeof strategyLabels;
export type PlanStatus = keyof typeof planStatusLabels;

type PlannedTime = { local: string; instant: string; timeZone: string };

export type ReleaseFields = {
  projectName: string;
  version: string;
  gitTag: string;
  description: string;
  changeNotes: string[];
  plannedAt: string;
  plannedTime?: PlannedTime;
  strategy: DeploymentStrategy;
  rollbackGitTag?: string;
  rollbackCloudflareVersionId?: string;
};

export type ReleasePlan = ReleaseFields & {
  id: string;
  checklist: ReleaseChecklist;
  planStatus: PlanStatus;
  releasePending?: boolean;
  createdAt: string;
  updatedAt: string;
};

export const defaultProjectName = 'releaseflow-demo';

const releaseVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const cloudflareVersionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function isReleaseVersion(value: string) {
  return releaseVersion.test(value);
}

export function isReleaseTag(value: string) {
  return value.startsWith('v') && isReleaseVersion(value.slice(1));
}

export function isCloudflareVersionId(value: string) {
  return cloudflareVersionId.test(value);
}

export function isDeploymentStrategy(value: string): value is DeploymentStrategy {
  return Object.hasOwn(strategyLabels, value);
}

export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function resolvePlannedTime(date: string, local: string): PlannedTime | undefined {
  if (!isCalendarDate(date) || !clockTime.test(local)) return undefined;
  const instant = new Date(date + 'T' + local);
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = local.split(':').map(Number);
  if (instant.getFullYear() !== year || instant.getMonth() + 1 !== month || instant.getDate() !== day ||
      instant.getHours() !== hour || instant.getMinutes() !== minute) return undefined;
  return { local, instant: instant.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

export function isPlannedTime(value: unknown): value is PlannedTime {
  if (!value || typeof value !== 'object') return false;
  const time = value as Partial<PlannedTime>;
  if (typeof time.local !== 'string' || !clockTime.test(time.local) ||
      typeof time.instant !== 'string' || !Number.isFinite(Date.parse(time.instant)) ||
      new Date(time.instant).toISOString() !== time.instant || typeof time.timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('de-DE', { timeZone: time.timeZone });
    return true;
  } catch {
    return false;
  }
}

export function emptyChecklist(): ReleaseChecklist {
  return { developmentCompleted: false, codeReviewed: false, testsPassed: false, approved: false };
}

export function completedChecks(checklist: ReleaseChecklist) {
  return checklistItems.filter(({ key }) => checklist[key]).length;
}

export function getPlanStatus(checklist: ReleaseChecklist): PlanStatus {
  return completedChecks(checklist) === checklistItems.length ? 'ready' : 'draft';
}

const planDate = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatPlannedDate(value: string) {
  return planDate.format(new Date(value + 'T00:00:00Z'));
}

export function formatReleaseInstant(instant: string, timeZone?: string) {
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'shortOffset',
  }).format(new Date(instant));
}

export function formatReleaseDate({ plannedAt, plannedTime }: ReleaseFields) {
  return plannedTime ? formatReleaseInstant(plannedTime.instant, plannedTime.timeZone) : formatPlannedDate(plannedAt);
}
