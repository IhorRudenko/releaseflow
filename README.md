# ReleaseFlow

ReleaseFlow ist ein Schulprojekt zur Planung und Nachverfolgung von Software-Releases. Das Dashboard nutzt React, TypeScript und Vite. Der zugehörige Cloudflare Worker liegt im eigenen Repository `releaseflow-demo`.

## Lokal starten

Voraussetzung ist Node.js 24 oder neuer. Der Vite-Entwicklungsserver verwendet einen Projektpfad ohne `#`.

```powershell
npm ci
npm run dev
```

`npm run build` prüft den TypeScript-Code und erstellt die Dateien für GitHub Pages im Ordner `dist`. Die lokale Vorschau funktioniert auch bei einem `#` im Ordnerpfad.

```powershell
npm run build
npm run preview
```
