import { runRpc } from './db.js';
import { CLASS_REGISTRATIONS_OPEN, CLASS_REGISTRATIONS_CLOSED_MESSAGE } from './class-portal-switch.js?v=2';

const STORE = 'itsos-class-link-requests';
const $ = (id) => document.getElementById(id);
let classes = [];
let timer = null;

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  return node;
};
const option = (label, value = label) => { const o = el('option', label); o.value = value; return o; };
const status = (msg, bad = false) => { $('status').textContent = msg; $('status').style.color = bad ? '#b91c1c' : ''; };
const tokens = () => { try { return JSON.parse(localStorage.getItem(STORE) || '[]').filter((t) => /^[0-9a-f]{48}$/.test(t)); } catch { return []; } };
const saveTokens = (list) => localStorage.setItem(STORE, JSON.stringify([...new Set(list)].slice(-6)));

// "5A INF" -> { year: '5', section: 'A', track: 'INF' }
export function splitClassKey(key) {
  const m = /^([1-5])([A-Z]) ([A-Z]{2,5})$/.exec(String(key || ''));
  return m ? { year: m[1], section: m[2], track: m[3], key } : null;
}

function fill(select, values, placeholder) {
  select.replaceChildren(option(placeholder, ''), ...values.map((v) => option(v)));
  select.disabled = !values.length;
}
const uniq = (list) => [...new Set(list)].sort((a, b) => a.localeCompare(b, 'it'));
function refreshSections() {
  const y = $('year').value;
  fill($('section'), y ? uniq(classes.filter((c) => c.year === y).map((c) => c.section)) : [], '— Sezione —');
  refreshTracks();
}
function refreshTracks() {
  const y = $('year').value, s = $('section').value;
  fill($('track'), y && s ? uniq(classes.filter((c) => c.year === y && c.section === s).map((c) => c.track)) : [], '— Indirizzo —');
}

function linkFor(code, classKey) {
  const url = new URL('class.html', document.baseURI);
  url.searchParams.set('code', code);
  if (classKey) url.searchParams.set('classe', classKey);
  return url.href;
}

async function renderRequests() {
  const list = tokens();
  $('requests-card').hidden = !list.length;
  const box = $('requests');
  if (!list.length) { box.replaceChildren(); return; }
  const items = await Promise.all(list.map((t) => runRpc('class_link_status', { p_token: t }, 'Stato richiesta').then((d) => ({ t, d })).catch(() => null)));
  const valid = items.filter(Boolean);
  saveTokens(valid.map((x) => x.t));
  box.replaceChildren(...valid.reverse().map(({ d }) => {
    const card = el('article', undefined, 'class-portal-notice');
    const label = { pending: 'In attesa di approvazione', approved: 'Approvata', rejected: 'Rifiutata' }[d.status] || d.status;
    card.append(el('h3', 'Classe ' + d.class_key + ' · ' + label), el('small', d.requester_name + ' · ' + new Date(d.created_at).toLocaleString('it-IT')));
    if (d.status === 'pending') card.append(el('p', 'Lascia aperta questa pagina o tornaci più tardi: il link comparirà qui.'));
    if (d.status === 'rejected') card.append(el('p', 'La richiesta non è stata approvata. Se sei il rappresentante, parla con il docente di scienze motorie.'));
    for (const l of d.links || []) {
      const row = el('p');
      const a = el('a', 'Apri la rosa di ' + l.team + ' (' + l.sport + ')', 'btn btn-primary');
      a.href = linkFor(l.code, d.class_key);
      row.append(a);
      card.append(row);
    }
    if (d.status === 'approved') card.append(el('p', 'Il link è riservato alla tua squadra: non pubblicarlo su gruppi o social.', 'itsos-flow-muted'));
    return card;
  }));
  clearTimeout(timer);
  if (valid.some(({ d }) => d.status === 'pending')) timer = setTimeout(() => void renderRequests(), 20000);
}

async function init() {
  try {
    classes = (await runRpc('class_link_options', {}, 'Classi')).map(splitClassKey).filter(Boolean);
  } catch (e) { status(e.message, true); }
  fill($('year'), uniq(classes.map((c) => c.year)), '— Anno —');
  fill($('section'), [], '— Sezione —');
  fill($('track'), [], '— Indirizzo —');
  if (!classes.length) status('Al momento non ci sono classi iscritte ai tornei.', true);
  $('year').addEventListener('change', refreshSections);
  $('section').addEventListener('change', refreshTracks);
  $('request-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('year').value + $('section').value + ' ' + $('track').value;
    if (!splitClassKey(key)) return status('Scegli anno, sezione e indirizzo.', true);
    const button = $('send');
    button.disabled = true;
    try {
      const token = await runRpc('request_class_link', { p_class_key: key, p_name: $('requester').value }, 'Invio richiesta');
      saveTokens([...tokens(), token]);
      status('Ecco i link della tua classe qui sotto.');
      await renderRequests();
    } catch (error) { status(error.message, true); }
    finally { button.disabled = false; }
  });
  await renderRequests();
}

function showClosed() {
  $('request-form').hidden = true;
  $('requests-card').hidden = true;
  $('request-note').hidden = true;
  $('request-intro').hidden = true;
  const box = $('closed-notice');
  box.textContent = CLASS_REGISTRATIONS_CLOSED_MESSAGE;
  box.hidden = false;
}

if (typeof document !== 'undefined' && document.getElementById('request-form')) {
  if (CLASS_REGISTRATIONS_OPEN) void init(); else showClosed();
}
