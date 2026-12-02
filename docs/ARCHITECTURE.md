# FluxDrop Architecture & Audit Summary

## Overview

FluxDrop follows Electron's multi-process isolation model with strictly typed IPC contracts, pure domain helpers for `yt-dlp` orchestration, and local JSON persistence under Electron's `userData` directory.

```text
+----------------------------------+       IPC (contextBridge)       +-----------------------------------+
| Sandboxed Renderer               | <-----------------------------> | Electron Main Process             |
| src/renderer/{index.html,        |   window.api                    | src/main/main.ts                  |
|   styles.css, renderer.ts}       |   - video:getInfo (invoke)      | - BrowserWindow (sandbox: true)   |
| - Strict CSP                     |   - system:checkDependencies    | - will-navigate / popup denial    |
| - No Node / CommonJS globals     |   - preferences / dialog /      | - dialog & shell IPC handlers     |
+----------------------------------+     shell / history / download  +-----------------+-----------------+
                                                                                       |
                                                       +-------------------------------+-------------------------------+
                                                       |                                                               |
                                                       v                                                               v
                                     +-----------------------------------+                           +-----------------------------------+
                                     | DownloadService                   |                           | JsonStorageStore                  |
                                     | src/services/downloadService.ts   |                           | src/services/storageService.ts    |
                                     | + src/services/ytdlpUtils.ts      |                           | - preferences.json                |
                                     | - URL & flag-injection guards     |                           | - history.json (capped at 100)    |
                                     | - Line-buffered stdout/stderr     |                           +-----------------------------------+
                                     | - Multi-phase progress & cancel   |
                                     +-----------------------------------+
```

## Process Boundaries & Shared Contracts

- **`src/types/api.d.ts`**: Ambient declaration file defining `FluxDropApi`, `Window['api']`, `VideoInfo`, `DownloadOptions`, `UserPreferences`, `DownloadHistoryItem`, and IPC payloads. Keeping this file free of top-level `import`/`export` statements ensures `renderer.ts` compiles cleanly without emitting `exports` or `require` globals.
- **`src/preload/preload.ts`**: Uses `contextBridge.exposeInMainWorld('api', api)` typed against `FluxDropApi`. Only imports `electron`, making it compatible with `sandbox: true`.
- **`src/main/main.ts`**: Configures `BrowserWindow` with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, denies `setWindowOpenHandler`, and prevents `will-navigate` outside the bundled `index.html`.

## Core Services

- **`src/services/ytdlpUtils.ts`** (pure, Electron-free domain logic):
  - `validateVideoUrl`: Enforces `http:`/`https:`, rejects leading `-` (CLI flag injection), restricts hostnames to YouTube domains (`youtube.com`, `youtu.be`, `youtube-nocookie.com`), and blocks playlist-only links.
  - `buildDownloadArgs`: Prioritizes `mp3` extraction over prior video `formatId` selections, avoids appending `+bestaudio` to muxed streams (`formatHasAudio === true`), supports all presets (`2160`, `1440`, `1080`, `720`, `480`, `auto`), adds `--no-playlist`, `--no-overwrites`, `--print after_move:FLUXDROP_FILE:%(filepath)s`, and places `--` before the URL.
  - `parseProgressLine` & `updatePhaseFromLine`: Parses `--progress-template` output and tracks transitions across video download, audio download, `[Merger]`, `[ExtractAudio]`, and final file paths.
  - `mapYtDlpError`: Classifies `yt-dlp`/`ffmpeg` stderr into `SYSTEM_ERROR`, `INVALID_URL`, `UNAVAILABLE_VIDEO`, `NETWORK_ERROR`, or `UNKNOWN`.
  - `terminateProcessTree`: Uses `taskkill /pid <pid> /T /F` on Windows and process-group `SIGTERM` on POSIX systems.
- **`src/services/downloadService.ts`**: Coordinates `yt-dlp` and `ffmpeg` binary probing (`checkDependencies`), metadata fetching (`getVideoInfo`), line-buffered downloads (`startDownload`), and cancellation with best-effort `.part`/`.ytdl` cleanup (`cancelDownload`).
- **`src/services/storageService.ts`**: Manages `preferences.json` and `history.json` in `app.getPath('userData')`.

## Audit Fixes Implemented (Issues #1–#5)

1. **Issue #1 (`video:getInfo` IPC & UI State)**: Added `video:getInfo` in `preload.ts` and `main.ts`, `error` listener and defensive format parsing in `getVideoInfo`, shared `Window.api` types, cached metadata toggling via `updateFormatChips()`, `selectedFormatId` resets, and disabled `#quality-dropdown` in MP3 mode.
2. **Issue #2 (Download Args, 480p, Multi-Phase Progress & Cancel)**: Fixed MP3 precedence and muxed stream audio duplication, added `480p` preset support, added line-buffered stdout parsing with phase indicators, reset progress UI per download, and switched cancellation to emit `Cancelled` with full process-tree termination.
3. **Issue #3 (Security & Error Taxonomy)**: Added URL validation and `--` flag-injection protection, enabled `sandbox: true` with navigation/popup blocks and CSP, mapped `stderr` to `StructuredError`, and added `yt-dlp`/`ffmpeg` startup checks.
4. **Issue #4 (Desktop UX & Accessibility)**: Added folder picker (`dialog.showOpenDialog`), preference & history persistence, post-download `Show in Folder` / `Open File` actions, accessible `<button>` format chips, `aria-label`s, `for`/`id` label bindings, and `ffmpeg` prerequisite docs.
5. **Issue #5 (Tests, Build, CI & License)**: Added 16 unit tests under `tests/`, isolated `tsconfig.renderer.json` and cross-platform `scripts/copy-assets.mjs`, configured ESLint v9, GitHub Actions CI, `electron-builder` targets/icons, and MIT `LICENSE`.
