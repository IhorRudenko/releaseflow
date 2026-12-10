# ReleaseFlow

ReleaseFlow ist ein Schulprojekt zur Planung und Nachverfolgung von Software-Releases. Das Dashboard nutzt React, TypeScript, Vite und Tailwind CSS. [ReleaseFlow öffnen](https://ihorrudenko.github.io/releaseflow/)

## Release planen

1. Unter **Neuen Release erstellen** Projektname, Version, Termin, Strategie, Beschreibung und Änderungen erfassen.
2. Den Plan speichern und in den Details die vier Punkte der **Release-Checkliste** bearbeiten. Sind alle Punkte erfüllt, erhält der Plan den Status **Bereit**.
3. Den Git-Tag, den CI-Lauf für seinen Commit und die zuletzt ausgelieferte Demo-Version prüfen. **Status aktualisieren** ruft die Daten erneut ab.

Die Pläne werden im `localStorage` der Website gespeichert. Das Dashboard liest öffentliche Informationen aus GitHub Actions und von der Versions-API des Workers. Der Zähler **Live bestätigt** prüft die beobachtete Version und den zugehörigen Git-Commit. [Demo-Repository](https://github.com/IhorRudenko/releaseflow-demo) · [Versions-API](https://releaseflow-demo.i-rudenko108.workers.dev/api/version)

## Lokal starten

Voraussetzung ist Node.js 24 oder neuer. Die gebaute Vorschau funktioniert auch im Schulordner mit `#` im Pfad.

```powershell
npm ci
npm run build
npm run preview
```

Für die Entwicklung mit Hot Reload kann `npm run dev` in einem Ordnerpfad ohne `#` verwendet werden.

## GitHub Pages

GitHub Actions prüft TypeScript und erstellt das Frontend in `dist`. Ein erfolgreicher Build von `main` veröffentlicht die Website unter `/releaseflow/`. Die Pfade der Detail- und Formularseiten werden als Hash-Routen geöffnet. [Pages-Workflow](https://github.com/IhorRudenko/releaseflow/actions/workflows/pages.yml)
