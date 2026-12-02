import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import {
    buildDownloadArgs,
    mapYtDlpError,
    parseProgressLine,
    PhaseTrackerState,
    updatePhaseFromLine,
    validateVideoUrl,
} from '../src/services/ytdlpUtils';

describe('validateVideoUrl', () => {
    it('accepts valid YouTube watch, music, and youtu.be URLs', () => {
        const watchRes = validateVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
        assert.equal(watchRes.valid, true);
        assert.equal(watchRes.normalizedUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

        const shortRes = validateVideoUrl('https://youtu.be/dQw4w9WgXcQ');
        assert.equal(shortRes.valid, true);

        const musicRes = validateVideoUrl('http://music.youtube.com/watch?v=abc123');
        assert.equal(musicRes.valid, true);
    });

    it('rejects leading-dash CLI flag injection attempts', () => {
        const res = validateVideoUrl('--exec=calc.exe');
        assert.equal(res.valid, false);
        assert.match(res.error ?? '', /cannot start with "-"/i);
    });

    it('rejects non-http protocols, non-YouTube domains, and playlist-only links', () => {
        assert.equal(validateVideoUrl('').valid, false);
        assert.equal(validateVideoUrl('file:///etc/passwd').valid, false);
        assert.equal(validateVideoUrl('javascript:alert(1)').valid, false);
        assert.equal(validateVideoUrl('https://example.com/watch?v=123').valid, false);
        assert.equal(validateVideoUrl('https://youtu.be/').valid, false);
        assert.equal(validateVideoUrl('https://www.youtube.com/playlist?list=PL123').valid, false);
    });
});

describe('buildDownloadArgs', () => {
    const outDir = path.join('/tmp', 'downloads');
    const videoUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    it('prioritizes MP3 mode over a previously selected video formatId', () => {
        const args = buildDownloadArgs(
            videoUrl,
            { format: 'mp3', quality: '1080', formatId: '137', formatHasVideo: true },
            outDir
        );
        assert.ok(args.includes('--extract-audio'));
        assert.ok(args.includes('mp3'));
        assert.equal(args.includes('-f'), false);
        assert.equal(args[args.length - 2], '--');
        assert.equal(args[args.length - 1], videoUrl);
    });

    it('passes audio-only formatId in MP3 mode when formatHasVideo is false', () => {
        const args = buildDownloadArgs(
            videoUrl,
            { format: 'mp3', quality: 'auto', formatId: '140', formatHasVideo: false },
            outDir
        );
        const fIdx = args.indexOf('-f');
        assert.notEqual(fIdx, -1);
        assert.equal(args[fIdx + 1], '140');
        assert.ok(args.includes('--extract-audio'));
    });

    it('does not append +bestaudio when formatId already includes audio', () => {
        const args = buildDownloadArgs(
            videoUrl,
            { format: 'mp4', quality: 'auto', formatId: '22', formatHasAudio: true },
            outDir
        );
        const fIdx = args.indexOf('-f');
        assert.equal(args[fIdx + 1], '22');
        assert.ok(args.includes('--merge-output-format'));
        assert.ok(args.includes('mp4'));
    });

    it('appends +bestaudio/best when formatId is video-only', () => {
        const args = buildDownloadArgs(
            videoUrl,
            { format: 'mp4', quality: 'auto', formatId: '137', formatHasAudio: false },
            outDir
        );
        const fIdx = args.indexOf('-f');
        assert.equal(args[fIdx + 1], '137+bestaudio/best');
    });

    it('handles 480p and other quality presets without falling back to best', () => {
        const args480 = buildDownloadArgs(videoUrl, { format: 'mp4', quality: '480' }, outDir);
        const fIdx480 = args480.indexOf('-f');
        assert.equal(args480[fIdx480 + 1], 'bestvideo[height<=480]+bestaudio/best[height<=480]/best');

        const argsAuto = buildDownloadArgs(videoUrl, { format: 'mp4', quality: 'auto' }, outDir);
        const fIdxAuto = argsAuto.indexOf('-f');
        assert.equal(argsAuto[fIdxAuto + 1], 'bestvideo+bestaudio/best');
    });

    it('always includes --no-playlist, --no-overwrites, and -- before the URL', () => {
        const args = buildDownloadArgs(videoUrl, { format: 'mp4', quality: '1080' }, outDir);
        assert.ok(args.includes('--no-playlist'));
        assert.ok(args.includes('--no-overwrites'));
        assert.equal(args[args.length - 2], '--');
        assert.equal(args[args.length - 1], videoUrl);
    });
});

describe('parseProgressLine', () => {
    it('parses percentage, speed, and ETA from progress template lines', () => {
        const parsed = parseProgressLine(' 45.2%| 1.2MiB/s|00:05');
        assert.deepEqual(parsed, {
            percentage: 45.2,
            speed: '1.2MiB/s',
            eta: '00:05',
        });
    });

    it('clamps out-of-range percentages and ignores non-progress lines', () => {
        assert.equal(parseProgressLine('120%|2MiB/s|00:00')?.percentage, 100);
        assert.equal(parseProgressLine('[download] Destination: video.mp4'), null);
        assert.equal(parseProgressLine('NA|NA|NA'), null);
    });
});

describe('updatePhaseFromLine', () => {
    it('tracks video, audio, merger, and output file path transitions', () => {
        const state: PhaseTrackerState = {
            downloadCount: 0,
            currentPhase: 'Starting download...',
            lastPercentage: 0,
            destinations: [],
        };

        const p1 = updatePhaseFromLine('[download] Destination: /tmp/Video.f137.mp4', 'mp4', state);
        assert.equal(p1.phaseChanged, true);
        assert.equal(p1.phase, 'Downloading video...');

        const p2 = updatePhaseFromLine('[download] Destination: /tmp/Video.f140.m4a', 'mp4', state);
        assert.equal(p2.phaseChanged, true);
        assert.equal(p2.phase, 'Downloading audio...');

        const p3 = updatePhaseFromLine('[Merger] Merging formats into "/tmp/Video.mp4"', 'mp4', state);
        assert.equal(p3.phaseChanged, true);
        assert.equal(p3.phase, 'Merging video & audio...');
        assert.equal(state.finalFilePath, '/tmp/Video.mp4');

        const p4 = updatePhaseFromLine('FLUXDROP_FILE:/tmp/FinalVideo.mp4', 'mp4', state);
        assert.equal(p4.isPrintMarker, true);
        assert.equal(state.finalFilePath, '/tmp/FinalVideo.mp4');
    });

    it('detects ExtractAudio conversion phase for MP3 downloads', () => {
        const state: PhaseTrackerState = {
            downloadCount: 0,
            currentPhase: 'Downloading audio...',
            lastPercentage: 0,
            destinations: [],
        };

        const p = updatePhaseFromLine('[ExtractAudio] Destination: /tmp/Song.mp3', 'mp3', state);
        assert.equal(p.phaseChanged, true);
        assert.equal(p.phase, 'Converting to MP3...');
        assert.equal(state.finalFilePath, '/tmp/Song.mp3');
    });
});

describe('mapYtDlpError', () => {
    it('classifies missing ffmpeg, network, unavailable video, and invalid URL errors', () => {
        assert.equal(mapYtDlpError('ERROR: ffmpeg is not installed').type, 'SYSTEM_ERROR');
        assert.equal(mapYtDlpError('ERROR: Private video. Sign in if you have been granted access').type, 'UNAVAILABLE_VIDEO');
        assert.equal(mapYtDlpError('ERROR: Unable to download webpage: timed out').type, 'NETWORK_ERROR');
        assert.equal(mapYtDlpError('ERROR: Unsupported URL: https://foo.bar').type, 'INVALID_URL');
        assert.equal(mapYtDlpError('Something unexpected', 1).type, 'UNKNOWN');
    });
});
