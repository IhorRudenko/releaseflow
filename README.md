# ReleaseFlow

ReleaseFlow ist ein Schulprojekt zur Planung und Nachverfolgung von Software-Releases. Das Dashboard nutzt React, TypeScript, Vite und Tailwind CSS. [ReleaseFlow öffnen](https://ihorrudenko.github.io/releaseflow/)

## Release planen

1. Unter **Neuen Release erstellen** Projektname, Version, Datum, Uhrzeit, Strategie und Beschreibung erfassen. Das Formular zeigt die Zeitzone für die gewählte Uhrzeit.
2. Mit **Release speichern** den Plan speichern und in den Details alle vier Punkte der **Release-Checkliste** bestätigen. Der Status wechselt auf **Bereit**. Der Git-Tag muss im Demo-Repository auflösbar sein.
3. Unter **Veröffentlichung** oberhalb der Checkliste den **Freigabe-Code** eingeben und **Freischalten** wählen. **Zum Termin veröffentlichen** plant den Start der GitHub Actions für die gespeicherte Uhrzeit. Der Worker startet den Auftrag auch bei geschlossenem Browser. **Jetzt veröffentlichen** startet den Ablauf sofort und ersetzt einen vorgemerkten Termin desselben Plans.
4. Unter **Veröffentlichung** die Vorbereitung, das Deployment und die Live-Prüfung verfolgen. Bei Erfolg öffnet **Demo-Website öffnen** die veröffentlichte Website. Fehler werden mit einem Link zum GitHub-Lauf angezeigt, sobald GitHub den Lauf gemeldet hat. Einen vorgemerkten Termin kannst du mit **Termin absagen** aufheben.

Die Pläne werden im `localStorage` der Website gespeichert. Das Speichern und Abhaken allein startet keinen GitHub-Lauf. Der Veröffentlichungsdienst speichert freigegebene Aufträge in Cloudflare. Der Zähler **Live bestätigt** prüft die beobachtete Version und den zugehörigen Git-Commit. [Demo-Repository](https://github.com/IhorRudenko/releaseflow-demo) · [Versions-API](https://releaseflow-demo.i-rudenko108.workers.dev/api/version)

Die beiden Veröffentlichungsschaltflächen verwenden **Big Bang** für `releaseflow-demo`. GitHub Actions testet den Stand und stellt anschließend die Worker-Version für 100 % des Traffics bereit. **Manuell in GitHub öffnen** führt zum Release-Workflow. Mit Schreibzugriff auf das Demo-Repository unter **Run workflow** den Branch `main`, den bestehenden Git-Tag und die Aktion `deploy-big-bang` wählen. [Release-Workflow](https://github.com/IhorRudenko/releaseflow-demo/actions/workflows/release.yml)

## Veröffentlichungsdienst konfigurieren

Der Worker `releaseflow-control` liegt in `control/` und verwendet SQLite-basierte Durable Objects mit Alarmen. Beide Werte im Cloudflare-Worker unter **Settings → Variables and Secrets** als **Secret** hinterlegen und bereitstellen.

- `GITHUB_DISPATCH_TOKEN` ist ein Fine-grained Personal Access Token für `IhorRudenko/releaseflow-demo` mit **Actions → Read and write**. [Berechtigung für Workflow-Aufrufe](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
- `RELEASE_ACCESS_KEY` ist ein eigener zufälliger Freigabe-Code, etwa 32 Zeichen ohne Leerzeichen. Das Dashboard verwendet ihn für die aktuelle Detailansicht.

`GET /health` meldet, ob beide Werte gesetzt sind. Den Worker mit `npm ci` in `control/` installieren, mit `npm test` prüfen und bei Änderungen mit `npm run deploy` bereitstellen. [Durable Object Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) · [Worker-Secrets](https://developers.cloudflare.com/workers/configuration/secrets/#via-the-dashboard)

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
