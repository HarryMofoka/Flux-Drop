const urlInput = document.getElementById('url-input') as HTMLInputElement;
const downloadBtn = document.getElementById('download-btn') as HTMLButtonElement;
const cancelBtn = document.getElementById('cancel-btn') as HTMLButtonElement;
const formatBtns = document.querySelectorAll('.selector-btn');
const progressArea = document.getElementById('progress-area');
const progressBar = document.getElementById('progress-bar');
const percentageText = document.getElementById('percentage-text');
const speedText = document.getElementById('speed-text');
const etaText = document.getElementById('eta-text');
const statusText = document.getElementById('status-text');
const notification = document.getElementById('notification');
const dependencyBanner = document.getElementById('dependency-banner');
const qualityDropdown = document.getElementById('quality-dropdown') as HTMLSelectElement;

// Preview Elements
const videoPreview = document.getElementById('video-preview');
const videoThumbnail = document.getElementById('video-thumbnail') as HTMLImageElement;
const videoTitle = document.getElementById('video-title');
const videoUploader = document.getElementById('video-uploader');
const formatList = document.getElementById('format-list');

let selectedFormat: DownloadFormat = 'mp4';
let selectedFormatId: string | null = null;
let selectedFormatHasAudio: boolean | undefined = undefined;
let selectedFormatHasVideo: boolean | undefined = undefined;
let cachedVideoInfo: VideoInfo | null = null;
let fetchTimeout: ReturnType<typeof setTimeout> | null = null;
let latestFetchId = 0;

// Window Controls
document.getElementById('min-btn')?.addEventListener('click', () => window.api.windowControl.minimize());
document.getElementById('max-btn')?.addEventListener('click', () => window.api.windowControl.maximize());
document.getElementById('close-btn')?.addEventListener('click', () => window.api.windowControl.close());

/**
 * Synchronizes quality dropdown availability with the active download mode.
 * Quality resolution presets only apply to MP4 video downloads.
 */
function syncQualityDropdownState(isDownloading = false): void {
    const isMp3 = selectedFormat === 'mp3';
    qualityDropdown.disabled = isDownloading || isMp3;
    qualityDropdown.title = isMp3
        ? 'Quality presets are disabled in Audio MP3 mode'
        : 'Select maximum video resolution';
}

/**
 * Clears any selected format chip so quality presets or mode defaults take over.
 */
function clearSelectedFormatChip(): void {
    selectedFormatId = null;
    selectedFormatHasAudio = undefined;
    selectedFormatHasVideo = undefined;
    document.querySelectorAll('.format-chip').forEach((chip) => chip.classList.remove('active'));
}

// Format Selector (MP4 / MP3)
formatBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
        formatBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const nextFormat = (btn as HTMLElement).dataset.value === 'mp3' ? 'mp3' : 'mp4';
        selectedFormat = nextFormat;

        // Reset selected format ID and refresh chips/controls for the new mode
        clearSelectedFormatChip();
        syncQualityDropdownState(false);
        updateFormatChips();
    });
});

// Reset specific format chip when the user picks a quality preset from the dropdown
qualityDropdown.addEventListener('change', () => {
    clearSelectedFormatChip();
});

/**
 * Validates that a URL is a safe HTTP/HTTPS YouTube video link before IPC calls.
 */
function isValidYouTubeUrl(rawUrl: string): boolean {
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith('-')) return false;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        const host = parsed.hostname.toLowerCase();
        const isYouTube =
            host === 'youtube.com' ||
            host.endsWith('.youtube.com') ||
            host === 'youtu.be' ||
            host.endsWith('.youtu.be') ||
            host === 'youtube-nocookie.com' ||
            host.endsWith('.youtube-nocookie.com');
        if (!isYouTube) return false;
        if (host.endsWith('youtu.be') && parsed.pathname.replace(/\//g, '').length === 0) return false;
        return true;
    } catch {
        return false;
    }
}

