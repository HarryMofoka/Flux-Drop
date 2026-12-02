import { BrowserWindow, app } from 'electron';
import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';

export interface StructuredError {
    type: StructuredErrorType;
    message: string;
}

export class DownloadService {
    private isDownloading: boolean = false;
    private currentProcess: ChildProcess | null = null;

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
                            .reverse(), // Often higher quality at the end
                    };
                    settleResolve(info);
                } catch {
                    settleReject(new Error('Failed to parse video information.'));
                }
            });
        });
    }

    async startDownload(win: BrowserWindow, url: string, options: DownloadOptions) {
        if (this.isDownloading) {
            this.sendError(win, {
                type: 'SYSTEM_ERROR',
                message: 'A download is already in progress.'
            });
            return;
        }

        if (!url) {
            this.sendError(win, {
                type: 'INVALID_URL',
                message: 'No URL provided.'
            });
            return;
        }

        this.isDownloading = true;
        const downloadPath = app.getPath('downloads');

        // Build arguments for yt-dlp
        const args = [
            '--newline',
            '--progress',
            '--progress-template', '%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
            '--output', path.join(downloadPath, '%(title)s.%(ext)s'),
            url
        ];

        if (options.formatId) {
            // Specific format selected
            args.push('-f', options.formatId + '+bestaudio/best');
        } else if (options.format === 'mp3') {
            args.push('--extract-audio', '--audio-format', 'mp3');
        } else {
            // Video formats
            if (options.quality === '2160') {
                args.push('-f', 'bestvideo[height<=2160]+bestaudio/best[height<=2160]/best');
            } else if (options.quality === '1440') {
                args.push('-f', 'bestvideo[height<=1440]+bestaudio/best[height<=1440]/best');
            } else if (options.quality === '1080') {
                args.push('-f', 'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best');
            } else if (options.quality === '720') {
                args.push('-f', 'bestvideo[height<=720]+bestaudio/best[height<=720]/best');
            } else {
                args.push('-f', 'bestvideo+bestaudio/best');
            }
            args.push('--merge-output-format', 'mp4');
        }

        this.currentProcess = spawn('yt-dlp', args);

        this.currentProcess.stdout?.on('data', (data) => {
            const line = data.toString().trim();
            this.parseProgress(win, line);
        });

        this.currentProcess.stderr?.on('data', (data) => {
            const errorMsg = data.toString();
            console.error(`yt-dlp stderr: ${errorMsg}`);
            // We process errors in 'close' but log stderr for debugging
        });

        this.currentProcess.on('close', (code) => {
            const wereDownloading = this.isDownloading;
            this.isDownloading = false;
            this.currentProcess = null;

            if (code === 0) {
                win.webContents.send('download:status', {
                    status: 'Completed',
                    message: 'Download finished successfully.'
                });
            } else if (wereDownloading) {
                // Only send error if it wasn't a clean cancellation handled elsewhere
                this.sendError(win, {
                    type: 'UNKNOWN',
                    message: `Download failed or was interrupted. Code: ${code}`
                });
            }
        });

        this.currentProcess.on('error', (err: any) => {
            this.isDownloading = false;
            this.currentProcess = null;
            if (err.code === 'ENOENT') {
                this.sendError(win, {
                    type: 'SYSTEM_ERROR',
                    message: 'yt-dlp not found. Please install it using: winget install yt-dlp'
                });
            } else {
                this.sendError(win, {
                    type: 'UNKNOWN',
                    message: err.message || 'An unexpected error occurred.'
                });
            }
        });
    }

    cancelDownload(win: BrowserWindow) {
        if (this.currentProcess && this.isDownloading) {
            this.isDownloading = false;
            this.currentProcess.kill('SIGTERM');
            this.currentProcess = null;
            win.webContents.send('download:status', {
                status: 'Failed',
                message: 'Download cancelled by user.'
            });
        }
    }

    private parseProgress(win: BrowserWindow, line: string) {
        // Expected template: 45.2%|1.2MiB/s|00:05
        const parts = line.split('|');
        if (parts.length === 3) {
            const percentageStr = parts[0]?.replace('%', '').trim();
            const percentage = parseFloat(percentageStr || '0');
            const speed = parts[1]?.trim() || '---';
            const eta = parts[2]?.trim() || '---';

            if (!isNaN(percentage)) {
                win.webContents.send('download:progress', {
                    percentage,
                    speed,
                    eta
                });
            }
        }
    }

    private sendError(win: BrowserWindow, error: StructuredError) {
        win.webContents.send('download:status', {
            status: 'Failed',
            type: error.type,
            message: error.message
        });
    }
}

export const downloadService = new DownloadService();
