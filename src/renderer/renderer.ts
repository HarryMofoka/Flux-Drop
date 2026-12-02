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

// Output Folder & Post-Download Elements
const outputFolderPathEl = document.getElementById('output-folder-path');
const selectFolderBtn = document.getElementById('select-folder-btn') as HTMLButtonElement;
const postDownloadActions = document.getElementById('post-download-actions');
const showInFolderBtn = document.getElementById('show-in-folder-btn') as HTMLButtonElement;
const openFileBtn = document.getElementById('open-file-btn') as HTMLButtonElement;

// History Elements
const historyListEl = document.getElementById('history-list');
const clearHistoryBtn = document.getElementById('clear-history-btn') as HTMLButtonElement;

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
let lastCompletedFilePath: string | null = null;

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
 * Updates active/aria-pressed states on the MP4/MP3 selector buttons.
 */
function applyFormatSelection(format: DownloadFormat): void {
    selectedFormat = format;
    formatBtns.forEach((btn) => {
        const isActive = (btn as HTMLElement).dataset.value === format;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
}

/**
 * Clears any selected format chip so quality presets or mode defaults take over.
 */
function clearSelectedFormatChip(): void {
    selectedFormatId = null;
    selectedFormatHasAudio = undefined;
    selectedFormatHasVideo = undefined;
    document.querySelectorAll('.format-chip').forEach((chip) => {
        chip.classList.remove('active');
        chip.setAttribute('aria-pressed', 'false');
    });
}

// Format Selector (MP4 / MP3)
formatBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
        const nextFormat: DownloadFormat = (btn as HTMLElement).dataset.value === 'mp3' ? 'mp3' : 'mp4';
        applyFormatSelection(nextFormat);

        clearSelectedFormatChip();
        syncQualityDropdownState(false);
        updateFormatChips();

        void window.api.preferences.update({ defaultFormat: nextFormat });
    });
});

// Reset specific format chip when the user picks a quality preset from the dropdown
qualityDropdown.addEventListener('change', () => {
    clearSelectedFormatChip();
    void window.api.preferences.update({ defaultQuality: qualityDropdown.value });
});

// Output Folder Selection
selectFolderBtn?.addEventListener('click', async () => {
    const result = await window.api.dialog.selectFolder();
    if (!result.canceled && result.folderPath) {
        updateOutputFolderDisplay(result.folderPath);
        showNotification('Download folder updated', 'success');
    }
});

function updateOutputFolderDisplay(folderPath: string): void {
    if (!outputFolderPathEl) return;
    outputFolderPathEl.innerText = folderPath;
    outputFolderPathEl.title = folderPath;
}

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
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'format-chip';
        chip.setAttribute('aria-pressed', 'false');
        const size = f.filesize ? `(${(f.filesize / 1024 / 1024).toFixed(1)}MB)` : '';
        const qualityLabel = getQualityLabel(f.resolution);
        chip.innerText = `${qualityLabel} - ${f.ext} ${size}`.trim();
        chip.dataset.id = f.id;

        chip.addEventListener('click', () => {
            document.querySelectorAll('.format-chip').forEach((c) => {
                c.classList.remove('active');
                c.setAttribute('aria-pressed', 'false');
            });
            chip.classList.add('active');
            chip.setAttribute('aria-pressed', 'true');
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
    lastCompletedFilePath = null;
    postDownloadActions?.classList.add('hidden');
    cancelBtn?.classList.remove('hidden');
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
        title: cachedVideoInfo?.title,
        uploader: cachedVideoInfo?.uploader,
    });
});

// Cancel Action
cancelBtn?.addEventListener('click', () => {
    window.api.download.cancel();
});

// Post-download file actions
showInFolderBtn?.addEventListener('click', async () => {
    if (!lastCompletedFilePath) return;
    const result = await window.api.shell.showInFolder(lastCompletedFilePath);
    if (!result.success) {
        showNotification(result.error || 'Could not reveal file', 'error');
    }
});

openFileBtn?.addEventListener('click', async () => {
    if (!lastCompletedFilePath) return;
    const result = await window.api.shell.openFile(lastCompletedFilePath);
    if (!result.success) {
        showNotification(result.error || 'Could not open file', 'error');
    }
});