// URL Input Monitoring (Debounced)
urlInput.addEventListener('input', () => {
    const url = urlInput.value.trim();
    if (fetchTimeout) clearTimeout(fetchTimeout);

    // Clear cached metadata and selected format whenever the URL changes
    clearSelectedFormatChip();
    cachedVideoInfo = null;
    latestFetchId++;

    if (!url || !isValidYouTubeUrl(url)) {
        videoPreview?.classList.add('hidden');
        return;
    }

    fetchTimeout = setTimeout(fetchVideoMetadata, 800);
});

async function fetchVideoMetadata(): Promise<void> {
    const url = urlInput.value.trim();
    if (!url) return;

    const fetchId = ++latestFetchId;

    try {
        downloadBtn.disabled = true;
        downloadBtn.style.opacity = '0.5';

        const info = await window.api.video.getInfo(url);

        // Ignore stale response if the user already modified the URL
        if (fetchId !== latestFetchId || urlInput.value.trim() !== url) {
            return;
        }

        if (info) {
            cachedVideoInfo = info;
            displayVideoInfo(info);
        }
    } catch (error) {
        if (fetchId !== latestFetchId) return;
        console.error('Failed to fetch metadata:', error);
        const message = error instanceof Error ? error.message : 'Invalid video URL or network issue';
        showNotification(message, 'error');
    } finally {
        if (fetchId === latestFetchId) {
            downloadBtn.disabled = false;
            downloadBtn.style.opacity = '1';
        }
    }
}

function displayVideoInfo(info: VideoInfo): void {
    if (!videoPreview || !videoThumbnail || !videoTitle || !videoUploader || !formatList) return;

    videoThumbnail.src = info.thumbnail;
    videoTitle.innerText = info.title;
    videoUploader.innerText = info.uploader;

    // Render cached formats for the currently active mode
    renderFormatChips(info.formats);

    videoPreview.classList.remove('hidden');
}

function getQualityLabel(resolution: string): string {
    if (resolution.includes('2160') || resolution.toLowerCase().includes('4k')) return '4K Ultra HD';
    if (resolution.includes('1440') || resolution.toLowerCase().includes('2k')) return '1440p 2K QHD';
    if (resolution.includes('1080')) return '1080p Full HD';
    if (resolution.includes('720')) return '720p HD';
    if (resolution.includes('480')) return '480p SD';
    if (resolution.includes('360')) return '360p';
    if (resolution === 'audio' || resolution === 'audio only') return 'Audio Only';
    return resolution;
}

function renderFormatChips(formats: VideoFormat[]): void {
    if (!formatList) return;
    formatList.innerHTML = '';

    // Filter cached formats based on active mode (audio-only for MP3, video streams for MP4)
    const filteredFormats = formats
        .filter((f) => {
            const isAudioOnly = f.hasAudio && f.hasVideo === false ? true : f.resolution === 'audio' || f.resolution === 'audio only';
            return selectedFormat === 'mp3' ? isAudioOnly : !isAudioOnly;
        })
        .slice(0, 15);

    if (filteredFormats.length === 0) {
        const emptyHint = document.createElement('span');
        emptyHint.className = 'format-empty-hint';
        emptyHint.innerText = 'No specific streams found — preset quality will be used.';
        formatList.appendChild(emptyHint);
        return;
    }

    filteredFormats.forEach((f) => {
        const chip = document.createElement('div');
        chip.className = 'format-chip';
        const size = f.filesize ? `(${(f.filesize / 1024 / 1024).toFixed(1)}MB)` : '';
        const qualityLabel = getQualityLabel(f.resolution);
        chip.innerText = `${qualityLabel} - ${f.ext} ${size}`.trim();
        chip.dataset.id = f.id;

        chip.addEventListener('click', () => {
            document.querySelectorAll('.format-chip').forEach((c) => c.classList.remove('active'));
            chip.classList.add('active');
            selectedFormatId = f.id;
            selectedFormatHasAudio = f.hasAudio;
            selectedFormatHasVideo = f.hasVideo;
        });

        formatList.appendChild(chip);
    });
}

/**
 * Re-renders format chips from cached metadata when switching between MP4 and MP3.
 */
function updateFormatChips(): void {
    if (cachedVideoInfo) {
        renderFormatChips(cachedVideoInfo.formats);
    } else if (formatList) {
        formatList.innerHTML = '';
    }
}

