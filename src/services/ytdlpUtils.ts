import { spawn, ChildProcess } from 'child_process';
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
    finalFilePath?: string;
}

export interface UrlValidationResult {
    valid: boolean;
    normalizedUrl?: string;
    error?: string;
}

const SUPPORTED_VIDEO_HEIGHTS = new Set(['2160', '1440', '1080', '720', '480']);

/**
 * Validates that a user-supplied URL uses `http:`/`https:`, targets an allowed
 * YouTube domain, and cannot be interpreted as a `yt-dlp` CLI option flag.
 */
export function validateVideoUrl(rawUrl: string): UrlValidationResult {
    if (typeof rawUrl !== 'string') {
        return { valid: false, error: 'Please enter a valid YouTube URL.' };
    }

    const trimmed = rawUrl.trim();
    if (!trimmed) {
        return { valid: false, error: 'No URL provided.' };
    }

    // Explicitly reject leading dashes to prevent CLI flag injection
    if (trimmed.startsWith('-')) {
        return { valid: false, error: 'Invalid URL: URLs cannot start with "-".' };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return { valid: false, error: 'The provided URL is not a valid web address.' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, error: 'Only HTTP and HTTPS YouTube URLs are supported.' };
    }

    const hostname = parsed.hostname.toLowerCase();
    const isYouTubeHost =
        hostname === 'youtube.com' ||
        hostname.endsWith('.youtube.com') ||
        hostname === 'youtu.be' ||
        hostname.endsWith('.youtu.be') ||
        hostname === 'youtube-nocookie.com' ||
        hostname.endsWith('.youtube-nocookie.com');

    if (!isYouTubeHost) {
        return { valid: false, error: 'Only YouTube URLs (youtube.com or youtu.be) are supported.' };
    }

    if (hostname.endsWith('youtu.be') && parsed.pathname.replace(/\//g, '').length === 0) {
        return { valid: false, error: 'The short youtu.be link is missing a video ID.' };
    }

    // Reject pure playlist URLs without a specific video target to avoid accidental bulk downloads
    const isPlaylistOnly =
        parsed.pathname === '/playlist' ||
        (parsed.searchParams.has('list') && !parsed.searchParams.has('v') && !hostname.endsWith('youtu.be'));
    if (isPlaylistOnly) {
        return { valid: false, error: 'Playlist-only URLs are not supported yet. Please paste a single video URL.' };
    }

    return { valid: true, normalizedUrl: parsed.toString() };
}

/**
 * Builds deterministic `yt-dlp` CLI arguments from user download options.
 * Always inserts `--` before the URL to prevent option-injection attacks.
 */
export function buildDownloadArgs(url: string, options: DownloadOptions, downloadPath: string): string[] {
    const args = [
        '--newline',
        '--progress',
        '--no-playlist',
        '--no-overwrites',
        '--no-simulate',
        '--print', 'after_move:FLUXDROP_FILE:%(filepath)s',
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

    // `--` stops yt-dlp option parsing so the URL is strictly treated as a positional argument
    args.push('--', url);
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
 */
export function updatePhaseFromLine(
    line: string,
    format: DownloadFormat,
    state: PhaseTrackerState,
    parsedProgress?: ParsedProgress | null
): { phaseChanged: boolean; phase: string; isPrintMarker?: boolean } {
    const previousPhase = state.currentPhase;

    if (line.startsWith('FLUXDROP_FILE:')) {
        const printedPath = line.slice('FLUXDROP_FILE:'.length).trim();
        if (printedPath) {
            state.finalFilePath = printedPath;
        }
        return {
            phaseChanged: false,
            phase: state.currentPhase,
            isPrintMarker: true,
        };
    }

    const destMatch = line.match(/^\[download\]\s+Destination:\s+(.+)$/);
    const alreadyDownloadedMatch = line.match(/^\[download\]\s+(.+?)\s+has already been downloaded$/);
    const mergerMatch = line.match(/^\[Merger\]\s+Merging formats into\s+"(.+)"$/i);
    const extractAudioMatch = line.match(/^\[ExtractAudio\]\s+Destination:\s+(.+)$/i);

    if (destMatch) {
        const destPath = destMatch[1].trim();
        state.destinations.push(destPath);
        state.finalFilePath = destPath;
        state.downloadCount += 1;

        if (format === 'mp3') {
            state.currentPhase = 'Downloading audio...';
        } else if (state.downloadCount === 1) {
            state.currentPhase = 'Downloading video...';
        } else {
            state.currentPhase = 'Downloading audio...';
        }
        state.lastPercentage = 0;
    } else if (alreadyDownloadedMatch) {
        state.finalFilePath = alreadyDownloadedMatch[1].trim();
    } else if (mergerMatch || /^\[Merger\]/i.test(line) || /^\[ffmpeg\]\s+Merging/i.test(line)) {
        if (mergerMatch) {
            state.finalFilePath = mergerMatch[1].trim();
        }
        state.currentPhase = 'Merging video & audio...';
    } else if (extractAudioMatch || /^\[ExtractAudio\]/i.test(line) || /^\[ffmpeg\]\s+Destination:/i.test(line)) {
        if (extractAudioMatch) {
            state.finalFilePath = extractAudioMatch[1].trim();
        }
        state.currentPhase = 'Converting to MP3...';
    } else if (/^\[(Fixup|Metadata|EmbedThumbnail)/i.test(line)) {
        state.currentPhase = 'Finalizing file...';
    } else if (parsedProgress) {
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
 * Maps `yt-dlp` / `ffmpeg` stderr output to structured, user-friendly error categories.
 */
export function mapYtDlpError(stderr: string, exitCode?: number | null): StructuredError {
    const text = stderr.trim();

    if (/ffmpeg.*not found|ffprobe.*not found|ffmpeg is not installed|postprocessing.*ffmpeg|have you installed ffmpeg/i.test(text)) {
        return {
            type: 'SYSTEM_ERROR',
            message: 'ffmpeg is required for merging or MP3 conversion but was not found. Install it via: winget install Gyan.FFmpeg (Windows) or brew install ffmpeg (macOS).',
        };
    }

    if (/yt-dlp.*not found|enoent/i.test(text)) {
        return {
            type: 'SYSTEM_ERROR',
            message: 'yt-dlp was not found. Install it via: winget install yt-dlp (Windows) or brew install yt-dlp (macOS).',
        };
    }

    if (/unsupported url|is not a valid url|incomplete youtube id/i.test(text)) {
        return {
            type: 'INVALID_URL',
            message: 'The provided URL is invalid or not supported by yt-dlp.',
        };
    }

    if (/video unavailable|private video|sign in to confirm|members-only|copyright|removed by the uploader|this live event|geo-restricted|not available in your country|http error 403|http error 404/i.test(text)) {
        return {
            type: 'UNAVAILABLE_VIDEO',
            message: 'This video is unavailable, private, age-restricted, or blocked in your region.',
        };
    }

    if (/unable to download|network is unreachable|timed out|connection refused|temporary failure in name resolution|ssl:|urlopen error|getaddrinfo failed|http error 5\d\d/i.test(text)) {
        return {
            type: 'NETWORK_ERROR',
            message: 'Network error while connecting to YouTube. Check your internet connection and try again.',
        };
    }

    const firstErrorLine = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith('ERROR:')) || text.split(/\r?\n/).find(Boolean);

    return {
        type: 'UNKNOWN',
        message: firstErrorLine || `Download failed or was interrupted. Code: ${exitCode ?? 'unknown'}`,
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
        process.kill(-pid, 'SIGTERM');
    } catch {
        try {
            child.kill('SIGTERM');
        } catch {
            // Process may have already exited
        }
    }
}
