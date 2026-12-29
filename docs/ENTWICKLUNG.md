# Entwicklung und Veröffentlichung

Enhed verwendet React 19, TypeScript, Vite, Tailwind CSS, Tauri 2 und SQLite. Die Oberfläche liegt in `src/`, der Rust-Code einschließlich der Datenbankmigrationen in `src-tauri/`. Beachten Sie die [Projekthinweise](../AGENTS.md) und die [Gestaltungsregeln](../DESIGN.md).

## Browser-Demo

Mit Node.js 24 und npm im Projektordner ausführen.

```sh
npm ci
npm test
npm run build
npm run dev
```

Vite verwendet Port 1420. Die Demo hält Bestandsdaten im Arbeitsspeicher und simuliert Dateizugriffe. Beim Neuladen gehen Änderungen am Bestand verloren. Verwenden Sie nur Testdaten. Unter Windows PowerShell jeweils `npm.cmd` verwenden.

## Windows-Desktop

### Voraussetzungen

* **Node.js** (getestet mit v24.x) und **npm**
  * *Hinweis zu Windows PowerShell:* Falls `npm.ps1` durch die PowerShell-ExecutionPolicy blockiert ist, stets `npm.cmd` (und `npx.cmd`) verwenden und in PowerShell 5.1 jeden Befehl einzeln ausführen.
* **Microsoft Edge WebView2 Runtime** (auf Windows 10/11 üblicherweise vorhanden)
* **Git** und **Rust-Toolchain** (inkl. C-Compiler für `rusqlite` mit `bundled`-Feature)

### Lokale Entwicklung unter Windows

Für den üblichen MSVC-Build werden die Visual Studio Build Tools mit C++ und Windows SDK benötigt. Bei einer vorhandenen GNU-Toolchain (`x86_64-pc-windows-gnu`) mit portablem MinGW-w64 (MSVCRT) vorab das MinGW-Verzeichnis in den Suchpfad aufnehmen.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm.cmd run tauri dev
```

## Vor der Veröffentlichung

1. Version in `package.json`, beiden Projekteinstiegen von `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` und dem Enhed-Eintrag in `src-tauri/Cargo.lock` abgleichen. Den Fallback in `src/lib/appVersion.ts` und die [Versionshinweise](../CHANGELOG.md) prüfen.
2. Frontend-Tests, Build und Rust-Tests ausführen. Für die Windows-Prüfung ein separates Testprofil und ausschließlich Beispieldaten verwenden. Den [Praxistest](PRAXISTEST.md) durchführen.
3. Der [Release-Workflow](../.github/workflows/release.yml) veröffentlicht beim Push eines Versions-Tags wie `v0.3.1` einen Windows-Installer und das Update-Paket. Den Tag erst nach der Freigabe auf dem geprüften Commit anlegen.
4. Der Workflow benötigt die GitHub-Actions-Secrets `TAURI_SIGNING_PRIVATE_KEY` und `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Für bestehende Installationen das bisherige Schlüsselpaar beibehalten. Der zugehörige öffentliche Schlüssel steht in der [Tauri-Konfiguration](../src-tauri/tauri.conf.json). Private Schlüssel nie ins Repository übernehmen.
5. Nach dem Release Installer, Signaturdatei und `latest.json` prüfen. Neuinstallation und Update von der vorherigen Version mit einem gesicherten Testbestand verifizieren.
