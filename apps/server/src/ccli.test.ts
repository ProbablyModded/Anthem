/**
 * CCLI reporting against a real server: songs shown by the presenter (live relay and the offline
 * queue), the per-service report, admin edits, marking it reported, the CSV, and CCLI metadata
 * from SongSelect files.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startTestServer, type TestServer } from './test-support.js';

let server: TestServer;
let token = '';
const call: TestServer['call'] = (path, options) => server.call(path, { token, ...options });

async function songFile(name: string, content: string) {
  const form = new FormData();
  form.append('file', new Blob([content], { type: 'text/plain' }), name);
  return call('/api/songs/import/file', { method: 'POST', form });
}

before(async () => {
  server = await startTestServer();
  token = await server.login();
});

after(async () => {
  await server.stop();
  server.cleanup();
});

describe('CCLI metadata from SongSelect files', () => {
  it('stores CCLI details, fills them into an existing song, and keeps the church license number', async () => {
    const plain = await call('/api/songs', { method: 'POST', body: { title: 'Way Maker', ccli: '7115744', sections: [{ label: 'Verse', text: 'You are here' }] } });
    assert.equal(plain.status, 201);
    assert.equal(plain.body.song.ccliMeta, null);

    const imported = await songFile(
      'way-maker.txt',
      ['Way Maker', '', 'Verse 1', 'You are here moving in our midst', '', 'CCLI Song # 7115744', 'Osinachi Kalu Okoro Egbu', '© 2016 Integrity Music Europe', 'CCLI License # 7654321'].join('\n'),
    );
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.equal(imported.body.updated, true);
    assert.ok(imported.body.filled.includes('CCLI details'));
    assert.equal(imported.body.song.id, plain.body.song.id);
    assert.deepEqual(imported.body.song.ccliMeta.writers, ['Osinachi Kalu Okoro Egbu']);
    assert.deepEqual(imported.body.song.ccliMeta.copyrights, ['Integrity Music Europe']);
    assert.equal(imported.body.song.ccliMeta.copyrightYear, '2016');

    const config = await call('/api/ccli/config');
    assert.equal(config.body.config.licenseNumber, '7654321');
  });

  it('accepts CCLI details from the presenter’s SongSelect import and only fills gaps on re-import', async () => {
    const created = await call('/api/songs', {
      method: 'POST',
      body: { title: 'Goodness Of God', sections: [{ label: 'Verse', text: 'I love You Lord' }], ccliMeta: { songNumber: '7117726', title: 'Goodness Of God', artist: 'Bethel Music', writers: ['Ed Cash', 'Jason Ingram'], importedFrom: 'songselect' } },
    });
    assert.equal(created.body.song.ccli, '7117726');
    assert.equal(created.body.song.ccliMeta.artist, 'Bethel Music');
    const filled = await call(`/api/songs/${created.body.song.id}`, {
      method: 'PATCH',
      body: { ccliMeta: { songNumber: '7117726', artist: 'Someone else', administrators: ['Capitol CMG Publishing'] }, fillCcliMeta: true },
    });
    assert.equal(filled.body.song.ccliMeta.artist, 'Bethel Music');
    assert.deepEqual(filled.body.song.ccliMeta.administrators, ['Capitol CMG Publishing']);
  });
});

describe('CCLI reporting', () => {
  let serviceId = '';
  let reportId = '';
  const songs: Record<string, string> = {};

  it('records the songs that reach the screens', async () => {
    for (const [key, body] of Object.entries({
      shown: { title: 'Shown Song', author: 'Writer A', ccli: '1000001' },
      offline: { title: 'Offline Song', author: 'Writer B', ccli: '1000002' },
      unnumbered: { title: 'Our Own Song' },
      hymn: { title: 'Old Hymn', ccli: '22025', copyright: 'Public Domain' },
      planned: { title: 'Planned Song', ccli: '1000003' },
      blacked: { title: 'Blacked Out Song', ccli: '1000004' },
    })) {
      songs[key] = (await call('/api/songs', { method: 'POST', body: { ...body, sections: [{ label: 'Verse', text: 'Words' }] } })).body.song.id;
    }
    serviceId = (await call('/api/services', { method: 'POST', body: { title: 'Sunday Morning', serviceDate: '2026-11-01' } })).body.service.id;
    for (const songId of Object.values(songs)) {
      const added = await call(`/api/services/${serviceId}/items`, { method: 'POST', body: { type: 'song', sourceId: songId } });
      assert.equal(added.status, 201, JSON.stringify(added.body));
    }
    assert.equal((await call(`/api/services/${serviceId}/publish`, { method: 'POST' })).status, 200);

    // Live relay: shown, then a blacked-out song, then not live.
    const live = (songId: string, extra: Record<string, unknown> = {}) =>
      call(`/api/live/${serviceId}`, { method: 'PUT', body: { serviceTitle: 'Sunday Morning', live: true, black: false, songId, ...extra } });
    await live(songs.shown!);
    await live(songs.blacked!, { black: true });
    await live(songs.planned!, { live: false });
    await live(songs.hymn!);
    // The presenter's offline queue, sent later.
    const queued = await call('/api/ccli/shown', {
      method: 'POST',
      body: { events: [{ serviceId, songId: songs.offline, shownAt: '2026-11-01T16:00:00Z' }, { serviceId, songId: songs.unnumbered }, { serviceId: 'nope', songId: songs.offline }] },
    });
    assert.deepEqual(queued.body, { recorded: 2 });
  });

  it('prepares a report per service once it is due', async () => {
    const saved = await call('/api/ccli/config', { method: 'PUT', body: { licenseNumber: '7654321', delayDays: 0 } });
    assert.equal(saved.status, 200);
    const list = await call('/api/ccli/reports');
    assert.equal(list.status, 200);
    const report = list.body.reports.find((entry: { serviceId: string }) => entry.serviceId === serviceId);
    assert.ok(report, 'the service has a report');
    reportId = report.id;
    assert.equal(report.status, 'ready');
    assert.equal(report.content.licenseNumber, '7654321');
    assert.deepEqual(
      report.content.lines.map((line: { ccli: string; counts: { digital: number } }) => [line.ccli, line.counts.digital]).sort(),
      [['1000001', 1], ['1000002', 1]],
    );
    const reasons = Object.fromEntries(report.content.excluded.map((entry: { title: string; reason: string }) => [entry.title, entry.reason]));
    assert.deepEqual(reasons, { 'Old Hymn': 'public-domain', 'Our Own Song': 'no-ccli-number', 'Planned Song': 'not-shown', 'Blacked Out Song': 'not-shown' });
  });

  it('picks up a CCLI number added later, and keeps admin edits', async () => {
    await call(`/api/songs/${songs.unnumbered}`, { method: 'PATCH', body: { ccli: '1000009' } });
    const edited = await call(`/api/ccli/reports/${reportId}`, { method: 'PUT', body: { edits: { excludedSongIds: [songs.offline], counts: { [songs.shown!]: { print: 150 } } } } });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    const lines = Object.fromEntries(edited.body.report.content.lines.map((line: { ccli: string; counts: Record<string, number> }) => [line.ccli, line.counts]));
    assert.equal(lines['1000009']?.digital, 1);
    assert.equal(lines['1000001']?.print, 150);
    assert.equal(lines['1000002'], undefined);
  });

  it('only admins see reports', async () => {
    await call('/api/users', { method: 'POST', body: { name: 'Ed', email: 'editor@anthem.test', password: 'editor-password-1', role: 'editor' } });
    const editor = await server.login('editor@anthem.test', 'editor-password-1');
    assert.equal((await server.call('/api/ccli/reports', { token: editor })).status, 403);
    assert.equal((await server.call('/api/ccli/shown', { method: 'POST', token: editor, body: { events: [] } })).status, 200);
  });

  it('refuses the CCLI API adapter until CCLI grants access', async () => {
    await call('/api/ccli/config', { method: 'PUT', body: { adapter: 'ccli-api' } });
    const refused = await call(`/api/ccli/reports/${reportId}/submit`, { method: 'POST' });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /partners/);
    await call('/api/ccli/config', { method: 'PUT', body: { adapter: 'manual' } });
  });

  it('marks a report reported, exports it, and can reopen it', async () => {
    const sent = await call(`/api/ccli/reports/${reportId}/submit`, { method: 'POST' });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.report.status, 'submitted');
    assert.match(sent.body.report.reference, /reporting\.ccli\.com/);
    // A sent report no longer changes.
    assert.equal((await call(`/api/ccli/reports/${reportId}`, { method: 'PUT', body: { edits: {} } })).status, 409);

    const csv = await call('/api/ccli/reports.csv?from=2026-11-01&to=2026-11-30');
    const text = csv.raw.toString('utf8');
    assert.match(text, /"1000001","Shown Song","Writer A","150","1","0","0","0","2026-11-01 Sunday Morning"/);

    const reopened = await call(`/api/ccli/reports/${reportId}/reopen`, { method: 'POST' });
    assert.equal(reopened.body.report.status, 'ready');
  });

  it('closes a service with nothing to report on its own', async () => {
    const hymnOnly = (await call('/api/services', { method: 'POST', body: { title: 'Hymn sing', serviceDate: '2026-11-02' } })).body.service.id;
    await call(`/api/services/${hymnOnly}/items`, { method: 'POST', body: { type: 'song', sourceId: songs.hymn } });
    await call(`/api/services/${hymnOnly}/publish`, { method: 'POST' });
    await call(`/api/live/${hymnOnly}`, { method: 'PUT', body: { live: true, black: false, songId: songs.hymn } });
    const list = await call('/api/ccli/reports');
    const report = list.body.reports.find((entry: { serviceId: string }) => entry.serviceId === hymnOnly);
    assert.equal(report.status, 'skipped');
  });
});
