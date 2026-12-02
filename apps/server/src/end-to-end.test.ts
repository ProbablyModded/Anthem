/**
 * End to end, without a person: a real server; plan a service (a song with chords and an image
 * background), publish it, and download it the way the booth presenter does (its own download code,
 * apps/presenter/electron/presenter-core.cjs) into an offline cache. Then the server goes away and
 * the cached service still has everything Sunday needs; a republish updates the cache, and a
 * failed download keeps the previous good copy.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startTestServer, type TestServer } from './test-support.js';

const require = createRequire(import.meta.url);
const core = require('../../presenter/electron/presenter-core.cjs') as {
  downloadService: (options: Record<string, unknown>) => Promise<any>;
  cachedAssetUrls: (record: any, options: Record<string, unknown>) => { assetUrls: Record<string, string>; fontUrls: Record<string, string> };
};

let server: TestServer;
let token = '';
const cacheRoot = mkdtempSync(join(tmpdir(), 'anthem-booth-'));
const dirs = { servicesDir: join(cacheRoot, 'services'), mediaDir: join(cacheRoot, 'media'), fontsDir: join(cacheRoot, 'fonts') };
const image = readFileSync(resolve(import.meta.dirname, '../../web/public/backgrounds/colorful-loop.jpg'));
let serviceId = '';
let mediaId = '';

before(async () => {
  const { mkdirSync } = await import('node:fs');
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  server = await startTestServer();
  token = await server.login();
});

after(async () => {
  await server.stop();
  server.cleanup();
  rmSync(cacheRoot, { recursive: true, force: true });
});

describe('plan → publish → booth download', () => {
  it('plans and publishes a service with a song and an image background', async () => {
    const song = await server.call('/api/songs', {
      method: 'POST',
      token,
      body: { title: 'E2E Song', songKey: 'G', sections: [{ label: 'Verse 1', text: 'Line one\nLine two', chords: 'G     C\nLine one' }] },
    });
    assert.equal(song.status, 201);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'background.jpg');
    const media = await server.call('/api/media', { method: 'POST', token, form });
    assert.equal(media.status, 201);
    mediaId = media.body.media.id;

    const service = (await server.call('/api/services', { method: 'POST', token, body: { title: 'E2E Sunday', serviceDate: '2027-01-03' } })).body.service;
    serviceId = service.id;
    const item = (await server.call(`/api/services/${serviceId}/items`, { method: 'POST', token, body: { type: 'song', sourceId: song.body.song.id } })).body.item;
    const background = await server.call(`/api/services/${serviceId}/items/${item.id}`, {
      method: 'PATCH',
      token,
      body: { meta: { ...item.meta, background: { type: 'media', mediaId } } },
    });
    assert.equal(background.status, 200);
    assert.equal((await server.call(`/api/services/${serviceId}/publish`, { method: 'POST', token })).status, 200);
  });

  it('downloads the published service, its slides and media into the booth cache', async () => {
    const progress: string[] = [];
    const record = await core.downloadService({ base: server.base, token, serviceId, dirs, onProgress: (event: { phase: string }) => progress.push(event.phase), retryDelayMs: 10 });
    assert.equal(record.payload.service.title, 'E2E Sunday');
    const song = record.payload.items.find((entry: { type: string }) => entry.type === 'song');
    assert.ok(song.slides.length > 0, 'song slides are in the snapshot');
    assert.ok(song.slides.some((slide: { chords?: string }) => (slide.chords ?? '').includes('G')), 'stage chords travel with the slides');
    assert.deepEqual(record.payload.media.map((entry: { id: string }) => entry.id), [mediaId]);
    assert.deepEqual(progress.at(-1), 'done');

    const cached = join(dirs.mediaDir, mediaId, record.files[mediaId]);
    assert.ok(readFileSync(cached).equals(image), 'the background is on disk, byte for byte');
    assert.ok(existsSync(join(dirs.servicesDir, `${serviceId}.json`)));
  });

  it('still has everything once the server is gone', async () => {
    await server.stop();
    const record = JSON.parse(readFileSync(join(dirs.servicesDir, `${serviceId}.json`), 'utf8'));
    const urls = core.cachedAssetUrls(record, { mediaDir: dirs.mediaDir, fontsDir: dirs.fontsDir, base: 'http://127.0.0.1:5000' });
    assert.equal(urls.assetUrls[mediaId], `http://127.0.0.1:5000/media/${mediaId}/${encodeURIComponent(record.files[mediaId])}`);
    // A download attempt while the server is down fails without touching the good copy.
    await assert.rejects(core.downloadService({ base: server.base, token, serviceId, dirs, retryDelayMs: 1 }));
    assert.equal(JSON.parse(readFileSync(join(dirs.servicesDir, `${serviceId}.json`), 'utf8')).version, record.version);
    await server.start();
  });

  it('picks up a republished version, reusing files it already has', async () => {
    const before = JSON.parse(readFileSync(join(dirs.servicesDir, `${serviceId}.json`), 'utf8'));
    await server.call(`/api/services/${serviceId}/items`, { method: 'POST', token, body: { type: 'slides', title: 'Announcements' } });
    assert.equal((await server.call(`/api/services/${serviceId}/publish`, { method: 'POST', token })).status, 200);
    let fetched = 0;
    const counting = (url: string, init: RequestInit) => {
      if (url.includes('/api/media/')) fetched += 1;
      return fetch(url, init);
    };
    const record = await core.downloadService({ base: server.base, token, serviceId, dirs, fetchImpl: counting, retryDelayMs: 10 });
    assert.ok(record.version > before.version);
    assert.deepEqual(record.payload.items.map((entry: { title: string }) => entry.title).slice(-1), ['Announcements']);
    assert.equal(fetched, 0, 'the background was already cached');
  });

  it('keeps the previous good copy when a media file fails to download', async () => {
    const before = JSON.parse(readFileSync(join(dirs.servicesDir, `${serviceId}.json`), 'utf8'));
    rmSync(join(dirs.mediaDir, mediaId), { recursive: true, force: true });
    const failing = (url: string, init: RequestInit) => (url.includes('/api/media/') ? Promise.resolve(new Response('nope', { status: 500 })) : fetch(url, init));
    await assert.rejects(core.downloadService({ base: server.base, token, serviceId, dirs, fetchImpl: failing, retryDelayMs: 1 }), /could not be prepared.*1 file\(s\) failed/);
    assert.equal(JSON.parse(readFileSync(join(dirs.servicesDir, `${serviceId}.json`), 'utf8')).cachedAt, before.cachedAt);
  });
});
