import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useParams } from 'react-router';
import { ExternalLink } from '../components/ReleaseWidgets';
import { Dashboard } from '../features/releases/Dashboard';
import { ReleaseDetails } from '../features/releases/ReleaseDetails';
import { ReleaseForm } from '../features/releases/ReleaseForm';
import { emptyChecklist, getPlanStatus, type ChecklistKey, type ReleaseFields, type ReleasePlan } from '../features/releases/releasePlan';
import { demoUrl, fetchDemoVersion, type ObservedDeployment } from '../services/demoWorker';
import { ciWorkflowUrl, fetchCiRun, repositoryUrl } from '../services/github';
import { useRequest, type RequestState } from '../services/useRequest';
import { useReleaseStorage } from '../storage/releaseStorage';

function Sidebar() {
  return (
    <aside className="sidebar">
      <Link className="brand" to="/">
        <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
        <span>ReleaseFlow</span>
      </Link>
      <nav className="navigation" aria-label="Hauptnavigation">
        <NavLink to="/" end><span aria-hidden="true">▦</span> Übersicht</NavLink>
        <NavLink to="/releases/new"><span aria-hidden="true">＋</span> Neuer Release</NavLink>
      </nav>
      <div className="sidebar-resources" aria-label="Demo-Projekt">
        <p>Demo-Projekt</p>
        <ExternalLink href={repositoryUrl}>GitHub</ExternalLink>
        <ExternalLink href={ciWorkflowUrl}>Workflow</ExternalLink>
        <ExternalLink href={demoUrl}>Demo-App</ExternalLink>
      </div>
    </aside>
  );
}

function MissingPage() {
  return (
    <section className="panel missing-page">
      <h1>Release nicht gefunden</h1>
      <p>Öffne die Übersicht, um die gespeicherten Release-Pläne zu sehen.</p>
      <Link className="button button-primary" to="/">Zur Übersicht</Link>
    </section>
  );
}

type ReleaseRouteProps = {
  plans: ReleasePlan[];
  onSave: (fields: ReleaseFields, id?: string) => { id: string; error: string | null };
  worker: RequestState<ObservedDeployment>;
  revision: number;
  onChecklistChange: (id: string, key: ChecklistKey, checked: boolean) => string | null;
  onDelete: (id: string) => string | null;
  edit?: boolean;
};

function ReleaseRoute({ plans, onSave, worker, revision, onChecklistChange, onDelete, edit }: ReleaseRouteProps) {
  const { id } = useParams();
  const plan = plans.find(item => item.id === id);
  if (!plan) return <MissingPage />;
  if (edit) return <ReleaseForm key={plan.id} plan={plan} onSave={onSave} />;
  return <ReleaseDetails key={plan.id + plan.gitTag} plan={plan} worker={worker} revision={revision}
    onChecklistChange={onChecklistChange} onDelete={onDelete} />;
}

function SkipLink({ content }: { content: RefObject<HTMLElement | null> }) {
  return <button className="skip-link" type="button" onClick={() => content.current?.focus()}>Zum Inhalt springen</button>;
}

export function App() {
  const { plans, notice, updatePlans } = useReleaseStorage();
  const [revision, setRevision] = useState(0);
  const worker = useRequest(fetchDemoVersion, revision);
  const ci = useRequest(fetchCiRun, revision);
  const { pathname } = useLocation();
  const content = useRef<HTMLElement>(null);
  const checking = worker.kind === 'loading' || ci.kind === 'loading';

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  function savePlan(fields: ReleaseFields, id?: string) {
    const planId = id ?? crypto.randomUUID();
    const error = updatePlans(current => {
      if (current.some(plan => plan.id !== planId && plan.gitTag === fields.gitTag)) {
        return 'Ein Release-Plan mit diesem Git-Tag ist bereits vorhanden.';
      }
      const updatedAt = new Date().toISOString();
      if (!id) {
        return [...current, {
          ...fields, id: planId, checklist: emptyChecklist(), planStatus: 'draft', createdAt: updatedAt, updatedAt,
        }];
      }
      if (!current.some(plan => plan.id === planId)) return 'Dieser Release-Plan wurde bereits gelöscht.';
      return current.map(plan => plan.id === planId ? { ...plan, ...fields, updatedAt } : plan);
    });
    return { id: planId, error };
  }

  function changeChecklist(id: string, key: ChecklistKey, checked: boolean) {
    return updatePlans(current => {
      const existing = current.find(plan => plan.id === id);
      if (!existing || existing.planStatus === 'archived') return 'Dieser Release-Plan kann nicht aktualisiert werden.';
      const checklist = { ...existing.checklist, [key]: checked };
      return current.map(plan => plan.id === id
        ? { ...plan, checklist, planStatus: getPlanStatus(checklist), updatedAt: new Date().toISOString() }
        : plan);
    });
  }

  function deletePlan(id: string) {
    return updatePlans(current => current.filter(plan => plan.id !== id));
  }

  const releaseRouteProps = { plans, onSave: savePlan, worker, revision, onChecklistChange: changeChecklist, onDelete: deletePlan };

  return (
    <div className="app-shell">
      <SkipLink content={content} />
      <Sidebar />
      <div className="workspace">
        <header className="topbar">
          <ExternalLink href={repositoryUrl} className="project-link"><span className="project-dot" aria-hidden="true" /> releaseflow-demo</ExternalLink>
          <button className="button button-secondary refresh-button" type="button" disabled={checking}
            onClick={() => setRevision(current => current + 1)}>
            <span aria-hidden="true">↻</span> {checking ? 'Status wird geprüft' : 'Status aktualisieren'}
          </button>
        </header>
        <main className="page" ref={content} tabIndex={-1}>
          {notice && <p role="status" className="storage-notice">{notice}</p>}
          <Routes>
            <Route path="/" element={<Dashboard plans={plans} ci={ci} worker={worker} revision={revision} />} />
            <Route path="/releases/new" element={<ReleaseForm onSave={savePlan} />} />
            <Route path="/releases/:id" element={<ReleaseRoute {...releaseRouteProps} />} />
            <Route path="/releases/:id/edit" element={<ReleaseRoute {...releaseRouteProps} edit />} />
            <Route path="*" element={<MissingPage />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
