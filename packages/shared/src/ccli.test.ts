import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCcliReport,
  ccliReportCsv,
  ccliReportDueDate,
  isPublicDomainSong,
  mergeCcliMeta,
  normalizeCcliNumber,
  parseCcliCopyright,
  sanitizeCcliConfig,
  sanitizeCcliEdits,
  sanitizeCcliMeta,
  shownSong,
  type CcliUsageEvent,
} from './ccli.js';
import { parseSongFile } from './songFiles.js';

const config = sanitizeCcliConfig({ licenseNumber: '1234567' });

function event(overrides: Partial<CcliUsageEvent>): CcliUsageEvent {
  return {
    serviceId: 's1',
    serviceDate: '2026-11-29',
    serviceTitle: 'Sunday',
    songId: 'a',
    title: 'Song A',
    author: 'Writer',
    ccli: '7065049',
    copyright: '© 2016 Publisher',
    publicDomain: false,
    shown: true,
    shownAt: '2026-11-29T15:00:00.000Z',
    ...overrides,
  };
}

describe('ccli config', () => {
  it('defaults to Digital, 7 days, manual reporting', () => {
    const value = sanitizeCcliConfig({});
    assert.deepEqual(value.copyTypes, ['digital']);
    assert.equal(value.delayDays, 7);
    assert.equal(value.adapter, 'manual');
    assert.equal(value.autoSubmit, false);
  });

  it('cleans license numbers, copy types and the delay', () => {
    const value = sanitizeCcliConfig({ licenseNumber: 'CCLI License # 11 22-33', copyTypes: ['print', 'bogus', 'digital', 'print'], delayDays: 99, adapter: 'other' });
    assert.equal(value.licenseNumber, '112233');
    assert.deepEqual(value.copyTypes, ['digital', 'print']);
    assert.equal(value.delayDays, 30);
    assert.equal(value.adapter, 'manual');
    assert.equal(normalizeCcliNumber(' 7065049 '), '7065049');
  });
});

describe('shown songs', () => {
  it('counts a song only when it is live and not black', () => {
    assert.deepEqual(shownSong({ serviceId: 's', songId: 'a', live: true, black: false }), { serviceId: 's', songId: 'a' });
    assert.equal(shownSong({ serviceId: 's', songId: 'a', live: false, black: false }), null);
    assert.equal(shownSong({ serviceId: 's', songId: 'a', live: true, black: true }), null);
    assert.equal(shownSong({ serviceId: 's', songId: '', live: true, black: false }), null);
  });
});

describe('buildCcliReport', () => {
  it('counts each shown song once per service and explains what it leaves out', () => {
    const report = buildCcliReport(
      [
        event({}),
        event({ songId: 'a' }),
        event({ songId: 'b', title: 'No number', ccli: '' }),
        event({ songId: 'c', title: 'Amazing Grace', ccli: '22025', publicDomain: true }),
        event({ songId: 'd', title: 'Planned only', ccli: '555', shown: false }),
      ],
      config,
    );
    assert.equal(report.licenseNumber, '1234567');
    assert.deepEqual(report.lines.map((line) => [line.ccli, line.counts.digital, line.counts.print]), [['7065049', 1, 0]]);
    assert.deepEqual(
      report.excluded.map((entry) => [entry.title, entry.reason]),
      [['Amazing Grace', 'public-domain'], ['No number', 'no-ccli-number'], ['Planned only', 'not-shown']],
    );
  });

  it('counts planned songs only when nothing was shown and the church asks for it', () => {
    const planned = [event({ shown: false }), event({ songId: 'b', ccli: '42', shown: false })];
    assert.equal(buildCcliReport(planned, config).lines.length, 0);
    const counted = buildCcliReport(planned, sanitizeCcliConfig({ ...config, countPlannedWhenNotShown: true }));
    assert.deepEqual(counted.lines.map((line) => line.ccli).sort(), ['42', '7065049']);
    assert.equal(counted.lines[0]!.shown, false);
  });

  it('only counts Stream with a streaming license, and applies admin edits', () => {
    const withTypes = sanitizeCcliConfig({ ...config, copyTypes: ['digital', 'stream', 'record'] });
    assert.equal(buildCcliReport([event({})], withTypes).lines[0]!.counts.stream, 0);
    const streaming = sanitizeCcliConfig({ ...withTypes, streamingLicenseNumber: '999' });
    const edits = sanitizeCcliEdits({ excludedSongIds: ['b'], counts: { a: { print: 120, digital: 0 } } });
    const report = buildCcliReport([event({}), event({ songId: 'b', ccli: '42' })], streaming, edits);
    assert.deepEqual(report.lines[0]!.counts, { print: 120, digital: 0, record: 1, translate: 0, stream: 1 });
    assert.deepEqual(report.excluded, [{ songId: 'b', ccli: '42', title: 'Song A', reason: 'excluded' }]);
  });

  it('merges two library songs with the same CCLI number', () => {
    const report = buildCcliReport([event({}), event({ songId: 'copy', title: 'Song A (acoustic)' })], config);
    assert.equal(report.lines.length, 1);
    assert.equal(report.lines[0]!.counts.digital, 1);
  });

  it('builds a CSV with one row per song, totalled across services', () => {
    const one = buildCcliReport([event({})], config);
    const two = buildCcliReport([event({ serviceId: 's2' })], config);
    const csv = ccliReportCsv([
      { serviceDate: '2026-11-29', serviceTitle: 'Sunday', content: one },
      { serviceDate: '2026-12-06', serviceTitle: 'Sunday', content: two },
    ]);
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    assert.equal(lines[0], '"CCLI Song #","Title","Authors","Print","Digital","Record","Translate","Stream","Services"');
    assert.equal(lines[1], '"7065049","Song A","Writer","0","2","0","0","0","2026-11-29 Sunday; 2026-12-06 Sunday"');
  });

  it('dates a report after the delay', () => {
    assert.equal(ccliReportDueDate('2026-11-29', 7), '2026-12-06');
    assert.equal(ccliReportDueDate('2026-12-28', 7), '2027-01-04');
  });
});

