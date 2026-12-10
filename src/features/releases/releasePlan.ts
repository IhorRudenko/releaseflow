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

export type ReleaseFields = {
  projectName: string;
  version: string;
  gitTag: string;
  description: string;
  changeNotes: string[];
  plannedAt: string;
  strategy: DeploymentStrategy;
  rollbackGitTag?: string;
  rollbackCloudflareVersionId?: string;
};

export type ReleasePlan = ReleaseFields & {
  id: string;
  checklist: ReleaseChecklist;
  planStatus: PlanStatus;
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
