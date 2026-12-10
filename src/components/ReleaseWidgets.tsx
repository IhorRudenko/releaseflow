import type { ReactNode } from 'react';
import { checklistItems, planStatusLabels, type PlanStatus } from '../features/releases/releasePlan';

type Tone = 'neutral' | 'good' | 'active' | 'warning' | 'bad';

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={'badge badge-' + tone}><span className="badge-dot" aria-hidden="true" />{children}</span>;
}

export function PlanBadge({ status }: { status: PlanStatus }) {
  return <Badge tone={status === 'ready' ? 'good' : 'neutral'}>{planStatusLabels[status]}</Badge>;
}

export function ExternalLink({ href, children, className = '' }: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a className={'external-link ' + className} href={href} target="_blank" rel="noopener noreferrer">
      {children}<span aria-hidden="true">↗</span>
    </a>
  );
}

export function ReadinessProgress({ completed }: { completed: number }) {
  return (
    <div className="readiness-progress">
      <progress value={completed} max={checklistItems.length} aria-label="Release-Checkliste" />
      <span>{completed}/{checklistItems.length}</span>
    </div>
  );
}
