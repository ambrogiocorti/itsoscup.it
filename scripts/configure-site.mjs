#!/usr/bin/env node
// Prepara il sito per un cliente: nome, logo, dominio, contatti (info e privacy), Telegram, Supabase
// e pagine legali (privacy.html, termini.html).
//
// Uso:
//   node scripts/configure-site.mjs clienti/scuola-rossi.json   applica una nuova configurazione
//   node scripts/configure-site.mjs                             rigenera solo le pagine legali
//   node scripts/configure-site.mjs --check                     controlla che tutto sia allineato (usato dai test)
//
// La configurazione attuale è in site.config.json. Lo script sostituisce i valori attuali
// con quelli nuovi in tutte le pagine, gli script e le funzioni server, poi salva la nuova
// configurazione in site.config.json. Le classi CSS e le chiavi interne (itsos-*, itsoscup_*)
// non vengono toccate: non si vedono e non serve cambiarle.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, relative, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_FILE = join(root, 'site.config.json');
const TEMPLATES = join(root, 'scripts', 'templates');
const LEGAL_PAGES = [
  { file: 'privacy.html', template: 'privacy.html', title: 'Informativa privacy' },
  { file: 'termini.html', template: 'termini.html', title: "Termini d'uso" },
];

// Cartelle e file in cui il nome e i contatti compaiono come testo visibile o configurazione.
const SCAN_DIRS = ['', 'admin', 'js', 'tests', 'tests/e2e', 'supabase/functions'];
const SCAN_EXT = new Set(['.html', '.js', '.mjs', '.ts', '.webmanifest']);
const SKIP_FILES = new Set(['scripts/configure-site.mjs']);
const REQUIRED = ['name', 'nameStart', 'nameEnd', 'siteLabel', 'nameSpaced', 'domain', 'contactEmail', 'supabaseUrl', 'supabaseAnonKey'];

const LABELS = {
  'organizer.name': "nome dell'organizzatore (es. la scuola)",
  'organizer.address': 'indirizzo',
  'organizer.taxCode': 'codice fiscale',
  'organizer.email': 'email',
  'organizer.pec': 'PEC',
  'organizer.dpoContact': 'contatto del DPO della scuola',
  'organizer.referent': 'nome della docente referente dei tornei',
  'provider.name': 'nome del fornitore',
  privacyEmail: 'email per le richieste privacy',
  'hosting.databaseRegion': 'regione del database Supabase (deve essere UE)',
};

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lookup(config, key) {
  return key.split('.').reduce((obj, part) => (obj == null ? undefined : obj[part]), config);
}

function validate(config) {
  const missing = REQUIRED.filter((key) => !String(config[key] ?? '').trim());
  if (missing.length) throw new Error(`Configurazione incompleta, mancano: ${missing.join(', ')}`);
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.supabaseUrl)) throw new Error('supabaseUrl non valido');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(config.domain)) throw new Error('domain non valido (solo il dominio, es. torneo.scuola.it)');
}

export function renderLegalPage(config, page) {
  const layout = readFileSync(join(TEMPLATES, '_layout.html'), 'utf8');
  const body = readFileSync(join(TEMPLATES, page.template), 'utf8');
  // Parti facoltative: <!--if:chiave-->...<!--endif--> compare solo se la chiave è compilata.
  const optional = (text) =>
    text.replace(/<!--if:([a-zA-Z.]+)-->([\s\S]*?)<!--endif-->/g, (_m, key, inner) =>
      String(lookup(config, key) ?? '').trim() ? inner : ''
    );
  const fill = (text) =>
    optional(text).replace(/\{\{([a-zA-Z.]+)\}\}/g, (_m, key) => {
      if (key === 'content') return _m;
      if (key === 'pageTitle') return escapeHtml(page.title);
      const value = String(lookup(config, key) ?? '').trim();
      if (value) return escapeHtml(value);
      return `<mark>[da compilare: ${escapeHtml(LABELS[key] ?? key)}]</mark>`;
    });
  return fill(layout).replace('{{content}}', fill(body).replace(/\n$/, ''));
}

const OPTIONAL_LEGAL_FIELDS = new Set(['organizer.taxCode', 'organizer.dpoContact', 'organizer.referent']);

export function missingLegalFields(config) {
  return Object.keys(LABELS).filter((key) => !OPTIONAL_LEGAL_FIELDS.has(key) && !String(lookup(config, key) ?? '').trim());
}

function listFiles() {
  const files = [];
  for (const dir of SCAN_DIRS) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    const walk = (folder, deep) => {
      for (const entry of readdirSync(folder)) {
        const path = join(folder, entry);
        const rel = relative(root, path);
        const stat = statSync(path);
        if (stat.isDirectory()) {
          if (deep) walk(path, deep);
          continue;
        }
        if (SKIP_FILES.has(rel)) continue;
        if (SCAN_EXT.has(extname(entry))) files.push(path);
      }
    };
    walk(abs, dir === 'supabase/functions');
  }
  return files;
}

