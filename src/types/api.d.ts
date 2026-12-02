/**
 * Shared TypeScript contracts for Electron IPC communication between
 * the main process, preload bridge, and sandboxed renderer process.
 *
 * Kept as an ambient declaration file (no top-level imports/exports) so that
 * renderer compilation never emits CommonJS `exports` or `require` calls.
 */

type DownloadFormat = 'mp4' | 'mp3';

type StructuredErrorType =
    | 'NETWORK_ERROR'
    | 'INVALID_URL'
    | 'UNAVAILABLE_VIDEO'
    | 'SYSTEM_ERROR'
    | 'USER_CANCELLED'
    | 'UNKNOWN';

interface DownloadOptions {
    format: DownloadFormat;
    quality: string;
    /** Specific yt-dlp format ID chosen from format chips */
    formatId?: string | null;
    /** Whether the chosen formatId already includes an audio stream */
    formatHasAudio?: boolean;
    /** Whether the chosen formatId includes a video stream */
    formatHasVideo?: boolean;
    /** Optional metadata for download history entries */
    title?: string;
    uploader?: string;
}

interface VideoFormat {
    id: string;
    ext: string;
    resolution: string;
    filesize?: number;
    note: string;
    hasVideo?: boolean;
    hasAudio?: boolean;
}

interface VideoInfo {
    title: string;
    thumbnail: string;
    duration: number;
    uploader: string;
    formats: VideoFormat[];
}

interface DownloadProgressData {
    percentage: number;
    speed: string;
    eta: string;
    phase?: string;
}

interface DownloadStatusData {
    status: 'Downloading' | 'Completed' | 'Failed' | 'Cancelled' | string;
    message?: string;
    type?: StructuredErrorType;
    filePath?: string;
}

interface DependencyStatus {
    ytDlp: boolean;
    ffmpeg: boolean;
    ytDlpVersion?: string;
    ffmpegVersion?: string;
}

interface UserPreferences {
    outputFolder: string;
    defaultFormat: DownloadFormat;
    defaultQuality: string;
}

interface DownloadHistoryItem {
    id: string;
    url: string;
    title: string;
    uploader: string;
    format: DownloadFormat;
    quality: string;
    filePath: string;
    timestamp: number;
    status: 'Completed' | 'Failed' | 'Cancelled';
}

interface FolderSelectionResult {
    canceled: boolean;
    folderPath?: string;
}

interface ShellActionResult {
    success: boolean;
    error?: string;
}

interface FluxDropApi {
    windowControl: {
        minimize: () => void;
        maximize: () => void;
        close: () => void;
    };
    system: {
        checkDependencies: () => Promise<DependencyStatus>;
    };
    preferences: {
        get: () => Promise<UserPreferences>;
        update: (partial: Partial<UserPreferences>) => Promise<UserPreferences>;
    };
    dialog: {
        selectFolder: () => Promise<FolderSelectionResult>;
    };
    shell: {
        showInFolder: (filePath: string) => Promise<ShellActionResult>;
        openFile: (filePath: string) => Promise<ShellActionResult>;
    };
    history: {
        get: () => Promise<DownloadHistoryItem[]>;
        remove: (id: string) => Promise<DownloadHistoryItem[]>;
        clear: () => Promise<DownloadHistoryItem[]>;
    };
    video: {
        getInfo: (url: string) => Promise<VideoInfo>;
    };
    download: {
        start: (url: string, options: DownloadOptions) => void;
        cancel: () => void;
        onProgress: (callback: (data: DownloadProgressData) => void) => void;
        onStatus: (callback: (data: DownloadStatusData) => void) => void;
    };
}

interface Window {
    api: FluxDropApi;
}
