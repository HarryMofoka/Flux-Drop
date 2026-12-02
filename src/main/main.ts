import { app, BrowserWindow, ipcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { downloadService } from '../services/downloadService';

function createWindow() {
  const rendererHtmlPath = path.join(__dirname, '..', 'renderer', 'index.html');
  const allowedUrl = pathToFileURL(rendererHtmlPath).toString();

  const win = new BrowserWindow({
    width: 900,
    height: 700,
    minWidth: 800,
    minHeight: 600,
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

// IPC handler for fetching video metadata & available formats
ipcMain.handle('video:getInfo', async (_event: IpcMainInvokeEvent, url: string) => {
  return downloadService.getVideoInfo(url);
});

ipcMain.on('download:start', (event: IpcMainEvent, { url, options }: { url: string; options: DownloadOptions }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    downloadService.startDownload(win, url, options);
  }
});

ipcMain.on('download:cancel', (event: IpcMainEvent) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    downloadService.cancelDownload(win);
  }
});
