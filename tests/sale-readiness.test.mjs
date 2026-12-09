import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('public pages read student names from the public view, never from the players table', () => {
  for (const file of ['js/main-index.js', 'js/public-team.js', 'js/events.js']) {
    const js = read(file);
    assert.doesNotMatch(js, /from\('players'\)\s*\.select|from\('players'\)\.select/, file + ' must read names via playersReadTable()');
    assert.doesNotMatch(js, /:players\(/, file + ' must not embed the players table directly');
  }
  const db = read('js/db.js');
  assert.match(db, /let playerReadSource = 'public_players'/, 'public view must be the default');
  assert.match(read('js/auth.js'), /usePrivatePlayerNames\(\);\s*return \{ user, admin, allowed: true/, 'full names only after admin check');
});

test('migration 065 closes anonymous access to full names', () => {
  const sql = read('sql/065_public_player_names.sql');
  assert.match(sql, /revoke select on public\.players from anon/);
  assert.match(sql, /create view public\.public_players/);
  assert.match(sql, /grant select on public\.public_players to anon, authenticated/);
  assert.match(sql, /as restrictive/);
});

test('manage-admin-user is in the repository and only serves super admins', () => {
  const fn = read('supabase/functions/manage-admin-user/index.ts');
  assert.match(fn, /ruolo !== 'super_admin'/);
  for (const action of ["'list'", "'save'", "'delete'"]) assert.ok(fn.includes(action), action);
  assert.doesNotMatch(read('js/app-config.js'), /SERVICE_ROLE/);
});

test('site configuration, legal pages and links are aligned', () => {
  execFileSync(process.execPath, [new URL('../scripts/configure-site.mjs', import.meta.url).pathname, '--check']);
  assert.match(read('index.html'), /href="privacy\.html"/);
  assert.match(read('index.html'), /href="termini\.html"/);
  assert.match(read('team.html'), /href="privacy\.html"/);
  assert.match(read('class.html'), /href="privacy\.html"/);
  assert.match(read('termini.html'), /href="\/privacy\.html"/);
});
