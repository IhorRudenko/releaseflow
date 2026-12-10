import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  defaultProjectName,
  formatReleaseInstant,
  isCalendarDate,
  isCloudflareVersionId,
  isDeploymentStrategy,
  isReleaseTag,
  isReleaseVersion,
  resolvePlannedTime,
  strategyLabels,
  type ReleaseFields,
  type ReleasePlan,
} from './releasePlan';

type Errors = Partial<Record<keyof ReleaseFields, string>>;
type SaveResult = { id: string; error: string | null };

function Field({ name, label, error, required, children }: {
  name: keyof ReleaseFields;
  label: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={name}>{label}{required && <span className="required-mark" aria-hidden="true"> *</span>}</label>
      {children}
      {error && <p className="field-error" id={name + '-error'}>{error}</p>}
    </div>
  );
}

export function ReleaseForm({ plan, onSave }: {
  plan?: ReleasePlan;
  onSave: (fields: ReleaseFields, id?: string) => SaveResult;
}) {
  const navigate = useNavigate();
  const [version, setVersion] = useState(plan?.version ?? '');
  const [manualTag, setManualTag] = useState<string | null>(
    plan && plan.gitTag !== 'v' + plan.version ? plan.gitTag : null,
  );
  const [errors, setErrors] = useState<Errors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [date, setDate] = useState(plan?.plannedAt ?? '');
  const [time, setTime] = useState(plan?.plannedTime?.local ?? '');
  const plannedTime = date === plan?.plannedAt && time === plan.plannedTime?.local
    ? plan.plannedTime
    : resolvePlannedTime(date, time);
  const timeZone = plannedTime?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const gitTag = manualTag ?? (version.trim() ? 'v' + version.trim() : '');
  const returnPath = plan ? '/releases/' + encodeURIComponent(plan.id) : '/';

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (name: keyof ReleaseFields) => String(data.get(name) ?? '').trim();
    const projectName = value('projectName');
    const releaseVersion = value('version');
    const tag = value('gitTag');
    const plannedAt = value('plannedAt');
    const strategy = value('strategy');
    const description = value('description');
    const rollbackGitTag = value('rollbackGitTag');
    const rollbackCloudflareVersionId = value('rollbackCloudflareVersionId');
    const nextErrors: Errors = {};

    if (!projectName) nextErrors.projectName = 'Gib einen Projektnamen ein.';
    if (!isReleaseVersion(releaseVersion)) nextErrors.version = 'Verwende eine Versionsnummer im Format 1.2.0.';
    if (!isReleaseTag(tag) || tag !== 'v' + releaseVersion) nextErrors.gitTag = 'Gib den passenden Git-Tag ein, zum Beispiel v1.2.0.';
    if (!isCalendarDate(plannedAt)) nextErrors.plannedAt = 'Wähle ein gültiges Datum.';
    if (value('plannedTime') && !plannedTime) nextErrors.plannedTime = 'Wähle eine Uhrzeit, die an diesem Datum in deiner Zeitzone existiert.';
    if (!isDeploymentStrategy(strategy)) nextErrors.strategy = 'Wähle eine Deployment-Strategie.';
    if (!description) nextErrors.description = 'Beschreibe kurz, was in diesem Release geplant ist.';
    if (rollbackGitTag && !isReleaseTag(rollbackGitTag)) nextErrors.rollbackGitTag = 'Verwende einen Git-Tag im Format v1.1.0.';
    if (rollbackCloudflareVersionId && !isCloudflareVersionId(rollbackCloudflareVersionId)) {
      nextErrors.rollbackCloudflareVersionId = 'Gib die Cloudflare-Version-ID im UUID-Format ein.';
    }

    setErrors(nextErrors);
    setSaveError(null);
    const firstError = Object.keys(nextErrors)[0];
    if (firstError || !isDeploymentStrategy(strategy)) {
      const field = form.elements.namedItem(firstError);
      if (field instanceof HTMLElement) field.focus();
      return;
    }

    const result = onSave({
      projectName,
      version: releaseVersion,
      gitTag: tag,
      description,
      changeNotes: value('changeNotes').split(/\r?\n/).map(note => note.trim()).filter(Boolean),
      plannedAt,
      plannedTime,
      strategy,
      rollbackGitTag: rollbackGitTag || undefined,
      rollbackCloudflareVersionId: rollbackCloudflareVersionId || undefined,
    }, plan?.id);
    if (result.error) {
      setSaveError(result.error);
      return;
    }
    navigate('/releases/' + encodeURIComponent(result.id));
  }

  function fieldState(name: keyof ReleaseFields) {
    return {
      'aria-invalid': Boolean(errors[name]),
      'aria-describedby': errors[name] ? name + '-error' : undefined,
    };
  }

  return (
    <div className="form-page">
      <Link className="back-link" to={returnPath}><span aria-hidden="true">←</span> {plan ? 'Release-Details' : 'Alle Releases'}</Link>
      <div className="page-heading">
        <h1>{plan ? 'Release bearbeiten' : 'Neuen Release erstellen'}</h1>
      </div>
      <form className="panel release-form" onSubmit={submit} noValidate>
        <section className="form-section" aria-label="Release-Plan">
          <h2>Release-Plan</h2>
          <div className="form-grid">
            <Field name="projectName" label="Projektname" required error={errors.projectName}>
              <input id="projectName" name="projectName" required defaultValue={plan?.projectName ?? defaultProjectName}
                {...fieldState('projectName')} />
            </Field>
            <Field name="plannedAt" label="Geplantes Datum" required error={errors.plannedAt}>
              <input id="plannedAt" name="plannedAt" type="date" required value={date}
                onChange={event => setDate(event.target.value)} {...fieldState('plannedAt')} />
            </Field>
            <Field name="plannedTime" label="Geplante Uhrzeit" error={errors.plannedTime}>
              <input id="plannedTime" name="plannedTime" type="time" value={time} onChange={event => setTime(event.target.value)}
                {...fieldState('plannedTime')}
                aria-describedby={errors.plannedTime ? 'plannedTime-hint plannedTime-error' : 'plannedTime-hint'} />
              <p id="plannedTime-hint" className="field-hint">
                {plannedTime ? formatReleaseInstant(plannedTime.instant, timeZone) + ' · ' + timeZone : 'Zeitzone ' + timeZone}
              </p>
            </Field>
            <Field name="version" label="Version" required error={errors.version}>
              <input id="version" name="version" required placeholder="1.2.0" value={version}
                onChange={event => setVersion(event.target.value)} autoComplete="off" spellCheck={false} {...fieldState('version')} />
            </Field>
            <Field name="gitTag" label="Git-Tag" required error={errors.gitTag}>
              <input id="gitTag" name="gitTag" required placeholder="v1.2.0" value={gitTag}
                onChange={event => setManualTag(event.target.value)} autoComplete="off" spellCheck={false} {...fieldState('gitTag')} />
            </Field>
            <Field name="strategy" label="Deployment-Strategie" required error={errors.strategy}>
              <select id="strategy" name="strategy" required defaultValue={plan?.strategy ?? 'big-bang'} {...fieldState('strategy')}>
                <option value="big-bang">{strategyLabels['big-bang']}</option>
                <option value="canary">{strategyLabels.canary}</option>
                <option value="blue-green">{strategyLabels['blue-green']} (Vorschau und Umschaltung)</option>
                <option value="rolling">{strategyLabels.rolling} (nur Planung)</option>
              </select>
            </Field>
          </div>
        </section>
        <section className="form-section flow-section" aria-label="Beschreibung und Änderungen">
          <Field name="description" label="Beschreibung" required error={errors.description}>
            <textarea id="description" name="description" required rows={3} defaultValue={plan?.description}
              placeholder="Was soll mit diesem Release erreicht werden?" {...fieldState('description')} />
          </Field>
          <Field name="changeNotes" label="Änderungen">
            <textarea id="changeNotes" name="changeNotes" rows={3} defaultValue={plan?.changeNotes.join('\n')}
              placeholder="Eine Änderung pro Zeile" />
          </Field>
        </section>
        <section className="form-section" aria-label="Rollback-Referenz">
          <h2>Rollback-Referenz <span className="optional">Optional</span></h2>
          <div className="form-grid">
            <Field name="rollbackGitTag" label="Stabiler Git-Tag" error={errors.rollbackGitTag}>
              <input id="rollbackGitTag" name="rollbackGitTag" defaultValue={plan?.rollbackGitTag}
                placeholder="v1.1.0" autoComplete="off" spellCheck={false} {...fieldState('rollbackGitTag')} />
            </Field>
            <Field name="rollbackCloudflareVersionId" label="Cloudflare-Version-ID" error={errors.rollbackCloudflareVersionId}>
              <input id="rollbackCloudflareVersionId" name="rollbackCloudflareVersionId"
                defaultValue={plan?.rollbackCloudflareVersionId} placeholder="ID aus Cloudflare" autoComplete="off"
                spellCheck={false} {...fieldState('rollbackCloudflareVersionId')} />
            </Field>
          </div>
        </section>
        {saveError && <p className="form-error" role="alert">{saveError}</p>}
        <div className="form-actions">
          <Link className="button button-secondary" to={returnPath}>Abbrechen</Link>
          <button className="button button-primary" type="submit">{plan ? 'Änderungen speichern' : 'Release speichern'}</button>
        </div>
      </form>
    </div>
  );
}
