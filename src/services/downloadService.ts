import { BrowserWindow, app } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import {
    buildDownloadArgs,
    mapYtDlpError,
    parseProgressLine,
    PhaseTrackerState,
    StructuredError,
    terminateProcessTree,
    updatePhaseFromLine,
    validateVideoUrl,
} from './ytdlpUtils';

export {
    buildDownloadArgs,
    mapYtDlpError,
    parseProgressLine,
    terminateProcessTree,
    updatePhaseFromLine,
    validateVideoUrl,
};
export type { StructuredError };

const MAX_STDERR_BYTES = 16 * 1024;

/**
 * Checks whether a CLI binary is reachable on PATH by running `<command> <arg>`.
 */
function probeBinary(command: string, arg: string): Promise<{ available: boolean; version?: string }> {
    return new Promise((resolve) => {
        let stdout = '';
        let settled = false;

        const finish = (available: boolean, version?: string) => {
            if (!settled) {
                settled = true;
                resolve({ available, version });
            }
        };

        try {
            const child = spawn(command, [arg], { windowsHide: true });
            child.stdout?.on('data', (chunk) => {
                if (stdout.length < 512) {
                    stdout += chunk.toString();
                }
            });
            child.on('error', () => finish(false));
            child.on('close', (code) => {
                if (code === 0) {
                    const firstLine = stdout.trim().split(/\r?\n/)[0];
                    finish(true, firstLine || undefined);
                } else {
                    finish(false);
                }
            });
        } catch {
            finish(false);
        }
    });
}

export class DownloadService {
    private isDownloading: boolean = false;
    private currentProcess: ChildProcess | null = null;
    private activeDestinations: string[] = [];
    private activeHistoryCallback: ((status: 'Completed' | 'Failed' | 'Cancelled', filePath?: string) => void) | null = null;

    /**
     * Checks availability of required external binaries (`yt-dlp` and `ffmpeg`).
     */
    async checkDependencies(): Promise<DependencyStatus> {
        const [ytDlpRes, ffmpegRes] = await Promise.all([
            probeBinary('yt-dlp', '--version'),
            probeBinary('ffmpeg', '-version'),
        ]);

        return {
            ytDlp: ytDlpRes.available,
            ffmpeg: ffmpegRes.available,
            ytDlpVersion: ytDlpRes.version,
            ffmpegVersion: ffmpegRes.version,
        };
    }

