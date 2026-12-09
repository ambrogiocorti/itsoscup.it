#!/usr/bin/env node
// Genera css/tabellone-auto.css: per ogni regola dei fogli esistenti che imposta un colore
// (sfondo, testo, bordo) scrive la stessa regola con il colore tradotto nel tema Tabellone.
// Stessi selettori, quindi stessa specificità: il file caricato dopo vince. Tutto è dentro
// @media screen, così stampe e PDF restano chiari.
// Uso: node scripts/build-tabellone-theme.mjs   (rilanciare dopo ogni modifica ai CSS)
import { readFileSync, writeFileSync } from 'node:fs';

// Ordine di caricamento più comune nelle pagine
const FILES = [
  'style.css', 'team-follow.css', 'admin-modules.css', 'pwa.css', 'integrated-workflows.css',
  'key-control.css', 'offline-workspace.css', 'push-experience.css', 'redesign.css',
  'admin-calendar-quality.css', 'operational-pages.css', 'athlete-profiles.css', 'coordinator-guide.css',
  'setup-wizard.css', 'tournament-closeout.css', 'tournament-demo.css', 'tournament-insights.css',
  'match-report.css', 'admin-refresh.css', 'home.css',
];

const BLUE = (h) => h >= 200 && h <= 240;

function parseColor(str) {
  let m = str.match(/^#([0-9a-f]{3,8})$/i);
  if (m) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('');
    if (hex.length !== 6 && hex.length !== 8) return null;
    const n = (i) => parseInt(hex.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
  }
  m = str.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
  if (m) {
    let a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  if (/^white$/i.test(str)) return { r: 255, g: 255, b: 255, a: 1 };
  if (/^black$/i.test(str)) return { r: 0, g: 0, b: 0, a: 1 };
  return null;
}

function hsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}
// la luminosità delle tinte viene dalle variabili, così lo stesso file serve al tema scuro e a quello chiaro
const hslStr = (h, s, role) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% var(--tb-tint-${role}-l))`;

// Restituisce il nuovo colore, o null se il colore va lasciato com'è
function mapColor(role, c, ctx) {
  // aloni blu nei gradienti: via, il Tabellone non ha blu
  if (c.a < 1 && role === 'bg' && ctx.gradient && BLUE(hsl(c).h) && hsl(c).s > 0.45) return 'transparent';
  // velature leggere e ombre restano: sono pensate per stare sopra a qualcosa di scuro
  if (c.a < 0.35) return null;
  if (c.a < 1 && hsl(c).l < 0.7) return null;
  const { h, s, l } = hsl(c);
  if (role === 'bg') {
    if (l >= 0.9 && s < 0.35) return l >= 0.97 ? 'var(--tb-panel)' : 'var(--tb-panel-2)';
    if (l >= 0.8) {
      if (s < 0.35) return 'var(--tb-line)';
      if (BLUE(h)) return 'var(--tb-panel-2)';
      return hslStr(h, Math.min(s, 0.55), 'bg');
    }
    if (l <= 0.3) return l < 0.08 ? null : 'var(--tb-panel)';
    // nei gradienti (le vecchie fasce blu) i colori medi diventano superfici scure
    if (ctx.gradient) return l < 0.45 ? 'var(--tb-panel)' : 'var(--tb-panel-2)';
    if (s >= 0.45 && BLUE(h)) { ctx.yellowBg = true; return 'var(--tb-yellow)'; }
    return null;
  }
  if (role === 'text') {
    if (BLUE(h) && s >= 0.55 && l < 0.85 && !ctx.yellowBg) return 'var(--tb-accent)';
    if (l >= 0.75) {
      if (ctx.yellowBg) return 'var(--tb-yellow-ink)';
      // testo bianco su una superficie che ora segue il tema: nel tema chiaro sarebbe bianco su bianco
      // (o senza sfondo nella regola: era testo sopra una fascia blu o il menu, ora superfici del tema)
      if (ctx.surface || !ctx.hasBg) return c.a < 0.9 ? 'var(--tb-muted)' : 'var(--tb-text)';
      return null;
    }
    if (s >= 0.55) {
      if (BLUE(h)) return 'var(--tb-accent)';
      if (l < 0.6) return hslStr(h, Math.min(s, 0.85), 'fg');
      return null;
    }
    if (l < 0.35) return 'var(--tb-text)';
    return 'var(--tb-muted)';
  }
  if (role === 'border') {
    if (l >= 0.7 || l <= 0.3) return 'var(--tb-line)';
    if (s >= 0.55 && BLUE(h)) return 'var(--tb-accent)';
    return null;
  }
  return null;
}

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|(?<![-\w])white\b|(?<![-\w])black\b/g;

function roleOf(prop) {
  if (/^background(-color|-image)?$/.test(prop)) return 'bg';
  if (prop === 'color' || prop === 'fill' || prop === '-webkit-text-fill-color') return 'text';
  if (/^border(-(top|right|bottom|left|block|inline))?(-color)?$/.test(prop) || prop === 'outline-color') return 'border';
  return null;
}

function splitDecls(body) {
  const out = []; let depth = 0, cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function transformRule(selector, body) {
  const decls = splitDecls(body).map((d) => {
    const i = d.indexOf(':');
    if (i < 0) return null;
    return { prop: d.slice(0, i).trim().toLowerCase(), value: d.slice(i + 1).trim() };
  }).filter(Boolean);
  if (decls.some((d) => d.prop.startsWith('--'))) {
    // le variabili sono rimappate a mano in tabellone-site.css
  }
  const ctx = { yellowBg: false, surface: false };
  // primo passaggio: lo sfondo diventa giallo? allora il testo bianco diventa scuro
  // c'è uno sfondo pieno nella regola? (le velature semitrasparenti non contano: lasciano vedere il tema)
  ctx.hasBg = decls.some((x) => roleOf(x.prop) === 'bg' && (x.value.match(COLOR_RE) || []).some((m) => { const c = parseColor(m); return c && c.a >= 0.5; }));
  for (const d of decls.filter((x) => roleOf(x.prop) === 'bg')) {
    const value = d.value.replace(/!important\s*$/i, '').trim();
    ctx.gradient = /gradient\(/i.test(value);
    value.replace(COLOR_RE, (m) => {
      const c = parseColor(m);
      const r = c && mapColor('bg', c, ctx);
      if (r && /tb-(panel|line)|tint-bg/.test(r)) ctx.surface = true;
      return m;
    });
  }
  const out = [];
  let hasColor = false, anyChanged = false;
  // tutte le dichiarazioni di colore nell'ordine originale, così una scorciatoia come
  // "border" riscritta non cancella un "border-left" colorato che la seguiva
  for (const d of decls) {
    const role = roleOf(d.prop);
    if (!role) continue;
    if (role === 'text') hasColor = true;
    let changed = false;
    const important = /!important\s*$/i.test(d.value);
    const value = d.value.replace(/!important\s*$/i, '').trim();
    ctx.gradient = /gradient\(/i.test(value);
    // variabili di "sfondo scuro" usate come colore del testo: ora sarebbero scure su scuro
    const TEXT_VARS = /var\(--(bg-sidebar|white|color-dark|color-sidebar|color-surface|itsos-navy|bg-main)\)/g;
    const pre = role === 'text' ? value.replace(TEXT_VARS, () => { changed = true; return 'var(--tb-text)'; }) : value;
    const nv = pre.replace(COLOR_RE, (m) => {
      const c = parseColor(m);
      if (!c) return m;
      const r = mapColor(role, c, ctx);
      if (r === null) return m;
      changed = true;
      return r;
    });
    if (changed) anyChanged = true;
    out.push(`${d.prop}:${nv}${important ? '!important' : ''}`);
  }
  if (!anyChanged) return '';
  if (ctx.yellowBg && !hasColor) out.push('color:var(--tb-yellow-ink)');
  if (!out.length) return '';
  return `${selector.trim()}{${out.join(';')}}\n`;
}

function stripComments(css) { return css.replace(/\/\*[\s\S]*?\*\//g, ''); }

function findBlockEnd(css, open) {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') { depth--; if (depth === 0) return i; }
  }
  return css.length;
}

function walk(css) {
  let out = '', i = 0;
  while (i < css.length) {
    const brace = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    if (brace < 0) break;
    if (semi >= 0 && semi < brace && css.slice(i, semi).trim().startsWith('@')) { i = semi + 1; continue; }
    const prelude = css.slice(i, brace).trim();
    const end = findBlockEnd(css, brace);
    const inner = css.slice(brace + 1, end);
    if (prelude.startsWith('@')) {
      if (/^@(media|supports)/i.test(prelude) && !/\bprint\b/i.test(prelude)) {
        const sub = walk(inner);
        if (sub) out += `${prelude}{\n${sub}}\n`;
      }
      // @keyframes, @font-face, @page, @media print: ignorati
    } else if (prelude) {
      out += transformRule(prelude, inner);
    }
    i = end + 1;
  }
  return out;
}

let body = '';
for (const f of FILES) {
  const css = stripComments(readFileSync(new URL(`../css/${f}`, import.meta.url), 'utf8').replace(/^﻿/, ''));
  const t = walk(css);
  if (t) body += `/* ${f} */\n${t}`;
}
const header = '/* GENERATO da scripts/build-tabellone-theme.mjs: non modificare a mano.\n   Traduce i colori dei fogli esistenti nel tema Tabellone, solo a schermo. */\n';
writeFileSync(new URL('../css/tabellone-auto.css', import.meta.url), `${header}@media screen{\n${body}}\n`);
console.log('css/tabellone-auto.css', body.length, 'byte');
