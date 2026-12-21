// Controllo di nome e cognome inseriti dalle classi (stesse regole di sql/077).
// Accetta lettere (anche accentate), spazi, apostrofo e trattino: "Maria Chiara", "D'Angelo", "De Luca".
// Respinge numeri, simboli, tasti a caso, lettere ripetute, parole di prova e volgarità.

const LETTER = "A-Za-zÀ-ÖØ-öø-ÿ";
const PART_RE = new RegExp(`^[${LETTER}]+([ '-][${LETTER}]+)*$`);
const VOWEL_RE = /[aeiouyàáâäèéêëìíîïòóôöùúûü]/i;
const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const BLOCKED_WORDS = new Set([
  'test', 'prova', 'asd', 'boh', 'bho', 'nessuno', 'anonimo', 'sconosciuto', 'ignoto',
  'nome', 'cognome', 'giocatore', 'giocatrice', 'studente', 'studentessa', 'alunno', 'alunna', 'classe',
  'pippo', 'pluto', 'paperino', 'topolino', 'minnie', 'xxx', 'lol', 'ahah', 'ahahah',
  'cazzo', 'cazzone', 'cazzi', 'minchia', 'merda', 'stronzo', 'stronza', 'puttana', 'culo', 'figa', 'fica',
  'coglione', 'vaffanculo', 'porco', 'dio', 'frocio', 'ricchione',
  'mongolo', 'ritardato', 'pene', 'tette', 'suca', 'bastardo', 'deficiente', 'idiota', 'scemo',
  'cretino', 'zoccola', 'sborra',
]);
const BLOCKED_PIECES = ['minchi', 'vaffancul', 'porcodi', 'puttan', 'stronz', 'coglion', 'sborr'];

function plain(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// Spazi ripuliti e apostrofo tipografico normalizzato.
export function cleanNamePart(value) {
  return String(value ?? '').replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim();
}

// "mARIO" -> "Mario", "d'angelo" -> "D'Angelo", "de luca" -> "De Luca".
export function capitalizeNamePart(value) {
  return cleanNamePart(value).toLowerCase().replace(/(^|[ '-])([a-zà-öø-ÿ])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

// Restituisce il motivo del rifiuto oppure '' se la parte è valida. label: "il nome" / "il cognome".
export function namePartProblem(value, label) {
  const part = cleanNamePart(value);
  if (!part) return `manca ${label}`;
  if (part.length < 2) return `${label} è troppo corto`;
  if (part.length > 30) return `${label} è troppo lungo`;
  if (/\d/.test(part)) return `${label} contiene numeri`;
  if (!PART_RE.test(part)) return `${label} contiene simboli non ammessi (solo lettere, spazio, apostrofo e trattino)`;
  const p = plain(part);
  if (!VOWEL_RE.test(p)) return `${label} non sembra un nome vero (nessuna vocale)`;
  if (/(.)\1\1/.test(p)) return `${label} ha la stessa lettera ripetuta troppe volte`;
  if (/[bcdfghjklmnpqrstvwxz]{6}/.test(p)) return `${label} non sembra un nome vero`;
  const letters = p.replace(/[^a-z]/g, '');
  for (const row of KEYBOARD_ROWS) {
    for (let i = 0; i + 5 <= row.length; i += 1) {
      if (letters.includes(row.slice(i, i + 5))) return `${label} sembra una sequenza di tasti a caso`;
    }
  }
  if (p.split(/[ '-]/).some((w) => BLOCKED_WORDS.has(w)) || BLOCKED_PIECES.some((x) => letters.includes(x))) {
    return `${label} non è accettabile`;
  }
  return '';
}

// Parolacce nascoste a cavallo tra nome e cognome ("Tomas" + "Turbato"). Solo a cavallo:
// cognomi veri come Cazzaniga restano validi. La lista dei nomi vietati scelta dal
// Super Admin si controlla nel database (sql/079).
const SPANNING_PIECES = ['masturb', 'pompin', 'sborr', 'minchi', 'cazzo', 'puttan', 'vaffanc',
  'coglion', 'stronz', 'inculat', 'scopat', 'pisell', 'orgasm', 'orgia', 'troiett'];
// Bestemmie in qualsiasi punto del nome completo ("Porco Dio", "Claudio Cane" ma non "Canepa").
const BLASPHEMY_RE = /(porcodio|dioporco|diomaiale|diobestia|diomerda|diobastardo|dioboia|diolupo|diocan(e|i)$|porcamadonna|madonnaputtana|madonnatroia|madonnamaiala|madonnaladra|porcocristo|cristoporco|porcogesu|gesuporco|porcamaria|mariaputtana)/;

function spansBadWord(first, last) {
  const a = plain(first).replace(/[^a-z]/g, '');
  const full = a + plain(last).replace(/[^a-z]/g, '');
  if (BLASPHEMY_RE.test(full)) return true;
  return SPANNING_PIECES.some((piece) => {
    for (let i = full.indexOf(piece); i >= 0; i = full.indexOf(piece, i + 1)) {
      if (i < a.length && i + piece.length > a.length) return true;
    }
    return false;
  });
}

export function personNameProblem(first, last) {
  const a = namePartProblem(first, 'il nome');
  if (a) return a.charAt(0).toUpperCase() + a.slice(1);
  const b = namePartProblem(last, 'il cognome');
  if (b) return b.charAt(0).toUpperCase() + b.slice(1);
  if (spansBadWord(first, last)) return 'Questo nome non è accettabile';
  return '';
}

// Nome completo salvato nel database: "Nome Cognome" (le abbreviazioni pubbliche si basano su questo ordine).
export function fullPersonName(first, last) {
  return `${capitalizeNamePart(first)} ${capitalizeNamePart(last)}`;
}

// Nome e cognome scritti in un solo campo (live, Procedura guidata): prima parola = nome,
// il resto = cognome. Stesse regole del database (sql/081).
export function splitPersonName(value) {
  const clean = cleanNamePart(value);
  const cut = clean.indexOf(' ');
  return cut < 0 ? [clean, ''] : [clean.slice(0, cut), clean.slice(cut + 1)];
}

export function singleFieldNameProblem(value) {
  const [first, last] = splitPersonName(value);
  if (!first) return '';
  if (!last) return 'Scrivi nome e cognome';
  return personNameProblem(first, last);
}