/**
 * Resets all progress UI indicators before starting a new download.
 */
function resetProgressUI(): void {
    if (statusText) statusText.innerText = 'Starting download...';
    if (progressBar) progressBar.style.width = '0%';
    if (percentageText) percentageText.innerText = '0%';
    if (speedText) speedText.innerText = '---';
    if (etaText) etaText.innerText = 'ETA: --:--';
}

// Download Action
downloadBtn.addEventListener('click', () => {
    const url = urlInput.value.trim();
    if (!isValidYouTubeUrl(url)) {
        showNotification('Please enter a valid http(s) YouTube URL (youtube.com or youtu.be)', 'error');
        return;
    }

    resetProgressUI();
    setUIState(true);

    window.api.download.start(url, {
        format: selectedFormat,
        quality: qualityDropdown.value,
        formatId: selectedFormatId,
        formatHasAudio: selectedFormatHasAudio,
        formatHasVideo: selectedFormatHasVideo,
    });
});

// Cancel Action
cancelBtn?.addEventListener('click', () => {
    window.api.download.cancel();
});

function setUIState(isDownloading: boolean): void {
    if (isDownloading) {
        progressArea?.classList.remove('hidden');
        downloadBtn.disabled = true;
        urlInput.disabled = true;
        syncQualityDropdownState(true);
        formatBtns.forEach((btn) => ((btn as HTMLButtonElement).disabled = true));
        downloadBtn.style.opacity = '0.5';
    } else {
        downloadBtn.disabled = false;
        urlInput.disabled = false;
        syncQualityDropdownState(false);
        formatBtns.forEach((btn) => ((btn as HTMLButtonElement).disabled = false));
        downloadBtn.style.opacity = '1';
    }
}

// Download Progress Updates
window.api.download.onProgress((data: DownloadProgressData) => {
    if (data.phase && statusText) statusText.innerText = data.phase;
    if (progressBar) progressBar.style.width = `${data.percentage}%`;
    if (percentageText) percentageText.innerText = `${Math.round(data.percentage)}%`;
    if (speedText) speedText.innerText = data.speed;
    if (etaText) etaText.innerText = `ETA: ${data.eta}`;
});

window.api.download.onStatus((data: DownloadStatusData) => {
    if (statusText) statusText.innerText = data.status;

    if (data.status === 'Completed' || data.status === 'Failed' || data.status === 'Cancelled') {
        setUIState(false);
        showNotification(
            data.message || `Download ${data.status.toLowerCase()}`,
            data.status === 'Completed' ? 'success' : 'error'
        );

        if (data.status === 'Completed') {
            setTimeout(() => {
                if (!urlInput.disabled) {
                    progressArea?.classList.add('hidden');
                }
            }, 5000);
        }
    }
});

function showNotification(message: string, type: 'success' | 'error'): void {
    if (!notification) return;
    notification.innerText = message;
    notification.className = `notification ${type}`;
    notification.classList.remove('hidden');

    setTimeout(() => {
        notification.classList.add('hidden');
    }, 4000);
}

// Initialize control states & verify yt-dlp / ffmpeg availability on startup
syncQualityDropdownState(false);

async function verifyRuntimeDependencies(): Promise<void> {
    if (!dependencyBanner) return;
    try {
        const deps = await window.api.system.checkDependencies();
        const missing: string[] = [];
        if (!deps.ytDlp) {
            missing.push('yt-dlp is missing (install via "winget install yt-dlp" on Windows or "brew install yt-dlp" on macOS).');
        }
        if (!deps.ffmpeg) {
            missing.push('ffmpeg is missing — required for MP3 conversion and HD merging (install via "winget install Gyan.FFmpeg" or "brew install ffmpeg").');
        }
        if (missing.length > 0) {
            dependencyBanner.innerText = missing.join(' ');
            dependencyBanner.classList.remove('hidden');
        } else {
            dependencyBanner.classList.add('hidden');
        }
    } catch {
        // Ignore if check fails unexpectedly
    }
}

void verifyRuntimeDependencies();