function setUIState(isDownloading: boolean): void {
    if (isDownloading) {
        progressArea?.classList.remove('hidden');
        downloadBtn.disabled = true;
        urlInput.disabled = true;
        selectFolderBtn.disabled = true;
        syncQualityDropdownState(true);
        formatBtns.forEach((btn) => ((btn as HTMLButtonElement).disabled = true));
        downloadBtn.style.opacity = '0.5';
    } else {
        downloadBtn.disabled = false;
        urlInput.disabled = false;
        selectFolderBtn.disabled = false;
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
        cancelBtn?.classList.add('hidden');
        showNotification(
            data.message || `Download ${data.status.toLowerCase()}`,
            data.status === 'Completed' ? 'success' : 'error'
        );

        if (data.status === 'Completed') {
            if (progressBar) progressBar.style.width = '100%';
            if (percentageText) percentageText.innerText = '100%';
            lastCompletedFilePath = data.filePath ?? null;
            if (lastCompletedFilePath) {
                postDownloadActions?.classList.remove('hidden');
            }
        }

        void loadHistory();
    }
});

// Download History Rendering & Management
function formatHistoryTimestamp(ts: number): string {
    try {
        return new Date(ts).toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return '';
    }
}

function renderHistory(items: DownloadHistoryItem[]): void {
    if (!historyListEl) return;
    historyListEl.innerHTML = '';

    if (items.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'history-empty';
        empty.innerText = 'No downloads yet.';
        historyListEl.appendChild(empty);
        return;
    }

    items.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'history-item';

        const meta = document.createElement('div');
        meta.className = 'history-item-meta';

        const titleEl = document.createElement('div');
        titleEl.className = 'history-item-title';
        titleEl.innerText = item.title;
        titleEl.title = item.title;

        const subEl = document.createElement('div');
        subEl.className = 'history-item-sub';

        const badge = document.createElement('span');
        const statusSlug = item.status.toLowerCase();
        badge.className = `history-badge ${statusSlug}`;
        badge.innerText = `${item.format.toUpperCase()} • ${item.status}`;

        const timeEl = document.createElement('span');
        timeEl.innerText = formatHistoryTimestamp(item.timestamp);

        subEl.appendChild(badge);
        subEl.appendChild(timeEl);
        meta.appendChild(titleEl);
        meta.appendChild(subEl);

        const actions = document.createElement('div');
        actions.className = 'history-item-actions';

        if (item.status === 'Completed' && item.filePath) {
            const folderBtn = document.createElement('button');
            folderBtn.type = 'button';
            folderBtn.className = 'history-action-btn';
            folderBtn.innerText = 'Folder';
            folderBtn.ariaLabel = `Show ${item.title} in folder`;
            folderBtn.addEventListener('click', async () => {
                const res = await window.api.shell.showInFolder(item.filePath);
                if (!res.success) {
                    showNotification(res.error || 'Could not locate file', 'error');
                }
            });
            actions.appendChild(folderBtn);

            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'history-action-btn';
            openBtn.innerText = 'Open';
            openBtn.ariaLabel = `Open ${item.title}`;
            openBtn.addEventListener('click', async () => {
                const res = await window.api.shell.openFile(item.filePath);
                if (!res.success) {
                    showNotification(res.error || 'Could not open file', 'error');
                }
            });
            actions.appendChild(openBtn);
        }

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'history-action-btn';
        removeBtn.innerText = 'Remove';
        removeBtn.ariaLabel = `Remove ${item.title} from history`;
        removeBtn.addEventListener('click', async () => {
            const updated = await window.api.history.remove(item.id);
            renderHistory(updated);
        });
        actions.appendChild(removeBtn);

        row.appendChild(meta);
        row.appendChild(actions);
        historyListEl.appendChild(row);
    });
}

async function loadHistory(): Promise<void> {
    try {
        const items = await window.api.history.get();
        renderHistory(items);
    } catch {
        // Ignore initial history load errors
    }
}

clearHistoryBtn?.addEventListener('click', async () => {
    const updated = await window.api.history.clear();
    renderHistory(updated);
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

async function initializeApp(): Promise<void> {
    try {
        const prefs = await window.api.preferences.get();
        updateOutputFolderDisplay(prefs.outputFolder);
        applyFormatSelection(prefs.defaultFormat);
        qualityDropdown.value = prefs.defaultQuality;
    } catch {
        // Fall back to UI defaults
    }

    syncQualityDropdownState(false);
    await Promise.all([verifyRuntimeDependencies(), loadHistory()]);
}

void initializeApp();
