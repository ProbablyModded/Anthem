/**
 * API.Bible lookups against a local stand-in for API.Bible (no real key or network): setting the
 * key, listing and adding a Bible, passage and chapter lookups from its JSON content, search,
 * error messages, and the Fair Use (FUMS) report.
 */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { startTestServer, type TestServer } from './test-support.js';

const KEY = 'test-key-1234';
const BIBLE = { id: 'abc123def4567890-01', name: 'Test Standard Version', abbreviation: 'TSV', abbreviationLocal: 'TSV', language: { id: 'eng', name: 'English' }, description: 'Test' };
const fumsHits: string[] = [];
const requests: string[] = [];

// Content shaped like API.Bible's content-type=json: verse-number tags and text nodes with verseId.
const verse = (id: string, number: string, text: string) => [
  { name: 'verse', type: 'tag', attrs: { number, style: 'v', sid: id.replace(/\./, ' ').replace(/\.(\d+)$/, ':$1') }, items: [{ text: number, type: 'text' }] },
  { text, type: 'text', attrs: { verseId: id, verseOrgIds: [id] } },
];
const content = (verses: Array<[string, string, string]>) => [{ name: 'para', type: 'tag', attrs: { style: 'p' }, items: verses.flatMap(([id, n, t]) => verse(id, n, t)) }];

let mock: Server;
let mockBase = '';
let server: TestServer;
let token = '';

before(async () => {
  mock = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://mock');
    requests.push(url.pathname + url.search);
    if (url.pathname === '/fums') {
      fumsHits.push(url.searchParams.get('t') ?? '');
      res.end('ok');
      return;
    }
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers['api-key'] !== KEY) return json(401, { statusCode: 401, message: 'Unauthorized' });
    if (url.pathname === '/v1/bibles') return json(200, { data: [BIBLE] });
    if (url.pathname === `/v1/bibles/${BIBLE.id}`) return json(200, { data: { ...BIBLE, copyright: '<p>© Test Society</p>' } });
    if (url.pathname === `/v1/bibles/${BIBLE.id}/passages/JHN.3.16-JHN.3.17`) {
      assert.equal(url.searchParams.get('content-type'), 'json');
      return json(200, { data: { content: content([['JHN.3.16', '16', 'For God so loved '], ['JHN.3.17', '17', 'For God sent not his Son']]) }, meta: { fumsToken: 'fums-passage' } });
    }
    if (url.pathname === `/v1/bibles/${BIBLE.id}/chapters/PSA.117`) {
      return json(200, { data: { content: content([['PSA.117.1', '1', 'O praise the LORD, all ye nations:'], ['PSA.117.2', '2', 'For his merciful kindness is great.']]) }, meta: { fumsToken: 'fums-chapter' } });
    }
    if (url.pathname === `/v1/bibles/${BIBLE.id}/search`) {
      return json(200, { data: { verses: [{ id: 'PSA.117.2', text: 'For his merciful kindness is great.' }] }, meta: { fumsToken: 'fums-search' } });
    }
    json(404, { statusCode: 404, message: 'Not Found' });
  });
  await new Promise<void>((done) => mock.listen(0, '127.0.0.1', () => done()));
  const address = mock.address();
  mockBase = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  server = await startTestServer({ env: { API_BIBLE_URL: `${mockBase}/v1`, API_BIBLE_FUMS_URL: `${mockBase}/fums`, API_BIBLE_KEY: '' } });
  token = await server.login();
});

after(async () => {
  await server.stop();
  server.cleanup();
  mock.close();
});

describe('API.Bible', () => {
  it('needs a key, and refuses a key API.Bible rejects', async () => {
    assert.equal((await server.call('/api/bibles/apibible', { token })).body.configured, false);
    assert.equal((await server.call('/api/bibles/apibible/available', { token })).status, 400);
    const wrong = await server.call('/api/bibles/apibible', { method: 'PUT', token, body: { key: 'wrong' } });
    assert.equal(wrong.status, 400);
    assert.match(wrong.body.error, /did not accept/);
    const saved = await server.call('/api/bibles/apibible', { method: 'PUT', token, body: { key: KEY } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { configured: true, keyHint: '…1234' });
  });

  it('lists and adds a Bible as a translation', async () => {
    const available = await server.call('/api/bibles/apibible/available?language=eng', { token });
    assert.deepEqual(available.body.bibles.map((bible: { id: string }) => bible.id), [BIBLE.id]);
    const added = await server.call('/api/bibles/apibible/add', { method: 'POST', token, body: { bibleId: BIBLE.id } });
    assert.equal(added.status, 201);
    assert.equal(added.body.translation.provider, 'api.bible');
    assert.equal(added.body.translation.abbreviation, 'TSV');
    assert.equal(added.body.translation.copyright, '© Test Society');
    const again = await server.call('/api/bibles/apibible/add', { method: 'POST', token, body: { bibleId: BIBLE.id } });
    assert.equal(again.body.translation.id, added.body.translation.id, 'adding twice keeps one');
  });

  it('looks up passages, whole chapters and searches, reporting each view', async () => {
    const translation = (await server.call('/api/bibles', { token })).body.translations.find((entry: { provider: string }) => entry.provider === 'api.bible');
    const passage = await server.call(`/api/bibles/${translation.id}/passage?reference=${encodeURIComponent('John 3:16-17')}`, { token });
    assert.equal(passage.status, 200, JSON.stringify(passage.body));
    assert.deepEqual(passage.body.passage.verses.map((entry: { verse: number; text: string }) => [entry.verse, entry.text]), [
      [16, 'For God so loved'],
      [17, 'For God sent not his Son'],
    ]);
    assert.equal(passage.body.passage.verses[0].bookName, 'John');

    const chapter = await server.call(`/api/bibles/${translation.id}/passage?reference=${encodeURIComponent('Psalm 117')}`, { token });
    assert.equal(chapter.body.passage.verses.length, 2);

    const search = await server.call(`/api/bibles/${translation.id}/search?q=merciful`, { token });
    assert.equal(search.body.verses[0].chapter, 117);

    const missing = await server.call(`/api/bibles/${translation.id}/passage?reference=${encodeURIComponent('Jude 1:1')}`, { token });
    assert.equal(missing.status, 404);

    // FUMS reports are sent in the background.
    for (let tries = 0; tries < 40 && fumsHits.length < 3; tries += 1) await new Promise((done) => setTimeout(done, 50));
    assert.deepEqual(new Set(fumsHits), new Set(['fums-passage', 'fums-chapter', 'fums-search']));
  });

  it('never sends the key to the browser', async () => {
    const status = await server.call('/api/bibles/apibible', { token });
    assert.equal(JSON.stringify(status.body).includes(KEY), false);
  });
});
