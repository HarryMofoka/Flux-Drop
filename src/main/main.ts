import { app, BrowserWindow, dialog, ipcMain, IpcMainEvent, IpcMainInvokeEvent, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { downloadService } from '../services/downloadService';
import { JsonStorageStore } from '../services/storageService';

let storageStore: JsonStorageStore | null = null;

function getStorage(): JsonStorageStore {
  if (!storageStore) {
    storageStore = new JsonStorageStore(app.getPath('userData'), app.getPath('downloads'));
  }
  return storageStore;
}

function createWindow() {
  const rendererHtmlPath = path.join(__dirname, '..', 'renderer', 'index.html');
  const allowedUrl = pathToFileURL(rendererHtmlPath).toString();

  const win = new BrowserWindow({
    width: 900,
    height: 760,
    minWidth: 800,
    minHeight: 620,
    backgroundColor: '#0b0b16',
    show: false,
    frame: false, // Custom frameless window for desktop utility feel
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Security hardening: deny popups and block unexpected navigation away from app bundle
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    if (navigationUrl !== allowedUrl) {
      event.preventDefault();
    }
  });

  win.loadFile(rendererHtmlPath);

  win.once('ready-to-show', () => {
    win.show();
  });
}

app.whenReady().then(() => {
  getStorage();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC handlers for window control (since frame: false)
ipcMain.on('window:minimize', (event: IpcMainEvent) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});

ipcMain.on('window:maximize', (event: IpcMainEvent) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win?.isMaximized()) {
    win.unmaximize();
  } else {
    win?.maximize();
  }
});

ipcMain.on('window:close', (event: IpcMainEvent) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});

// IPC handler for checking yt-dlp / ffmpeg binary availability
ipcMain.handle('system:checkDependencies', async () => {
  return downloadService.checkDependencies();
});

// IPC handlers for persisted user preferences & output folder picker
ipcMain.handle('preferences:get', async () => {
  return getStorage().getPreferences();
});

ipcMain.handle('preferences:update', async (_event: IpcMainInvokeEvent, partial: Partial<UserPreferences>) => {
  return getStorage().savePreferences(partial);
});

ipcMain.handle('dialog:selectFolder', async (event: IpcMainInvokeEvent): Promise<FolderSelectionResult> => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const currentPrefs = getStorage().getPreferences();
  const dialogOptions: Electron.OpenDialogOptions = {
    title: 'Choose Download Folder',
    defaultPath: currentPrefs.outputFolder,
    properties: ['openDirectory', 'createDirectory'],
  };

  const result = win
    ? await dialog.showOpenDialog(win, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const folderPath = result.filePaths[0];
  getStorage().savePreferences({ outputFolder: folderPath });
  return { canceled: false, folderPath };
});

// IPC handlers for post-download file reveal and open actions
ipcMain.handle('shell:showInFolder', async (_event: IpcMainInvokeEvent, filePath: string): Promise<ShellActionResult> => {
  if (!filePath || typeof filePath !== 'string') {
    return { success: false, error: 'No file path available.' };
  }
  const resolved = path.resolve(filePath);
  if (fs.existsSync(resolved)) {
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const err = await shell.openPath(resolved);
      return err ? { success: false, error: err } : { success: true };
    }
    shell.showItemInFolder(resolved);
    return { success: true };
  }

  const parentDir = path.dirname(resolved);
  if (fs.existsSync(parentDir)) {
    const err = await shell.openPath(parentDir);
    return err ? { success: false, error: err } : { success: true };
  }

  return { success: false, error: 'File or folder no longer exists on disk.' };
});

ipcMain.handle('shell:openFile', async (_event: IpcMainInvokeEvent, filePath: string): Promise<ShellActionResult> => {
  if (!filePath || typeof filePath !== 'string') {
    return { success: false, error: 'No file path available.' };
  }
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return { success: false, error: 'File no longer exists on disk.' };
  }
  const err = await shell.openPath(resolved);
  return err ? { success: false, error: err } : { success: true };
});

// IPC handlers for download history management
ipcMain.handle('history:get', async () => {
  return getStorage().getHistory();
});

ipcMain.handle('history:remove', async (_event: IpcMainInvokeEvent, id: string) => {
  return getStorage().removeHistoryItem(id);
});

ipcMain.handle('history:clear', async () => {
  return getStorage().clearHistory();
});

// IPC handler for fetching video metadata & available formats
ipcMain.handle('video:getInfo', async (_event: IpcMainInvokeEvent, url: string) => {
  return downloadService.getVideoInfo(url);
});

ipcMain.on('download:start', (event: IpcMainEvent, { url, options }: { url: string; options: DownloadOptions }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;

  const store = getStorage();
  const prefs = store.getPreferences();

  void downloadService.startDownload(win, url, options, prefs.outputFolder, (status, filePath) => {
    const resolvedPath = filePath || prefs.outputFolder;
    const derivedTitle =
      options.title?.trim() ||
      (filePath ? path.basename(filePath, path.extname(filePath)) : 'YouTube Download');

    store.addHistoryItem({
      url,
      title: derivedTitle,
      uploader: options.uploader?.trim() || 'YouTube',
      format: options.format,
      quality: options.format === 'mp3' ? 'MP3' : options.quality,
      filePath: resolvedPath,
      status,
    });
  });
});

ipcMain.on('download:cancel', (event: IpcMainEvent) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    downloadService.cancelDownload(win);
  }
});
