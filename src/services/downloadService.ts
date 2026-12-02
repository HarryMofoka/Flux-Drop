import { BrowserWindow, app } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

export interface StructuredError {
    type: StructuredErrorType;
    message: string;
}

export interface ParsedProgress {
    percentage: number;
    speed: string;
    eta: string;
}

export interface PhaseTrackerState {
    downloadCount: number;
    currentPhase: string;
    lastPercentage: number;
    destinations: string[];
}

const SUPPORTED_VIDEO_HEIGHTS = new Set(['2160', '1440', '1080', '720', '480']);

/**
 * Builds deterministic `yt-dlp` CLI arguments from user download options.
 * MP3 mode takes precedence over video format chips, muxed streams avoid
 * redundant audio downloads, and all standard resolution presets (including 480p)
 * are mapped uniformly.
 */
export function buildDownloadArgs(url: string, options: DownloadOptions, downloadPath: string): string[] {
    const args = [
        '--newline',
        '--progress',
        '--progress-template', '%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
        '--output', path.join(downloadPath, '%(title)s.%(ext)s'),
    ];

    if (options.format === 'mp3') {
        if (options.formatId && options.formatHasVideo === false) {
            args.push('-f', options.formatId);
        }
        args.push('--extract-audio', '--audio-format', 'mp3');
    } else if (options.formatId) {
        // Avoid downloading redundant audio if the chosen format already contains audio
        const formatSelector = options.formatHasAudio === true
            ? options.formatId
            : `${options.formatId}+bestaudio/best`;
        args.push('-f', formatSelector, '--merge-output-format', 'mp4');
    } else {
        const formatSelector = SUPPORTED_VIDEO_HEIGHTS.has(options.quality)
            ? `bestvideo[height<=${options.quality}]+bestaudio/best[height<=${options.quality}]/best`
            : 'bestvideo+bestaudio/best';
        args.push('-f', formatSelector, '--merge-output-format', 'mp4');
    }

    args.push(url);
    return args;
}

/**
 * Parses a single `--progress-template` line (`45.2%|1.2MiB/s|00:05`).
 * Returns `null` for non-progress log lines.
 */
export function parseProgressLine(line: string): ParsedProgress | null {
    const parts = line.split('|');
    if (parts.length !== 3) {
        return null;
    }

    const percentageStr = parts[0]?.replace('%', '').trim();
    const percentage = parseFloat(percentageStr || '');
    if (isNaN(percentage)) {
        return null;
    }

    return {
        percentage: Math.max(0, Math.min(100, percentage)),
        speed: parts[1]?.trim() || '---',
        eta: parts[2]?.trim() || '---',
    };
}

/**
 * Updates the current multi-phase download state based on a `yt-dlp` stdout line.
 * Distinguishes video download, audio download, merging, and audio conversion phases.
 */
