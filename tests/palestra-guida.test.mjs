import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickDay, nextMatch, romeDay } from '../js/palestra-logic.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const m = (id, start, extra = {}) => ({ id, scheduled_start: start, is_finished: false, status: 'scheduled', ...extra });

test('romeDay uses the Rome calendar day', () => {
  assert.equal(romeDay('2027-01-13T23:30:00Z'), '2027-01-14');
});

test('pickDay shows today, else the next day with matches, else the last one', () => {
  const all = [m(3, '2027-01-15T08:00:00Z'), m(1, '2027-01-14T08:50:00Z'), m(2, '2027-01-14T07:50:00Z')];
  const today = pickDay(all, '2027-01-14');
  assert.equal(today.isToday, true);
  assert.deepEqual(today.matches.map((x) => x.id), [2, 1]);
  assert.equal(pickDay(all, '2026-12-17').day, '2027-01-14');
  assert.equal(pickDay(all, '2027-02-01').day, '2027-01-15');
  assert.equal(pickDay([], '2027-01-14').day, '');
});

test('nextMatch prefers a live match, then the first unfinished one', () => {
  const list = [m(1, 'a', { is_finished: true }), m(2, 'b'), m(3, 'c', { status: 'live' })];
  assert.equal(nextMatch(list).id, 3);
  assert.equal(nextMatch(list.slice(0, 2)).id, 2);
  assert.equal(nextMatch([m(1, 'a', { is_finished: true })]), null);
});

test('guided page and live banner are wired', () => {
  const html = read('palestra.html');
  for (const id of ['step-login', 'step-gym', 'step-match', 'gym-buttons', 'next-match', 'day-list']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(read('js/palestra-guida.js'), /live\.html\?match=\$\{/);
  const live = read('js/main-live.js');
  assert.match(live, /guida'\) === '1'/);
  assert.match(live, /'palestra\.html'/);
  assert.match(read('admin/index.html'), /href="\/palestra\.html"/);
});

test('referee, scorekeeper and supervisor fields are gone', () => {
  assert.doesNotMatch(read('live.html'), /signature-staff-section|Docente supervisore|Segnapunti/);
  const admin = read('admin/index.html');
  assert.doesNotMatch(admin, /modal-assign-match-staff/);
  for (const f of ['js/main-live.js', 'js/main-admin.js', 'js/match-report.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /saveMatchStaff|loadMatchStaff|openAssignmentDialog/, f);
  }
});
