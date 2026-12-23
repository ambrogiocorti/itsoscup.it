import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { pickDay, nextMatch, romeDay, isDesktopDevice, isPracticeMatch } from '../js/guida-logic.js';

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

test('guided procedure lives in the admin Dashboard, not in a separate page', () => {
  assert.equal(existsSync(new URL('../palestra.html', import.meta.url)), false);
  const html = read('admin/index.html');
  assert.match(html, /id="view-guida"/);
  assert.match(html, /data-view="guida"/);
  assert.match(html, /id="btn-open-guida"/);
  for (const id of ['guida-step-gym', 'guida-step-match', 'guida-gym-buttons', 'guida-next-match', 'guida-day-list']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(read('js/admin-guida.js'), /live\.html\?match=\$\{/);
  assert.match(read('js/main-admin.js'), /viewId === 'guida'\) await loadAdminGuida\(/);
  const live = read('js/main-live.js');
  assert.match(live, /guida'\) === '1'/);
  assert.match(live, /'admin\?view=guida'/);
});

test('captains confirm with a checkbox on a computer, sign on touch screens', () => {
  const fake = (fine, coarse, touchPoints) => ({ navigator: { maxTouchPoints: touchPoints }, matchMedia: (q) => ({ matches: q === '(pointer: fine)' ? fine : q === '(any-pointer: coarse)' ? coarse : false }) });
  assert.equal(isDesktopDevice(fake(true, false, 0)), true);
  assert.equal(isDesktopDevice(fake(false, true, 5)), false);
  assert.equal(isDesktopDevice(fake(true, false, 10)), false);
  assert.equal(isDesktopDevice({}), false);
  const html = read('live.html');
  assert.match(html, /data-confirm-signature="home"/);
  assert.match(html, /data-confirm-signature="away"/);
  assert.match(read('js/main-live.js'), /confirmationImage\(getCaptain\(side\)/);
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

test('practice matches are recognised and can be reset from the guided procedure', () => {
  assert.equal(isPracticeMatch({ sport: { name: 'Prova · Calcio M' } }), true);
  assert.equal(isPracticeMatch({ sport: { name: 'Calcio M', is_practice: false } }), false);
  assert.equal(isPracticeMatch({ sport: { name: 'x', is_practice: true } }), true);
  const sql = read('sql/082_partite_di_prova.sql');
  for (const needle of ['is_practice', 'itsos_queue_match_push', 'trigger_late_finish_autoshift', 'itsos_queue_match_reminders', 'itsos_practice_reset']) {
    assert.ok(sql.includes(needle), needle);
  }
  assert.match(read('admin/index.html'), /id="guida-practice-button"/);
  assert.match(read('js/admin-guida.js'), /itsos_practice_reset/);
  assert.match(read('live.html'), /id="live-practice-banner"/);
});