describe('CCLI song metadata', () => {
  it('splits a SongSelect copyright into holders, administrators and year', () => {
    const parsed = parseCcliCopyright('© 2016 Bethel Music Publishing | Capitol CMG Paragon (Admin. by Capitol CMG Publishing)');
    assert.deepEqual(parsed.copyrights, ['Bethel Music Publishing', 'Capitol CMG Paragon']);
    assert.deepEqual(parsed.administrators, ['Capitol CMG Publishing']);
    assert.equal(parsed.copyrightYear, '2016');
    assert.equal(parsed.publicDomain, false);
    assert.equal(parseCcliCopyright('Public Domain').publicDomain, true);
    assert.equal(isPublicDomainSong({ copyright: 'Words: Public Domain' }), true);
  });

  it('fills missing metadata without overwriting', () => {
    const existing = sanitizeCcliMeta({ songNumber: '1', title: 'Mine', writers: [] });
    const merged = mergeCcliMeta(existing, sanitizeCcliMeta({ songNumber: '1', title: 'Theirs', writers: ['A', 'B'], administrators: 'X | Y' }));
    assert.equal(merged!.title, 'Mine');
    assert.deepEqual(merged!.writers, ['A', 'B']);
    assert.deepEqual(merged!.administrators, ['X', 'Y']);
    assert.equal(sanitizeCcliMeta({}), null);
  });

  it('imports CCLI details from a SongSelect .usr file', () => {
    const song = parseSongFile(
      'song.usr',
      [
        '[File]',
        'Type=SongSelect Import File',
        '[S A7065049]',
        'Title=Goodness Of God',
        'Author=Ben Fielding | Ed Cash | Jason Ingram',
        'Copyright=2018 Fellow Ships Music | SHOUT! Music Publishing Australia',
        'Admin=Capitol CMG Publishing | Essential Music Publishing',
        'Themes=Faithfulness/tGoodness',
        'Keys=A',
        'Fields=Verse 1/tChorus',
        'Words=I love You Lord/nFor Your mercy never fails me/tAll my life You have been faithful',
      ].join('\n'),
    );
    const meta = song.ccliMeta!;
    assert.equal(meta.songNumber, '7065049');
    assert.equal(meta.title, 'Goodness Of God');
    assert.deepEqual(meta.writers, ['Ben Fielding', 'Ed Cash', 'Jason Ingram']);
    assert.deepEqual(meta.copyrights, ['Fellow Ships Music', 'SHOUT! Music Publishing Australia']);
    assert.deepEqual(meta.administrators, ['Capitol CMG Publishing', 'Essential Music Publishing']);
    assert.equal(meta.copyrightYear, '2018');
    assert.deepEqual(meta.themes, ['Faithfulness', 'Goodness']);
    assert.equal(meta.importedFrom, 'usr');
  });

  it('reads the church license number from a SongSelect lyrics footer', () => {
    const song = parseSongFile(
      'song.txt',
      ['Way Maker', '', 'Verse 1', 'You are here moving in our midst', '', 'CCLI Song # 7115744', 'Osinachi Kalu Okoro Egbu', '© 2016 Integrity Music Europe', 'For use solely with the SongSelect® Terms of Use. All rights reserved. www.ccli.com', 'CCLI License # 1234567'].join('\n'),
    );
    assert.equal(song.licenseNumber, '1234567');
    assert.equal(song.ccliMeta!.songNumber, '7115744');
    assert.deepEqual(song.ccliMeta!.copyrights, ['Integrity Music Europe']);
    assert.deepEqual(song.ccliMeta!.writers, ['Osinachi Kalu Okoro Egbu']);
  });
});
