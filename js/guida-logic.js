// Logica pura della procedura palestra (testabile in Node).
export function romeDay(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
}
export function romeTime(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '--:--' : d.toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
}
// Sceglie il giorno da mostrare: oggi se ci sono partite, altrimenti il prossimo giorno con partite
// (o l'ultimo, a tornei finiti). Restituisce { day, isToday, matches } in ordine di orario.
export function pickDay(matches, today) {
  const withTime = matches.filter((m) => m.scheduled_start).sort((a, b) => String(a.scheduled_start).localeCompare(String(b.scheduled_start)) || a.id - b.id);
  const days = [...new Set(withTime.map((m) => romeDay(m.scheduled_start)))].sort();
  const day = days.includes(today) ? today : (days.find((d) => d > today) || days[days.length - 1] || '');
  return { day, isToday: day === today, matches: withTime.filter((m) => romeDay(m.scheduled_start) === day) };
}
export function nextMatch(dayMatches) {
  return dayMatches.find((m) => m.status === 'live' || m.operational_status === 'live') || dayMatches.find((m) => !m.is_finished) || null;
}

// Da computer (mouse, nessun touch) firmare col mouse è scomodo: i capitani confermano con una spunta.
// Da telefono o tablet resta la firma sullo schermo.
export function isDesktopDevice(win = globalThis.window) {
  if (!win?.matchMedia) return false;
  const touch = Number(win.navigator?.maxTouchPoints || 0) > 0 || win.matchMedia('(any-pointer: coarse)').matches;
  return win.matchMedia('(pointer: fine)').matches && !touch;
}

// Partite di prova (sql/082): tornei "Prova · …", disattivati, che non contano e non mandano notifiche.
export function isPracticeSport(sport) {
  return sport?.is_practice === true || /^Prova\s·/.test(String(sport?.name ?? ''));
}
export function isPracticeMatch(match) {
  return isPracticeSport(match?.sport);
}
