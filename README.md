# ReleaseFlow

ReleaseFlow ist ein Schulprojekt zur Planung und Nachverfolgung von Software-Releases. Das Dashboard nutzt React, TypeScript, Vite und Tailwind CSS. [ReleaseFlow öffnen](https://ihorrudenko.github.io/releaseflow/)

## Release planen

1. Unter **Neuen Release erstellen** Projektname, Version, Datum, Uhrzeit, Strategie und Beschreibung erfassen. Das Formular zeigt die Zeitzone für die gewählte Uhrzeit.
2. Mit **Release speichern** den Plan speichern und in den Details alle vier Punkte der **Release-Checkliste** bestätigen. Der Status wechselt auf **Bereit**. Der Git-Tag muss im Demo-Repository auflösbar sein.
3. Unter **Veröffentlichung** oberhalb der Checkliste den **Freigabe-Code** eingeben und **Freischalten** wählen. **Zum Termin veröffentlichen** plant den Start der GitHub Actions für die gespeicherte Uhrzeit. Der Worker startet den Auftrag auch bei geschlossenem Browser. **Jetzt veröffentlichen** startet den Ablauf sofort und ersetzt einen vorgemerkten Termin desselben Plans.
4. Unter **Veröffentlichung** den aktuellen Schritt und die verstrichene Zeit verfolgen. Die Anzeige aktualisiert sich während des Laufs automatisch. Bei Erfolg öffnet **Demo-Website öffnen** die Website. Fehler zeigen den letzten Stand und den Link zum GitHub-Lauf. Mit **Termin absagen** kannst du einen vorgemerkten Start aufheben.

Die Pläne werden im `localStorage` der Website gespeichert. **Freischalten** prüft den Code und ruft den Status ab. **Jetzt veröffentlichen** und **Zum Termin veröffentlichen** übergeben den Auftrag an Cloudflare. Eine Abfrage der Versions-API zeigt die Version eines einzelnen Requests. [Demo-Repository](https://github.com/IhorRudenko/releaseflow-demo) · [Versions-API](https://releaseflow-demo.i-rudenko108.workers.dev/api/version)

| Strategie | Ablauf für `releaseflow-demo` |
|---|---|
| Big Bang | Tests, Umschaltung auf 100 % neue Version und Prüfung der öffentlichen Website. |
| Canary | 90 % bisherige Version und 10 % neue Version, mindestens 30 Sekunden Beobachtung mit Stichproben, dann Freigabe auf 100 % bei Erfolg. |
| Blue-Green per Vorschau | Die neue Version wird über ihre Cloudflare-Version-URL geprüft, während die bisherige Version öffentlich aktiv bleibt. Anschließend erfolgt die Umschaltung auf 100 %. Die Vorschau gehört zum selben Worker. |
| Rolling | Als Plan auswählbar. Für das Ersetzen einzelner Instanzen wird eine Infrastruktur mit verwaltbaren Replikaten benötigt. |

Die Wartezeit von GitHub und die Dauer der Tests hängen vom Lauf ab. Der Canary-Timer zeigt die verbleibende Mindestdauer der Beobachtung. **Manuell in GitHub öffnen** führt alternativ zum Release-Workflow. Dort den Branch `main`, den Git-Tag und die gewünschte Aktion wählen. [Release-Workflow](https://github.com/IhorRudenko/releaseflow-demo/actions/workflows/release.yml)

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
