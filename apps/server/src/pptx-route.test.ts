/**
 * PowerPoint import through the real server: editable slides, stored pictures, notes, warnings
 * for content that can't be converted, and (where LibreOffice is installed) the picture fallback.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildPptx, chartFrame, picture, placeholder } from './pptx-fixture.js';
import { findSoffice } from './pptx-render.js';
import { startTestServer, type TestServer } from './test-support.js';

const deck = buildPptx([
  {
    shapes:
      placeholder('title', null, '<a:p><a:r><a:t>Welcome</a:t></a:r></a:p>') +
      picture('rIdPic', 914400, 1828800, 3657600, 2743200),
    media: { rIdPic: 'image1.png' },
    notes: 'Say hello.',
  },
  { shapes: placeholder('title', null, '<a:p><a:r><a:t>Giving</a:t></a:r></a:p>') + chartFrame() },
  { shapes: placeholder('title', null, '<a:p><a:r><a:t>Hidden</a:t></a:r></a:p>'), hidden: true },
]);

async function importDeck(server: TestServer, token: string, query = '') {
  const service = (await server.call('/api/services', { method: 'POST', token, body: { title: 'PPTX Sunday', serviceDate: '2027-01-10' } })).body.service;
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(deck)]), 'Sunday_Announcements.pptx');
  return server.call(`/api/services/${service.id}/import/pptx${query}`, { method: 'POST', token, form });
}

describe('PowerPoint import without LibreOffice', () => {
  let server: TestServer;
  let token = '';
  before(async () => {
    server = await startTestServer({ env: { SOFFICE_PATH: 'off' } });
    token = await server.login();
  });
  after(async () => {
    await server.stop();
    server.cleanup();
  });

  it('builds editable slides, stores pictures once, and warns about what it could not convert', async () => {
    const result = await importDeck(server, token);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const { item, media, warnings } = result.body;
    assert.equal(item.title, 'Sunday Announcements');
    assert.equal(item.type, 'slides');
    assert.equal(item.slides.length, 2);
    assert.equal(result.body.pictureSlides, 0);
    const [first, second] = item.slides;
    assert.equal(first.label, 'Welcome');
    assert.equal(first.notes, 'Say hello.');
    const image = first.elements.find((element: { type: string }) => element.type === 'image');
    assert.ok(image);
    assert.equal(media.length, 1);
    assert.equal(image.mediaId, media[0].id);
    assert.equal(media[0].width, 2);
    assert.equal(second.label, 'Giving');
    assert.ok(warnings.some((line: string) => line.includes('hidden slide')));
    assert.ok(warnings.some((line: string) => line.startsWith('Slide 2: a chart')));
    assert.equal((await server.call(`/api/media/${media[0].id}/file`, { token })).status < 500, true);
  });

  it('explains how to get pictures when LibreOffice is missing', async () => {
    const result = await importDeck(server, token, '?mode=pictures');
    assert.equal(result.status, 422);
    assert.match(result.body.error, /LibreOffice/);
  });

  it('rejects old .ppt files with a clear message', async () => {
    const service = (await server.call('/api/services', { method: 'POST', token, body: { title: 'Old deck', serviceDate: '2027-01-10' } })).body.service;
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])]), 'old.pptx');
    const result = await server.call(`/api/services/${service.id}/import/pptx`, { method: 'POST', token, form });
    assert.equal(result.status, 400);
    assert.match(result.body.error, /save it as \.pptx/);
  });
});

describe('PowerPoint import with LibreOffice', { skip: findSoffice() ? false : 'LibreOffice is not installed' }, () => {
  let server: TestServer;
  let token = '';
  before(async () => {
    server = await startTestServer();
    token = await server.login();
  });
  after(async () => {
    await server.stop();
    server.cleanup();
  });

  it('swaps only the slides it could not convert for pictures', { timeout: 240_000 }, async () => {
    const result = await importDeck(server, token);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.pictureSlides, 1);
    const [first, second] = result.body.item.slides;
    assert.ok(first.elements.length > 0, 'the first slide stays editable');
    assert.equal(second.background.type, 'media');
    assert.equal(second.elements.length, 0);
    assert.equal(second.label, 'Giving');
    assert.ok(!result.body.warnings.some((line: string) => line.startsWith('Slide 2')));
  });

  it('imports every slide as a picture on request', { timeout: 240_000 }, async () => {
    const result = await importDeck(server, token, '?mode=pictures');
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.pictureSlides, 2);
    assert.equal(result.body.item.slides[0].notes, 'Say hello.');
  });
});
