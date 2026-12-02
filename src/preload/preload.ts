import { contextBridge, ipcRenderer } from 'electron';

/**
 * Exposes a strongly-typed, minimal IPC bridge onto `window.api`
 * for the sandboxed renderer process.
 */
const api: FluxDropApi = {
    windowControl: {
        minimize: () => ipcRenderer.send('window:minimize'),
        maximize: () => ipcRenderer.send('window:maximize'),
        close: () => ipcRenderer.send('window:close'),
    },
    system: {
        checkDependencies: () => ipcRenderer.invoke('system:checkDependencies'),
    },
    preferences: {
        get: () => ipcRenderer.invoke('preferences:get'),
        update: (partial: Partial<UserPreferences>) => ipcRenderer.invoke('preferences:update', partial),
    },
    dialog: {
        selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
    },
    shell: {
        showInFolder: (filePath: string) => ipcRenderer.invoke('shell:showInFolder', filePath),
        openFile: (filePath: string) => ipcRenderer.invoke('shell:openFile', filePath),
    },
    history: {
        get: () => ipcRenderer.invoke('history:get'),
        remove: (id: string) => ipcRenderer.invoke('history:remove', id),
        clear: () => ipcRenderer.invoke('history:clear'),
    },
    video: {
        getInfo: (url: string) => ipcRenderer.invoke('video:getInfo', url),
    },
    download: {
        start: (url: string, options: DownloadOptions) => ipcRenderer.send('download:start', { url, options }),
        cancel: () => ipcRenderer.send('download:cancel'),
        onProgress: (callback: (data: DownloadProgressData) => void) =>
            ipcRenderer.on('download:progress', (_event, value: DownloadProgressData) => callback(value)),
        onStatus: (callback: (data: DownloadStatusData) => void) =>
            ipcRenderer.on('download:status', (_event, value: DownloadStatusData) => callback(value)),
    },
};

contextBridge.exposeInMainWorld('api', api);
