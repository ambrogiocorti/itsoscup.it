// Regole della schermata live per ogni sport.
// La grafica è la stessa per tutti: cambiano solo le funzioni disponibili.
// Valori provvisori (regolamenti scolastici standard): da rivedere quando arriva
// il regolamento ufficiale del torneo. Se un torneo ha una configurazione salvata
// in sport_config, i suoi numeri (timeout, falli, periodi) hanno la precedenza.

export const SPORT_RULES = {
  calcio: {
    label: 'Calcio',
    scoreSteps: [1],
    scoreUnit: 'Gol',
    period: { label: 'Tempo', count: 2 },
    timeouts: 0,
    fouls: false,
    cards: true,
    defaults: { quarters_count: 2, timeouts_per_team: 0, max_yellow_cards: 2, max_red_cards: 1 },
  },
  pallamano: {
    label: 'Pallamano',
    scoreSteps: [1],
    scoreUnit: 'Gol',
    period: { label: 'Tempo', count: 2 },
    timeouts: 3,
    fouls: false,
    cards: true,
    defaults: { quarters_count: 2, timeouts_per_team: 3, max_yellow_cards: 1, max_red_cards: 1 },
  },
  basket: {
    label: 'Pallacanestro',
    scoreSteps: [1, 2, 3],
    scoreUnit: 'Punti',
    period: { label: 'Quarto', count: 4 },
    timeouts: 2,
    fouls: true,
    cards: false,
    defaults: { quarters_count: 4, timeouts_per_team: 2, max_fouls: 5 },
  },
  pallavolo: {
    label: 'Pallavolo',
    scoreSteps: [1],
    scoreUnit: 'Punti',
    period: { label: 'Set', count: 3 },
    timedPeriods: false, // i set finiscono a punti, non a tempo
    timeouts: 2,
    fouls: false,
    cards: false,
    defaults: { quarters_count: 3, timeouts_per_team: 2 },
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