function buildReplacer(current, next) {
  const pairs = [
    [current.supabaseAnonKey, next.supabaseAnonKey],
    [current.supabaseUrl, next.supabaseUrl],
    [current.telegramUrl, next.telegramUrl],
    [current.privacyEmail, next.privacyEmail],
    [current.contactEmail, next.contactEmail],
    [`${current.nameStart}<span>${current.nameEnd}</span>`, `${next.nameStart}<span>${next.nameEnd}</span>`],
    [`${current.nameStart}<b>${current.nameEnd}</b>`, `${next.nameStart}<b>${next.nameEnd}</b>`],
    [current.siteLabel, next.siteLabel],
    [current.nameSpaced, next.nameSpaced],
    [current.name, next.name, true],
    [current.domain, next.domain, true],
  ].filter(([from, to]) => from && to !== undefined && from !== to);
  if (!pairs.length) return null;
  const map = new Map();
  const parts = pairs
    .sort((a, b) => b[0].length - a[0].length)
    .map(([from, to, word]) => {
      map.set(from, to ?? '');
      const body = escapeRegex(from);
      // Nome e dominio solo come parola intera: non tocca chiavi interne come itsoscup_push o ITSOSCUP_DESKTOP.
      return word ? `(?<![A-Za-z0-9_@.-])${body}(?![A-Za-z0-9_-])` : body;
    });
  const regex = new RegExp(parts.join('|'), 'g');
  return (text) => text.replace(regex, (match) => map.get(match) ?? match);
}

function copyAssets(config) {
  if (!config.assetsDir) return [];
  const dir = join(root, config.assetsDir);
  if (!existsSync(dir)) throw new Error(`Cartella assetsDir non trovata: ${config.assetsDir}`);
  const copied = [];
  const names = ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png'];
  for (const name of names) {
    if (existsSync(join(dir, name))) {
      copyFileSync(join(dir, name), join(root, name));
      copied.push(name);
    }
  }
  if (existsSync(join(dir, 'icons'))) {
    mkdirSync(join(root, 'icons'), { recursive: true });
    for (const name of readdirSync(join(dir, 'icons'))) {
      copyFileSync(join(dir, 'icons', name), join(root, 'icons', name));
      copied.push(`icons/${name}`);
    }
  }
  return copied;
}

function writeLegalPages(config) {
  for (const page of LEGAL_PAGES) writeFileSync(join(root, page.file), renderLegalPage(config, page));
}

function check() {
  const config = readJson(CONFIG_FILE);
  validate(config);
  const problems = [];
  for (const page of LEGAL_PAGES) {
    const path = join(root, page.file);
    if (!existsSync(path) || readFileSync(path, 'utf8') !== renderLegalPage(config, page)) {
      problems.push(`${page.file} non è aggiornato: lancia node scripts/configure-site.mjs`);
    }
  }
  const appConfig = readFileSync(join(root, 'js', 'app-config.js'), 'utf8');
  if (!appConfig.includes(config.supabaseUrl)) problems.push('js/app-config.js non usa il supabaseUrl di site.config.json');
  if (!appConfig.includes(config.supabaseAnonKey)) problems.push('js/app-config.js non usa la supabaseAnonKey di site.config.json');
  const cname = readFileSync(join(root, 'CNAME'), 'utf8').trim();
  if (cname !== config.domain) problems.push('CNAME diverso dal dominio di site.config.json');
  const manifest = readJson(join(root, 'manifest.webmanifest'));
  if (manifest.short_name !== config.name) problems.push('manifest.webmanifest: short_name diverso dal nome di site.config.json');
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const problems = check();
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
    console.log('Configurazione del sito allineata.');
    return;
  }

  const current = readJson(CONFIG_FILE);
  const next = args[0] ? { ...current, ...readJson(resolve(args[0])) } : current;
  validate(next);

  const replace = buildReplacer(current, next);
  let changed = 0;
  if (replace) {
    for (const file of listFiles()) {
      const before = readFileSync(file, 'utf8');
      const after = replace(before);
      if (after !== before) {
        writeFileSync(file, after);
        changed += 1;
      }
    }
  }
  writeFileSync(join(root, 'CNAME'), `${next.domain}\n`);
  const copied = copyAssets(next);
  writeLegalPages(next);
  if (args[0]) writeFileSync(CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`);

  console.log(`File aggiornati: ${changed}. Immagini copiate: ${copied.length}. Pagine legali rigenerate.`);
  const missing = missingLegalFields(next);
  if (missing.length) {
    console.log('\nDa compilare prima di andare online (pagine privacy e termini):');
    missing.forEach((key) => console.log(`  - ${key}: ${LABELS[key]}`));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
