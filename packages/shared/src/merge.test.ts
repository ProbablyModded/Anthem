import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeList, mergeServiceItem } from './merge.js';

const el = (id: string, text: string, extra: Record<string, unknown> = {}) => ({ id, type: 'text', text, x: 0, y: 0, color: '#fff', ...extra });
const slide = (id: string, elements: ReturnType<typeof el>[], extra: Record<string, unknown> = {}) => ({ id, label: id, notes: '', elements, ...extra });
const item = (slides: ReturnType<typeof slide>[], extra: Record<string, unknown> = {}) => ({ title: 'Welcome', notes: '', meta: {}, slides, ...extra }) as any;

describe('three-way merge of service items', () => {
  const base = item([slide('s1', [el('a', 'Hello'), el('b', 'World')]), slide('s2', [el('c', 'Second')])]);

  it('keeps both people’s edits to different text boxes on the same slide', () => {
    const mine = item([slide('s1', [el('a', 'Hello there'), el('b', 'World')]), slide('s2', [el('c', 'Second')])]);
    const theirs = item([slide('s1', [el('a', 'Hello'), el('b', 'Everyone')]), slide('s2', [el('c', 'Second')])]);
    const { value, conflicts } = mergeServiceItem(base, mine, theirs);
    assert.deepEqual(value.slides[0].elements.map((e: any) => e.text), ['Hello there', 'Everyone']);
    assert.deepEqual(conflicts, []);
  });

  it('keeps different properties of the same text box', () => {
    const mine = item([slide('s1', [el('a', 'Hello', { x: 100 }), el('b', 'World')]), slide('s2', [el('c', 'Second')])]);
    const theirs = item([slide('s1', [el('a', 'Hello', { color: '#f00' }), el('b', 'World')]), slide('s2', [el('c', 'Second')])]);
    const merged = mergeServiceItem(base, mine, theirs).value.slides[0].elements[0];
    assert.equal(merged.x, 100);
    assert.equal(merged.color, '#f00');
  });

  it('reports (and keeps this editor’s) change when both changed the same property', () => {
    const mine = item([slide('s1', [el('a', 'Mine'), el('b', 'World')]), slide('s2', [el('c', 'Second')])]);
    const theirs = item([slide('s1', [el('a', 'Theirs'), el('b', 'World')]), slide('s2', [el('c', 'Second')])]);
    const { value, conflicts } = mergeServiceItem(base, mine, theirs);
    assert.equal(value.slides[0].elements[0].text, 'Mine');
    assert.equal(conflicts.length, 1);
  });

  it('keeps slides added on both sides, each where it was added', () => {
    const mine = item([slide('s1', [el('a', 'Hello'), el('b', 'World')]), slide('mineNew', []), slide('s2', [el('c', 'Second')])]);
    const theirs = item([slide('s1', [el('a', 'Hello'), el('b', 'World')]), slide('s2', [el('c', 'Second')]), slide('theirNew', [])]);
    assert.deepEqual(mergeServiceItem(base, mine, theirs).value.slides.map((s: any) => s.id), ['s1', 'mineNew', 's2', 'theirNew']);
  });

  it('honors deletions unless the other side changed the deleted thing', () => {
    // They deleted s2; I didn't touch it → gone.
    const mine1 = item([slide('s1', [el('a', 'Hello!'), el('b', 'World')]), slide('s2', [el('c', 'Second')])]);
    const theirs1 = item([slide('s1', [el('a', 'Hello'), el('b', 'World')])]);
    assert.deepEqual(mergeServiceItem(base, mine1, theirs1).value.slides.map((s: any) => s.id), ['s1']);
    // They deleted s2, but I edited it → it stays.
    const mine2 = item([slide('s1', [el('a', 'Hello'), el('b', 'World')]), slide('s2', [el('c', 'Edited')])]);
    assert.deepEqual(mergeServiceItem(base, mine2, theirs1).value.slides.map((s: any) => s.id), ['s1', 's2']);
    // I deleted text box b; they didn't touch it → gone. They added d → kept.
    const mine3 = item([slide('s1', [el('a', 'Hello')]), slide('s2', [el('c', 'Second')])]);
    const theirs3 = item([slide('s1', [el('a', 'Hello'), el('b', 'World'), el('d', 'New')]), slide('s2', [el('c', 'Second')])]);
    assert.deepEqual(mergeServiceItem(base, mine3, theirs3).value.slides[0].elements.map((e: any) => e.id), ['a', 'd']);
  });

  it('merges the title, notes and item settings key by key', () => {
    const b = item([], { title: 'A', notes: 'n', meta: { bandKey: 'G', background: null } });
    const m = item([], { title: 'B', notes: 'n', meta: { bandKey: 'G', background: { type: 'media', mediaId: 'x' } } });
    const t = item([], { title: 'A', notes: 'changed', meta: { bandKey: 'A', background: null } });
    const { value, conflicts } = mergeServiceItem(b, m, t);
    assert.equal(value.title, 'B');
    assert.equal(value.notes, 'changed');
    assert.deepEqual(value.meta, { bandKey: 'A', background: { type: 'media', mediaId: 'x' } });
    assert.deepEqual(conflicts, []);
  });

  it('follows their order of shared entries', () => {
    const order = mergeList(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [{ id: 'c' }, { id: 'a' }, { id: 'b' }],
      (_b, m) => m,
    );
    assert.deepEqual(order.map((e) => e.id), ['c', 'a', 'b']);
  });
});

describe('people', () => {
  it('uses first and last initials and a steady color', async () => {
    const { personInitials, personColor, PERSON_COLORS } = await import('./people.js');
    assert.equal(personInitials('Nick Highland'), 'NH');
    assert.equal(personInitials('mary ann smith'), 'MS');
    assert.equal(personInitials('Cher'), 'C');
    assert.equal(personInitials('admin@anthem.local'), 'A');
    assert.equal(personInitials('jane.doe@church.org'), 'JD');
    assert.equal(personInitials('  '), '?');
    assert.equal(personColor('user-1'), personColor('user-1'));
    assert.ok(PERSON_COLORS.includes(personColor('anyone')));
  });
});
