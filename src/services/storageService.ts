import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const MAX_HISTORY_ITEMS = 100;

/**
 * File-backed JSON persistence store for user preferences and download history.
 * Accepts explicit directory and default output folder paths so it can run both
 * inside Electron (`app.getPath('userData')`) and in isolated unit tests.
 */
export class JsonStorageStore {
    private readonly preferencesPath: string;
    private readonly historyPath: string;
    private readonly defaultOutputFolder: string;

    constructor(storageDir: string, defaultOutputFolder: string) {
        this.preferencesPath = path.join(storageDir, 'preferences.json');
        this.historyPath = path.join(storageDir, 'history.json');
        this.defaultOutputFolder = defaultOutputFolder;
    }

    getPreferences(): UserPreferences {
        const defaults: UserPreferences = {
            outputFolder: this.defaultOutputFolder,
            defaultFormat: 'mp4',
            defaultQuality: 'auto',
        };

        try {
            if (!fs.existsSync(this.preferencesPath)) {
                return defaults;
            }
            const raw = JSON.parse(fs.readFileSync(this.preferencesPath, 'utf-8'));
            return {
                outputFolder:
                    typeof raw?.outputFolder === 'string' && raw.outputFolder.trim()
                        ? raw.outputFolder
                        : defaults.outputFolder,
                defaultFormat: raw?.defaultFormat === 'mp3' ? 'mp3' : 'mp4',
                defaultQuality:
                    typeof raw?.defaultQuality === 'string' && raw.defaultQuality.trim()
                        ? raw.defaultQuality
                        : defaults.defaultQuality,
            };
        } catch {
            return defaults;
        }
    }

    savePreferences(partial: Partial<UserPreferences>): UserPreferences {
        const current = this.getPreferences();
        const next: UserPreferences = {
            outputFolder:
                typeof partial.outputFolder === 'string' && partial.outputFolder.trim()
                    ? partial.outputFolder.trim()
                    : current.outputFolder,
            defaultFormat:
                partial.defaultFormat === 'mp3' || partial.defaultFormat === 'mp4'
                    ? partial.defaultFormat
                    : current.defaultFormat,
            defaultQuality:
                typeof partial.defaultQuality === 'string' && partial.defaultQuality.trim()
                    ? partial.defaultQuality
                    : current.defaultQuality,
        };

        this.writeJson(this.preferencesPath, next);
        return next;
    }

    getHistory(): DownloadHistoryItem[] {
        try {
            if (!fs.existsSync(this.historyPath)) {
                return [];
            }
            const parsed = JSON.parse(fs.readFileSync(this.historyPath, 'utf-8'));
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    addHistoryItem(
        entry: Omit<DownloadHistoryItem, 'id' | 'timestamp'>
    ): DownloadHistoryItem[] {
        const current = this.getHistory();
        const item: DownloadHistoryItem = {
            ...entry,
            id: crypto.randomUUID(),
            timestamp: Date.now(),
        };

        const updated = [item, ...current].slice(0, MAX_HISTORY_ITEMS);
        this.writeJson(this.historyPath, updated);
        return updated;
    }

    removeHistoryItem(id: string): DownloadHistoryItem[] {
        const updated = this.getHistory().filter((item) => item.id !== id);
        this.writeJson(this.historyPath, updated);
        return updated;
    }

    clearHistory(): DownloadHistoryItem[] {
        this.writeJson(this.historyPath, []);
        return [];
    }

    private writeJson(filePath: string, data: unknown): void {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    }
}
