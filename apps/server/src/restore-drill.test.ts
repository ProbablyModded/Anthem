/**
 * Restore drill: back up a server with a service, a song and a media file, restore the backup on a
 * brand-new server, restart it, and check everything came back (accounts, library, media bytes,
 * published snapshot). See docs/DISASTER_RECOVERY.md.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { startTestServer, type TestServer } from './test-support.js';

const servers: TestServer[] = [];
after(async () => {
  for (const server of servers) {
    await server.stop();
    server.cleanup();
  }
});

async function backupOf(server: TestServer, token: string): Promise<Buffer> {
  const backup = await server.call('/api/admin/backup', { token });
  assert.equal(backup.status, 200);
  assert.equal(backup.raw.subarray(0, 2).toString('latin1'), 'PK', 'a zip file');
  return backup.raw;
}

async function restoreInto(server: TestServer, token: string, zip: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(zip)], { type: 'application/zip' }), 'anthem-backup.zip');
  const result = await server.call('/api/admin/restore', { method: 'POST', token, form });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(result.body.restartRequired, true);
  // Applied on the next start.
  await server.stop();
  await server.start();
}

describe('restore drill', () => {
  it('brings back accounts, songs, services, media, fonts and published snapshots on a new server', async () => {
    const source = await startTestServer();
    servers.push(source);
    const token = await source.login();

    const song = await source.call('/api/songs', { method: 'POST', token, body: { title: 'Drill Song', author: 'Tester', sections: [{ label: 'Verse 1', text: 'Line one\nLine two', chords: 'G  C' }], songKey: 'G' } });
    assert.equal(song.status, 201, JSON.stringify(song.body));

    const image = readFileSync(resolve(import.meta.dirname, '../../web/public/backgrounds/colorful-cloud.jpg'));
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'drill.jpg');
    const media = await source.call('/api/media', { method: 'POST', token, form });
    assert.equal(media.status, 201, JSON.stringify(media.body));

    // A custom font (the server stores the bytes as they are).
    const fontBytes = Buffer.from('not-really-a-font-but-bytes-to-compare');
    const fontForm = new FormData();
    fontForm.append('file', new Blob([new Uint8Array(fontBytes)], { type: 'font/ttf' }), 'Drill.ttf');
    const font = await source.call('/api/fonts', { method: 'POST', token, form: fontForm });
    assert.equal(font.status, 201, JSON.stringify(font.body));

    const service = (await source.call('/api/services', { method: 'POST', token, body: { title: 'Drill Service', serviceDate: '2026-12-27' } })).body.service;
    await source.call(`/api/services/${service.id}/items`, { method: 'POST', token, body: { type: 'song', sourceId: song.body.song.id } });
    const published = await source.call(`/api/services/${service.id}/publish`, { method: 'POST', token });
    assert.equal(published.status, 200, JSON.stringify(published.body));
    const snapshot = (await source.call(`/api/services/${service.id}/snapshot`, { token })).body.snapshot;

    const zip = await backupOf(source, token);

    // A brand-new server (different admin), restored from the backup.
    const target = await startTestServer({ adminEmail: 'other@anthem.test' });
    servers.push(target);
    await restoreInto(target, await target.login(), zip);

    // The source's accounts came back; the new server's own admin is gone with its old database.
    const restoredToken = await target.login(source.adminEmail, source.adminPassword);
    assert.equal((await target.call('/api/auth/login', { method: 'POST', body: { email: 'other@anthem.test', password: target.adminPassword } })).status, 401);

    const songs = (await target.call('/api/songs?q=Drill', { token: restoredToken })).body.songs;
    assert.equal(songs.length, 1);
    assert.equal(songs[0].sections[0].chords, 'G  C');

    const restoredMedia = (await target.call('/api/media', { token: restoredToken })).body.media;
    assert.equal(restoredMedia.length, 1);
    const file = await target.call(`/api/media/${restoredMedia[0].id}/file`, { token: restoredToken });
    assert.equal(file.status, 200);
    assert.ok(file.raw.equals(image), 'the media file is byte-for-byte the same');

    const restoredFont = await target.call(`/api/fonts/${font.body.font.id}/file`, { token: restoredToken });
    assert.equal(restoredFont.status, 200);
    assert.ok(restoredFont.raw.equals(fontBytes), 'the font file came back');

    const restoredSnapshot = (await target.call(`/api/services/${service.id}/snapshot`, { token: restoredToken })).body.snapshot;
    assert.deepEqual(restoredSnapshot.payload, snapshot.payload);
  });

  it('backs up and restores a server with no media yet', async () => {
    const source = await startTestServer();
    servers.push(source);
    const zip = await backupOf(source, await source.login());
    const target = await startTestServer();
    servers.push(target);
    await restoreInto(target, await target.login(), zip);
    await target.login(source.adminEmail, source.adminPassword);
  });
});
