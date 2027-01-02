// Regole della schermata live per ogni sport.
// La grafica è la stessa per tutti: cambiano solo le funzioni disponibili.
// Valori dal regolamento ITSOS 2026/27 (eliminatorie). Le durate per fase
// (eliminatorie, girone finale, finale 1°-2°) sono in REGULATION e valgono per ogni partita.

export const SPORT_RULES = {
  calcio: {
    label: 'Calcio',
    scoreSteps: [1],
    scoreUnit: 'Gol',
    period: { label: 'Tempo', count: 1 },
    timeouts: 0,
    fouls: true,
    foulsExpel: false, // falli contati per giocatore e per squadra, senza espulsione
    cards: true,
    defaults: { quarters_count: 1, timeouts_per_team: 0, max_yellow_cards: 2, max_red_cards: 1 },
  },
  pallamano: {
    label: 'Pallamano',
    scoreSteps: [1],
    scoreUnit: 'Gol',
    period: { label: 'Tempo', count: 1 },
    timeouts: 0,
    fouls: true,
    foulsExpel: false, // falli contati per giocatore e per squadra, senza espulsione
    cards: true,
    defaults: { quarters_count: 1, timeouts_per_team: 0, max_yellow_cards: 1, max_red_cards: 1 },
  },
  basket: {
    label: 'Basket',
    scoreSteps: [1, 2, 3],
    scoreUnit: 'Punti',
    period: { label: 'Tempo', count: 1 },
    timeouts: 0, // "NON SONO PREVISTI TIME OUT"
    fouls: true,
    cards: false,
    defaults: { quarters_count: 1, timeouts_per_team: 0, max_fouls: 3 }, // al 3° fallo il giocatore esce
  },
  pallavolo: {
    label: 'Pallavolo',
    scoreSteps: [1],
    scoreUnit: 'Punti',
    period: { label: 'Set', count: 1 },
    timedPeriods: false, // i set finiscono a punti, non a tempo
    timeouts: 2,
    fouls: false,
    cards: true,
    yellowExpels: false, // il giallo è un'ammonizione: espelle solo il rosso
    defaults: { quarters_count: 1, timeouts_per_team: 2, max_yellow_cards: 1, max_red_cards: 1 },
  },
};

const FALLBACK_RULES = {
  label: 'Torneo',
  scoreSteps: [1],
  scoreUnit: 'Punti',
  period: { label: 'Tempo', count: 1 },
  timeouts: 0,
  fouls: false,
  cards: false,
  defaults: {},
};

export function getSportRules(sportType) {
  return SPORT_RULES[String(sportType ?? '').trim().toLowerCase()] ?? FALLBACK_RULES;
}

// Valori che dipendono dal regolamento dello sport (tempi e timeout):
// vincono sempre, anche se il torneo ha una riga in sport_config, perché
// salvare le Impostazioni crea la riga con valori generici (4 tempi, 2 timeout).
const STRUCTURAL_KEYS = ['quarters_count', 'timeouts_per_team'];

// Unisce le regole dello sport con la configurazione del torneo.
// hasSavedConfig = true se il torneo ha una riga in sport_config: in quel caso
// falli e cartellini restano quelli salvati, tempi e timeout seguono lo sport.
export function applySportDefaults(sportType, config = {}, hasSavedConfig = false) {
  const rules = getSportRules(sportType);
  if (!hasSavedConfig) return { ...config, ...rules.defaults };
  const structural = Object.fromEntries(
    STRUCTURAL_KEYS.filter((key) => key in rules.defaults).map((key) => [key, rules.defaults[key]])
  );
  return { ...config, ...structural };
}

export function getPeriodCount(sportType, config = {}) {
  const rules = getSportRules(sportType);
  const configured = Number(config?.quarters_count);
  return Number.isFinite(configured) && configured > 0 ? configured : rules.period.count;
}

export function getPeriodLabel(sportType) {
  return getSportRules(sportType).period.label;
}

// Regolamento ITSOS 2026/27: [numero di tempi, secondi per tempo] per fase.
// Pallavolo: set a punti (eliminatorie 1 set a 25, finali al meglio dei 3).
const REGULATION = {
  calcio: { eliminatorie: [1, 420], girone_finale: [1, 600], finale: [2, 420] },
  pallamano: { eliminatorie: [1, 420], girone_finale: [1, 480], finale: [2, 360] },
  basket_M: { eliminatorie: [1, 420], girone_finale: [1, 600], finale: [2, 420] },
  basket_F: { eliminatorie: [1, 360], girone_finale: [1, 480], finale: [2, 360] },
  pallavolo: { eliminatorie: [1, 0], girone_finale: [3, 0], finale: [3, 0] },
};

// Fase dal nome del turno: "Finale 1°-2°" = finale, altri turni con "final" = girone finale.
export function getMatchPhase(roundName) {
  const round = String(roundName ?? '').toLowerCase();
  if (/finale\s*(1|primo)|1°\s*[-–]\s*2°|finalissima/.test(round)) return 'finale';
  if (round.includes('final')) return 'girone_finale';
  return 'eliminatorie';
}

// Tempi e durata della partita secondo il regolamento (fase + maschile/femminile).
export function getMatchRegulation(match) {
  const type = String(match?.sport?.sport_type ?? '').trim().toLowerCase();
  const gender = /\bF$/i.test(String(match?.sport?.name ?? '').trim()) ? 'F' : 'M';
  const table = REGULATION[type === 'basket' ? `basket_${gender}` : type];
  if (!table) return null;
  const phase = getMatchPhase(match?.round_name);
  const [periods, seconds] = table[phase];
  return { phase, periods, seconds };
}

// Applica il regolamento alla configurazione del live: vince su sport_config,
// perché durate e tempi dipendono dalla fase della singola partita.
export function applyMatchRegulation(match, config = {}) {
  const rule = getMatchRegulation(match);
  if (!rule) return config;
  const type = String(match?.sport?.sport_type ?? '').trim().toLowerCase();
  const next = { ...config, quarters_count: rule.periods };
  if (type === 'basket') { next.max_fouls = 3; next.timeouts_per_team = 0; }
  if (type === 'calcio' || type === 'pallamano') next.timeouts_per_team = 0;
  if (rule.seconds > 0) {
    next.quarter_duration_sec = rule.seconds;
    next.period_limit_always = true; // anche con un tempo solo il cronometro si ferma allo scadere
  }
  return next;
}