export function updatePhaseFromLine(
    line: string,
    format: DownloadFormat,
    state: PhaseTrackerState,
    parsedProgress?: ParsedProgress | null
): { phaseChanged: boolean; phase: string } {
    const previousPhase = state.currentPhase;

    const destMatch = line.match(/^\[download\]\s+Destination:\s+(.+)$/);
    if (destMatch) {
        const destPath = destMatch[1].trim();
        state.destinations.push(destPath);
        state.downloadCount += 1;

        if (format === 'mp3') {
            state.currentPhase = 'Downloading audio...';
        } else if (state.downloadCount === 1) {
            state.currentPhase = 'Downloading video...';
        } else {
            state.currentPhase = 'Downloading audio...';
        }
        state.lastPercentage = 0;
    } else if (/^\[Merger\]/i.test(line) || /^\[ffmpeg\]\s+Merging/i.test(line)) {
        state.currentPhase = 'Merging video & audio...';
    } else if (/^\[ExtractAudio\]/i.test(line) || /^\[ffmpeg\]\s+Destination:/i.test(line)) {
        state.currentPhase = 'Converting to MP3...';
    } else if (/^\[(Fixup|Metadata|EmbedThumbnail)/i.test(line)) {
        state.currentPhase = 'Finalizing file...';
    } else if (parsedProgress) {
        // Fallback phase transition detection if progress resets after hitting ~100%
        if (state.lastPercentage >= 98 && parsedProgress.percentage < 20 && format !== 'mp3') {
            state.downloadCount += 1;
            state.currentPhase = 'Downloading audio...';
        }
        state.lastPercentage = parsedProgress.percentage;
    }

    return {
        phaseChanged: state.currentPhase !== previousPhase,
        phase: state.currentPhase,
    };
}

/**
 * Terminates a child process and its descendant process tree (e.g. `ffmpeg`)
 * cleanly across Windows and POSIX platforms.
 */
export function terminateProcessTree(child: ChildProcess): void {
    const pid = child.pid;
    if (!pid) {
        return;
    }

    if (process.platform === 'win32') {
        try {
            spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        } catch {
            child.kill();
        }
        return;
    }

    try {
        // Negative PID targets the entire process group created via `detached: true`
        process.kill(-pid, 'SIGTERM');
    } catch {
        try {
            child.kill('SIGTERM');
        } catch {
            // Process may have already exited
        }
    }
}

export class DownloadService {
    private isDownloading: boolean = false;
    private currentProcess: ChildProcess | null = null;
    private activeDestinations: string[] = [];

    /**
     * Fetches video metadata and available formats via `yt-dlp -j --skip-download`.
     * Handles missing `yt-dlp` binaries (`ENOENT`) and malformed/empty format lists safely.
     */
    async getVideoInfo(url: string): Promise<VideoInfo> {
        return new Promise((resolve, reject) => {
            const args = ['-j', '--skip-download', url];
            const child = spawn('yt-dlp', args);
            let stdout = '';
            let stderr = '';
            let settled = false;

            const settleReject = (err: Error) => {
                if (!settled) {
                    settled = true;
                    reject(err);
                }
            };

            const settleResolve = (info: VideoInfo) => {
                if (!settled) {
                    settled = true;
                    resolve(info);
                }
            };

            child.stdout?.on('data', (data) => {
                stdout += data.toString();
            });
            child.stderr?.on('data', (data) => {
                stderr += data.toString();
            });

            child.on('error', (err: NodeJS.ErrnoException) => {
                if (err.code === 'ENOENT') {
                    settleReject(new Error('yt-dlp not found. Please install yt-dlp and ensure it is on your PATH.'));
                } else {
                    settleReject(new Error(err.message || 'Failed to launch yt-dlp.'));
                }
            });

            child.on('close', (code) => {
                if (settled) return;
                if (code !== 0) {
                    settleReject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
                    return;
                }
                try {
                    const data = JSON.parse(stdout);
                    const rawFormats = Array.isArray(data?.formats) ? data.formats : [];
                    const info: VideoInfo = {
                        title: typeof data?.title === 'string' && data.title ? data.title : 'Untitled Video',
                        thumbnail: typeof data?.thumbnail === 'string' ? data.thumbnail : '',
                        duration: typeof data?.duration === 'number' ? data.duration : 0,
                        uploader: typeof data?.uploader === 'string' && data.uploader ? data.uploader : 'Unknown Uploader',
                        formats: rawFormats
                            .filter((f: any) => f && (f.vcodec !== 'none' || f.acodec !== 'none'))
                            .map((f: any) => {
                                const hasVideo = Boolean(f.vcodec && f.vcodec !== 'none');
                                const hasAudio = Boolean(f.acodec && f.acodec !== 'none');
                                return {
                                    id: String(f.format_id ?? ''),
                                    ext: String(f.ext ?? 'mp4'),
                                    resolution: f.resolution || (f.height ? `${f.height}p` : 'audio'),
                                    filesize: typeof f.filesize === 'number'
                                        ? f.filesize
                                        : (typeof f.filesize_approx === 'number' ? f.filesize_approx : undefined),
                                    note: String(f.format_note ?? ''),
                                    hasVideo,
                                    hasAudio,
                                };
                            })
                            .filter((f: VideoFormat) => Boolean(f.id))
                            .reverse(),
                    };
                    settleResolve(info);
                } catch {
                    settleReject(new Error('Failed to parse video information.'));
                }
            });
        });
    }

    async startDownload(win: BrowserWindow, url: string, options: DownloadOptions): Promise<void> {
        if (this.isDownloading) {
            this.sendError(win, {
                type: 'SYSTEM_ERROR',
                message: 'A download is already in progress.',
            });
            return;
        }

        if (!url) {
            this.sendError(win, {
                type: 'INVALID_URL',
                message: 'No URL provided.',
            });
            return;
        }

        this.isDownloading = true;
        const downloadPath = app.getPath('downloads');
        const args = buildDownloadArgs(url, options, downloadPath);

        const phaseState: PhaseTrackerState = {
            downloadCount: 0,
            currentPhase: options.format === 'mp3' ? 'Downloading audio...' : 'Starting download...',
            lastPercentage: 0,
            destinations: [],
        };
        this.activeDestinations = phaseState.destinations;

        win.webContents.send('download:status', {
            status: phaseState.currentPhase,
        });

        const child = spawn('yt-dlp', args, {
            detached: process.platform !== 'win32',
        });
        this.currentProcess = child;

        let stdoutBuffer = '';

        const processLine = (rawLine: string) => {
            const line = rawLine.trim();
            if (!line) return;

            const parsed = parseProgressLine(line);
            const { phaseChanged, phase } = updatePhaseFromLine(line, options.format, phaseState, parsed);

            if (phaseChanged) {
                win.webContents.send('download:status', { status: phase });
            }

            if (parsed) {
                win.webContents.send('download:progress', {
                    percentage: parsed.percentage,
                    speed: parsed.speed,
                    eta: parsed.eta,
                    phase,
                });
            }
        };

        child.stdout?.on('data', (chunk: Buffer | string) => {
            stdoutBuffer += chunk.toString();
            const lines = stdoutBuffer.split(/\r\n|\n|\r/);
            stdoutBuffer = lines.pop() ?? '';
            for (const line of lines) {
                processLine(line);
            }
        });

        child.stderr?.on('data', (data) => {
            const errorMsg = data.toString();
            console.error(`yt-dlp stderr: ${errorMsg}`);
        });

        child.on('close', (code) => {
            if (stdoutBuffer.trim()) {
                processLine(stdoutBuffer);
                stdoutBuffer = '';
            }

            const wereDownloading = this.isDownloading;
            this.isDownloading = false;
            this.currentProcess = null;
            this.activeDestinations = [];

            if (!wereDownloading) {
                // Download was cancelled by user; status was already emitted by cancelDownload()
                return;
            }

            if (code === 0) {
                win.webContents.send('download:status', {
                    status: 'Completed',
                    message: 'Download finished successfully.',
                });
            } else {
                this.sendError(win, {
                    type: 'UNKNOWN',
                    message: `Download failed or was interrupted. Code: ${code}`,
                });
            }
        });

        child.on('error', (err: NodeJS.ErrnoException) => {
            this.isDownloading = false;
            this.currentProcess = null;
            this.activeDestinations = [];

            if (err.code === 'ENOENT') {
                this.sendError(win, {
                    type: 'SYSTEM_ERROR',
                    message: 'yt-dlp not found. Please install it using: winget install yt-dlp',
                });
            } else {
                this.sendError(win, {
                    type: 'UNKNOWN',
                    message: err.message || 'An unexpected error occurred.',
                });
            }
        });
    }

    cancelDownload(win: BrowserWindow): void {
        if (this.currentProcess && this.isDownloading) {
            const processToKill = this.currentProcess;
            const destinationsToClean = [...this.activeDestinations];

            this.isDownloading = false;
            this.currentProcess = null;
            this.activeDestinations = [];

            terminateProcessTree(processToKill);
            this.cleanupPartialFiles(destinationsToClean);

            win.webContents.send('download:status', {
                status: 'Cancelled',
                type: 'USER_CANCELLED',
                message: 'Download cancelled by user.',
            });
        }
    }

    private cleanupPartialFiles(destinations: string[]): void {
        for (const dest of destinations) {
            for (const suffix of ['.part', '.ytdl']) {
                const candidate = `${dest}${suffix}`;
                try {
                    if (fs.existsSync(candidate)) {
                        fs.unlinkSync(candidate);
                    }
                } catch {
                    // Best-effort cleanup; file lock may take a moment to release on Windows
                }
            }
        }
    }

    private sendError(win: BrowserWindow, error: StructuredError): void {
        win.webContents.send('download:status', {
            status: 'Failed',
            type: error.type,
            message: error.message,
        });
    }
}

export const downloadService = new DownloadService();
