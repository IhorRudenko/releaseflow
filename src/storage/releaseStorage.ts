import { useCallback, useEffect, useState } from 'react';
import {
  checklistItems,
  getPlanStatus,
  isCalendarDate,
  isCloudflareVersionId,
  isDeploymentStrategy,
  isPlannedTime,
  isReleaseTag,
  isReleaseVersion,
  type ReleasePlan,
} from '../features/releases/releasePlan';

const storageKey = 'releaseflow.plans.v1';

type Snapshot = {
  plans: ReleasePlan[];
  notice: string | null;
  readable: boolean;
};

function isStoredPlan(value: unknown): value is ReleasePlan {
  if (typeof value !== 'object' || value === null) return false;
  const plan = value as Partial<ReleasePlan>;
  return typeof plan.id === 'string' && plan.id.length > 0 &&
    typeof plan.projectName === 'string' && plan.projectName.trim().length > 0 &&
    typeof plan.version === 'string' && isReleaseVersion(plan.version) &&
    typeof plan.gitTag === 'string' && isReleaseTag(plan.gitTag) &&
    typeof plan.description === 'string' &&
    Array.isArray(plan.changeNotes) && plan.changeNotes.every(note => typeof note === 'string') &&
    typeof plan.plannedAt === 'string' && isCalendarDate(plan.plannedAt) &&
    (plan.plannedTime === undefined || isPlannedTime(plan.plannedTime)) &&
    (plan.releasePending === undefined || typeof plan.releasePending === 'boolean') &&
    typeof plan.strategy === 'string' && isDeploymentStrategy(plan.strategy) &&
    typeof plan.checklist === 'object' && plan.checklist !== null &&
    checklistItems.every(({ key }) => typeof plan.checklist?.[key] === 'boolean') &&
    (plan.rollbackGitTag === undefined || (typeof plan.rollbackGitTag === 'string' && isReleaseTag(plan.rollbackGitTag))) &&
    (plan.rollbackCloudflareVersionId === undefined || (typeof plan.rollbackCloudflareVersionId === 'string' &&
      isCloudflareVersionId(plan.rollbackCloudflareVersionId))) &&
    typeof plan.createdAt === 'string' && Number.isFinite(Date.parse(plan.createdAt)) &&
    typeof plan.updatedAt === 'string' && Number.isFinite(Date.parse(plan.updatedAt));
}

function readPlans(): Snapshot {
  let saved: string | null;
  try {
    saved = window.localStorage.getItem(storageKey);
  } catch {
    return { plans: [], readable: false, notice: 'Dieser Browser blockiert den lokalen Speicher.' };
  }
  if (saved === null) return { plans: [], readable: true, notice: null };

  const damaged = 'Einige gespeicherte Release-Pläne konnten nicht gelesen werden.';
  let entries: unknown;
  try {
    entries = JSON.parse(saved);
  } catch {
    return { plans: [], readable: true, notice: damaged };
  }
  if (!Array.isArray(entries)) return { plans: [], readable: true, notice: damaged };

  const ids = new Set<string>();
  const tags = new Set<string>();
  const plans: ReleasePlan[] = [];
  for (const entry of entries) {
    if (!isStoredPlan(entry) || ids.has(entry.id) || tags.has(entry.gitTag)) continue;
    ids.add(entry.id);
    tags.add(entry.gitTag);
    plans.push({
      ...entry,
      planStatus: entry.planStatus === 'archived' ? 'archived' : getPlanStatus(entry.checklist),
    });
  }
  return { plans, readable: true, notice: plans.length === entries.length ? null : damaged };
}

export function useReleaseStorage() {
  const [snapshot, setSnapshot] = useState(readPlans);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) setSnapshot(readPlans());
    }

    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const updatePlans = useCallback((change: (current: ReleasePlan[]) => ReleasePlan[] | string): string | null => {
    const current = readPlans();
    if (!current.readable) return 'Der Browser hat den Zugriff auf den lokalen Speicher gesperrt.';
    const next = change(current.plans);
    if (typeof next === 'string') return next;
    if (next === current.plans) return null;

    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      return 'Der Release-Plan konnte nicht gespeichert werden. Prüfe den lokalen Browserspeicher.';
    }
    setSnapshot({ plans: next, readable: true, notice: null });
    return null;
  }, []);

  return { plans: snapshot.plans, notice: snapshot.notice, updatePlans };
}
