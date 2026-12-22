import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitClassKey } from '../js/class-link-request.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('class keys split into year, section and track', () => {
  assert.deepEqual(splitClassKey('5A INF'), { year: '5', section: 'A', track: 'INF', key: '5A INF' });
  assert.equal(splitClassKey('5A'), null);
  assert.equal(splitClassKey("5A INF'; drop"), null);
});

test('the public form asks for class and name and never ships codes', () => {
  const html = read('richiesta-link.html');
  for (const id of ['year', 'section', 'track', 'requester', 'request-form']) assert.match(html, new RegExp(`id="${id}"`));
  const js = read('js/class-link-request.js');
  assert.doesNotMatch(js, /from\('class_invites'\)/);
  assert.match(js, /class_link_status/);
});

test('links are revealed only after approval and admin RPCs stay private', () => {
  const sql = read('sql/066_class_link_requests.sql');
  assert.match(sql, /if v_req\.status='approved' then/);
  assert.match(sql, /grant execute on function public\.decide_class_link_request\(bigint,boolean\) to authenticated;/);
  assert.doesNotMatch(sql, /decide_class_link_request\(bigint,boolean\) to anon/);
  assert.match(sql, /revoke all on function public\.decide_class_link_request\(bigint,boolean\) from public, anon;/);
  assert.match(sql, /token text not null unique default encode\(extensions\.gen_random_bytes\(24\),'hex'\)/);
});

test('admin can review representative requests', () => {
  assert.match(read('admin/index.html'), /id="class-link-request-list"/);
  assert.match(read('js/admin-integrated-workflows.js'), /decideClassLinkRequest/);
});

test('links are shown right away and a missing deadline keeps registrations open', () => {
  assert.match(read('sql/066_class_link_requests.sql'), /values \(v_key,v_name,'approved',now\(\)\)/);
  const html = read('class.html');
  assert.match(html, /const closed=!CLASS_REGISTRATIONS_OPEN\|\|\(hasDeadline&&Date\.now\(\)>=d\.getTime\(\)\);/);
  assert.doesNotMatch(html, /const closed=!closing/);
});

test('every class of a mixed team sends its own roster and approvals add up', () => {
  const sql = read('sql/074_rose_squadre_miste.sql');
  assert.match(sql, /unique index if not exists class_registrations_invite_class_idx\s+on public\.class_registrations\(invite_id, class_key\)/);
  assert.match(sql, /Squadra mista: scegli la tua classe/);
  assert.match(sql, /elsif v_row\.class_key='' and exists/);
  assert.match(sql, /on conflict\(invite_id,class_key\) do update/);
  const html = read('class.html');
  assert.match(html, /id="class-key"/);
  assert.match(html, /p_class_key:classKey\|\|null/);
  assert.match(read('js/class-link-request.js'), /searchParams\.set\('classe', classKey\)/);
});

test('mixed teams pick the captain on match day, not from the link', () => {
  const sql = read('sql/074_rose_squadre_miste.sql');
  assert.match(sql, /if v_key <> '' then v_captain := '';/);
  assert.match(sql, /grant execute on function public\.set_match_captain\(bigint,bigint,bigint\) to authenticated;/);
  assert.match(sql, /private\.itsos_can_operate_match\(p_match_id\)/);
  assert.match(read('class.html'), /\$\('captain-field'\)\.hidden=mixed/);
  assert.match(read('js/admin-guida.js'), /runRpc\('set_match_captain'/);
});

test('one switch turns off both the link request page and roster submission', () => {
  const sw = read('js/class-portal-switch.js');
  assert.match(sw, /export const CLASS_REGISTRATIONS_OPEN = (true|false);/);
  assert.match(read('js/class-link-request.js'), /if \(CLASS_REGISTRATIONS_OPEN\) void init\(\); else showClosed\(\);/);
  assert.match(read('richiesta-link.html'), /id="closed-notice"/);
  const html = read('class.html');
  assert.match(html, /from '\.\/js\/class-portal-switch\.js/);
  assert.match(html, /\$\('registration'\)\.hidden=reg\?\.status==='approved'\|\|closed/);
});
