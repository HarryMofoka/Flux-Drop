import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { JsonStorageStore } from '../src/services/storageService';

describe('JsonStorageStore', () => {
    it('returns default preferences and persists partial updates', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxdrop-store-'));
        const defaultOut = path.join(tmpDir, 'Downloads');
        const store = new JsonStorageStore(tmpDir, defaultOut);

        const initial = store.getPreferences();
        assert.deepEqual(initial, {
            outputFolder: defaultOut,
            defaultFormat: 'mp4',
            defaultQuality: 'auto',
        });

        const updated = store.savePreferences({
            defaultFormat: 'mp3',
            outputFolder: path.join(tmpDir, 'Music'),
        });
        assert.equal(updated.defaultFormat, 'mp3');
        assert.equal(updated.defaultQuality, 'auto');
        assert.equal(updated.outputFolder, path.join(tmpDir, 'Music'));

        const reloaded = new JsonStorageStore(tmpDir, defaultOut).getPreferences();
        assert.deepEqual(reloaded, updated);
    });

    it('persists, removes, and clears download history items', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxdrop-history-'));
        const store = new JsonStorageStore(tmpDir, tmpDir);

        assert.deepEqual(store.getHistory(), []);

        const afterAdd = store.addHistoryItem({
            url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            title: 'Test Video',
            uploader: 'Test Channel',
            format: 'mp4',
            quality: '1080',
            filePath: path.join(tmpDir, 'Test Video.mp4'),
            status: 'Completed',
        });

        assert.equal(afterAdd.length, 1);
        assert.equal(afterAdd[0].title, 'Test Video');
        assert.ok(afterAdd[0].id);

        const afterRemove = store.removeHistoryItem(afterAdd[0].id);
        assert.equal(afterRemove.length, 0);

        store.addHistoryItem({
            url: 'https://youtu.be/abc',
            title: 'Second Video',
            uploader: 'Channel',
            format: 'mp3',
            quality: 'MP3',
            filePath: path.join(tmpDir, 'Second Video.mp3'),
            status: 'Completed',
        });
        assert.equal(store.getHistory().length, 1);

        assert.deepEqual(store.clearHistory(), []);
        assert.deepEqual(store.getHistory(), []);
    });
});
