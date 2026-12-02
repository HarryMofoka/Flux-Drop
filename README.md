# FluxDrop

FluxDrop is a fast, clean, and intentional desktop downloader for YouTube, built with Electron and powered by `yt-dlp`. It provides a frameless dark interface with video metadata previews, format/resolution control, multi-phase progress tracking, output folder customization, and persistent download history.

## Features

- **Fast Downloads**: Leverages `yt-dlp` with deterministic format selection and `--no-overwrites` protection.
- **Smart Metadata Preview**: Debounced URL inspection fetches thumbnails, titles, uploaders, and selectable video/audio format chips with cached mode toggling.
- **4K, QHD, HD & SD Presets**: Supports `Auto`, `2160p`, `1440p`, `1080p`, `720p`, and `480p` MP4 presets without redundant audio downloads on muxed streams.
- **MP3 Audio Extraction**: Converts videos to MP3 cleanly (prioritizing audio mode over prior video format selections).
- **Multi-Phase Progress Dashboard**: Line-buffered progress parsing surfaces distinct download phases (`Downloading video...`, `Downloading audio...`, `Merging video & audio...`, `Converting to MP3...`) alongside percentage, speed, and ETA.
- **Custom Output Folder & Post-Download Actions**: Choose and persist your save directory, reveal finished downloads in your file manager (`Show in Folder`), or open them directly.
- **Persistent Download History**: Inspect past downloads, reopen or reveal files, remove individual entries, or clear history.
- **Security Hardened**: Sandboxed Electron renderer (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), strict Content Security Policy, navigation/popup guards, YouTube URL validation, and `yt-dlp` `--` flag-injection protection.

## Tech Stack

- **Desktop Runtime**: [Electron](https://www.electronjs.org/) (`^40.4.1`)
- **Language**: TypeScript (`^5.9.3`) with isolated Main/Preload (`CommonJS`) and Renderer (`ES2020`) builds
- **Frontend**: HTML5, Vanilla CSS, TypeScript
- **Media Engine**: [yt-dlp](https://github.com/yt-dlp/yt-dlp) & [ffmpeg](https://ffmpeg.org/)
- **Testing & Linting**: Node.js built-in test runner (`node:test`), ESLint v9, GitHub Actions CI

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v20 or v22 LTS recommended)
- [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) installed and available on your system `PATH`
- [ffmpeg](https://ffmpeg.org/download.html) installed and available on your system `PATH` (required for merging high-resolution MP4 video+audio streams and extracting Audio MP3 files)

> FluxDrop runs completely locally without external API keys or `.env` configuration. On startup, the app checks whether `yt-dlp` and `ffmpeg` are available on `PATH` and surfaces installation guidance if either binary is missing.

### Installation & Scripts

1. Clone the repository:
   ```bash
   git clone https://github.com/HarryMofoka/Flux-Drop.git
   cd Flux-Drop
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the application:
   ```bash
   npm start
   ```

Available npm scripts:

| Script | Description |
| :--- | :--- |
| `npm start` | Compiles main/preload/renderer TypeScript, copies static HTML/CSS assets, and launches Electron |
| `npm run compile` | Cross-platform build of `dist/` without invoking `electron-builder` |
| `npm run build` | Compiles and packages installers/binaries via `electron-builder` into `release/` |
| `npm run typecheck` | Type-checks main/preload, renderer, and test TypeScript configurations |
| `npm run lint` | Runs ESLint across `src/**/*.ts` and `tests/**/*.ts` |
| `npm test` | Compiles and runs unit tests via Node's built-in test runner (`node --test`) |

## Project Structure

```text
Flux-Drop/
├── .github/workflows/ci.yml   # GitHub Actions CI (typecheck, lint, test, compile)
├── assets/                    # App icons (SVG & PNG) for electron-builder
├── docs/ARCHITECTURE.md       # System architecture and audit fix summary
├── scripts/copy-assets.mjs    # Cross-platform renderer HTML/CSS copy script
├── src/
│   ├── main/main.ts           # Electron main window, security guards, and IPC handlers
│   ├── preload/preload.ts     # Sandboxed contextBridge API exposed on window.api
│   ├── renderer/              # Renderer HTML, CSS, and browser-safe TypeScript UI logic
│   ├── services/
│   │   ├── downloadService.ts # yt-dlp spawning, dependency checks, progress & cancel
│   │   ├── ytdlpUtils.ts      # Pure URL validation, arg builder, phase & error parsers
│   │   └── storageService.ts  # JSON persistence for preferences and download history
│   └── types/api.d.ts         # Shared ambient TypeScript contracts for IPC & Window.api
├── tests/                     # Unit tests for ytdlpUtils and JsonStorageStore
├── eslint.config.mjs          # ESLint v9 flat configuration
├── tsconfig.json              # Main, preload, and services TypeScript config
├── tsconfig.renderer.json     # Isolated browser-target renderer TypeScript config
├── tsconfig.test.json         # Unit test compilation config (outputs to dist-test/)
└── LICENSE                    # MIT License
```

## License

Distributed under the MIT License. See [LICENSE](LICENSE) for more information.

---
*Created by Harry Mofoka.*