    /**
     * Fetches video metadata and available formats via `yt-dlp -j --skip-download`.
     * Validates URL scheme/domain, separates flags with `--`, and maps stderr errors.
     */
    async getVideoInfo(url: string): Promise<VideoInfo> {
        const validation = validateVideoUrl(url);
        if (!validation.valid || !validation.normalizedUrl) {
            throw new Error(validation.error || 'Invalid URL.');
        }

        const safeUrl = validation.normalizedUrl;

        return new Promise((resolve, reject) => {
            const args = ['-j', '--skip-download', '--no-playlist', '--', safeUrl];
            const child = spawn('yt-dlp', args, { windowsHide: true });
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
                if (stderr.length < MAX_STDERR_BYTES) {
                    stderr += data.toString();
                }
            });

            child.on('error', (err: NodeJS.ErrnoException) => {
                if (err.code === 'ENOENT') {
                    settleReject(new Error('yt-dlp not found. Install it via: winget install yt-dlp (Windows) or brew install yt-dlp (macOS).'));
                } else {
                    settleReject(new Error(err.message || 'Failed to launch yt-dlp.'));
                }
            });

            child.on('close', (code) => {
                if (settled) return;
                if (code !== 0) {
                    const mapped = mapYtDlpError(stderr, code);
                    settleReject(new Error(mapped.message));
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

    async startDownload(
        win: BrowserWindow,
        url: string,
        options: DownloadOptions,
        outputFolder?: string,
        onFinished?: (status: 'Completed' | 'Failed' | 'Cancelled', filePath?: string) => void
    ): Promise<void> {
        if (this.isDownloading) {
            this.sendError(win, {
                type: 'SYSTEM_ERROR',
                message: 'A download is already in progress.',
            });
            return;
        }

        const validation = validateVideoUrl(url);
        if (!validation.valid || !validation.normalizedUrl) {
            this.sendError(win, {
                type: 'INVALID_URL',
                message: validation.error || 'Invalid URL.',
            });
            return;
        }

        const safeUrl = validation.normalizedUrl;

        // Verify required binaries before spawning download/conversion
        const deps = await this.checkDependencies();
        if (!deps.ytDlp) {
            this.sendError(win, {
                type: 'SYSTEM_ERROR',
                message: 'yt-dlp is not installed. Run "winget install yt-dlp" (Windows) or "brew install yt-dlp" (macOS).',
            });
            return;
        }

        const needsFfmpeg = options.format === 'mp3' || options.formatHasAudio !== true;
        if (needsFfmpeg && !deps.ffmpeg) {
            this.sendError(win, {
                type: 'SYSTEM_ERROR',
                message: 'ffmpeg is required for MP3 conversion and merging HD streams. Install it via "winget install Gyan.FFmpeg" (Windows) or "brew install ffmpeg" (macOS).',
            });
            return;
        }

        this.isDownloading = true;
        this.activeHistoryCallback = onFinished ?? null;
        const downloadPath = outputFolder && outputFolder.trim() ? outputFolder.trim() : app.getPath('downloads');
        try {
            fs.mkdirSync(downloadPath, { recursive: true });
        } catch {
            // Fall back to default handling if directory creation fails
        }
        const args = buildDownloadArgs(safeUrl, options, downloadPath);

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
            windowsHide: true,
        });
        this.currentProcess = child;

        let stdoutBuffer = '';
        let stderrBuffer = '';

        const processLine = (rawLine: string) => {
            const line = rawLine.trim();
            if (!line) return;

            if (line.startsWith('FLUXDROP_FILE:')) {
                updatePhaseFromLine(line, options.format, phaseState);
                return;
            }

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

        child.stderr?.on('data', (chunk: Buffer | string) => {
            const text = chunk.toString();
            if (stderrBuffer.length < MAX_STDERR_BYTES) {
                stderrBuffer += text;
            }
            console.error(`yt-dlp stderr: ${text}`);
        });

        child.on('close', (code) => {
            if (stdoutBuffer.trim()) {
                processLine(stdoutBuffer);
                stdoutBuffer = '';
            }

            const wereDownloading = this.isDownloading;
            const historyCb = this.activeHistoryCallback;
            this.isDownloading = false;
            this.currentProcess = null;
            this.activeDestinations = [];
            this.activeHistoryCallback = null;

            if (!wereDownloading) {
                return;
            }

            if (code === 0) {
                const resolvedFilePath = phaseState.finalFilePath || downloadPath;
                historyCb?.('Completed', resolvedFilePath);
                win.webContents.send('download:status', {
                    status: 'Completed',
                    message: 'Download finished successfully.',
                    filePath: resolvedFilePath,
                });
            } else {
                historyCb?.('Failed', phaseState.finalFilePath);
                const structuredError = mapYtDlpError(stderrBuffer, code);
                this.sendError(win, structuredError);
            }
        });

        child.on('error', (err: NodeJS.ErrnoException) => {
            const historyCb = this.activeHistoryCallback;
            this.isDownloading = false;
            this.currentProcess = null;
            this.activeDestinations = [];
            this.activeHistoryCallback = null;

            historyCb?.('Failed');
            if (err.code === 'ENOENT') {
                this.sendError(win, {
                    type: 'SYSTEM_ERROR',
                    message: 'yt-dlp not found. Install it via: winget install yt-dlp',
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
            const historyCb = this.activeHistoryCallback;

            this.isDownloading = false;
            this.currentProcess = null;
            this.activeDestinations = [];
            this.activeHistoryCallback = null;

            terminateProcessTree(processToKill);
            this.cleanupPartialFiles(destinationsToClean);
            historyCb?.('Cancelled');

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
                    // Best-effort cleanup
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
