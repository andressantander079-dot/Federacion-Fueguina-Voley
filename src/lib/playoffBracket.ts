export type PlayoffPhase = 'octavos' | 'cuartos' | 'semifinal' | 'tercer_puesto' | 'final';
export type PlayoffInitialPhase = 'octavos' | 'cuartos' | 'semifinal' | 'final';
export type PlayoffSlot = 'local' | 'visitante';

export interface BracketTeamRef {
  id: string;
  name: string;
  shield_url?: string | null;
}

export interface PlayoffMatchNode {
  id: string;
  tournament_id: string;
  category_id: string | null;
  round: string | null;
  es_playoff: boolean;
  fase_playoff: PlayoffPhase | null;
  ronda_playoff_numero: number | null;
  orden_llave: number | null;
  siguiente_partido_ganador_id: string | null;
  slot_siguiente_ganador: PlayoffSlot | null;
  siguiente_partido_perdedor_id: string | null;
  slot_siguiente_perdedor: PlayoffSlot | null;
  cantidad_sets: number | null;
  es_bye: boolean;
  seed_local: number | null;
  seed_visitante: number | null;
  cancha_id?: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  status: string;
  is_published?: boolean | null;
  sheet_status?: string | null;
  scheduled_time: string | null;
  court_name: string | null;
  home_score: number | null;
  away_score: number | null;
  set_scores?: string[] | null;
  sheet_data?: Record<string, unknown> | null;
  home_team?: BracketTeamRef | null;
  away_team?: BracketTeamRef | null;
}

export interface BracketSeedInput {
  team_id: string;
  name: string;
  shield_url?: string | null;
}

export interface PlayoffPhaseOption {
  phase: PlayoffInitialPhase;
  label: string;
  shortLabel: string;
  slots: number;
  minTeams: number;
  roundNumber: number;
}

export const PLAYOFF_PHASE_OPTIONS: PlayoffPhaseOption[] = [
  { phase: 'final', label: 'Final (hasta 2 equipos)', shortLabel: 'Final', slots: 2, minTeams: 2, roundNumber: 4 },
  { phase: 'semifinal', label: 'Semifinales (3 a 4 equipos)', shortLabel: 'Semifinal', slots: 4, minTeams: 3, roundNumber: 3 },
  { phase: 'cuartos', label: 'Cuartos de Final (5 a 8 equipos)', shortLabel: 'Cuartos de Final', slots: 8, minTeams: 5, roundNumber: 2 },
  { phase: 'octavos', label: 'Octavos de Final (9 a 16 equipos)', shortLabel: 'Octavos de Final', slots: 16, minTeams: 9, roundNumber: 1 },
];

export const PHASE_LABELS: Record<PlayoffPhase, string> = {
  octavos: 'Octavos de Final',
  cuartos: 'Cuartos de Final',
  semifinal: 'Semifinales',
  tercer_puesto: '3er y 4to Puesto',
  final: 'Final',
};

export const PHASE_ROUND_NUMBER: Record<PlayoffPhase, number> = {
  octavos: 1,
  cuartos: 2,
  semifinal: 3,
  tercer_puesto: 4,
  final: 4,
};

/**
 * Ordenamiento estándar FIVB de cruces en un cuadro eliminatorio.
 * Garantiza que 1° y 2° queden en ramas opuestas y solo puedan cruzarse en la Final.
 */
export const STANDARD_BRACKET_SEED_PAIRS: Record<PlayoffInitialPhase, [number, number][]> = {
  final: [[1, 2]],
  semifinal: [
    [1, 4],
    [2, 3],
  ],
  cuartos: [
    [1, 8],
    [4, 5],
    [2, 7],
    [3, 6],
  ],
  octavos: [
    [1, 16],
    [8, 9],
    [4, 13],
    [5, 12],
    [2, 15],
    [7, 10],
    [3, 14],
    [6, 11],
  ],
};

export interface GeneratedBracketRow {
  id: string;
  tournament_id: string;
  category_id: string | null;
  round: string;
  es_playoff: true;
  fase_playoff: PlayoffPhase;
  ronda_playoff_numero: number;
  orden_llave: number;
  siguiente_partido_ganador_id: string | null;
  slot_siguiente_ganador: PlayoffSlot | null;
  siguiente_partido_perdedor_id: string | null;
  slot_siguiente_perdedor: PlayoffSlot | null;
  cantidad_sets: number;
  es_bye: boolean;
  seed_local: number | null;
  seed_visitante: number | null;
  home_team_id: string | null;
  away_team_id: string | null;
  status: 'borrador' | 'bye' | 'sugerido';
  is_published: false;
  court_name: string | null;
  scheduled_time: null;
}

export interface GeneratedBracketPlan {
  /** Rondas ordenadas de Final -> Inicial para insertar respetando FK sin errores */
  insertBatches: GeneratedBracketRow[][];
  allRows: GeneratedBracketRow[];
  byeCount: number;
  hasThirdPlace: boolean;
}

function generateId(customIdFn?: () => string): string {
  if (customIdFn) return customIdFn();
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Construye el árbol completo de Play-Offs (todas las rondas desde la fase inicial hasta la Final,
 * más el nodo sugerido de 3er y 4to puesto si arranca desde Semifinal o antes) con manejo automático de BYEs.
 */
export function buildPlayoffBracketPlan(params: {
  tournamentId: string;
  categoryId: string | null;
  initialPhase: PlayoffInitialPhase;
  seededTeams: BracketSeedInput[];
  defaultBestOfSets?: number;
  idGenerator?: () => string;
}): GeneratedBracketPlan {
  const { tournamentId, categoryId, initialPhase, seededTeams, idGenerator } = params;
  const defaultSets = params.defaultBestOfSets === 5 ? 5 : 3;

  const option = PLAYOFF_PHASE_OPTIONS.find((o) => o.phase === initialPhase);
  if (!option) {
    throw new Error(`Fase inicial de Play-Off inválida: ${initialPhase}`);
  }

  if (seededTeams.length < 2) {
    throw new Error('Se necesitan al menos 2 equipos clasificados para generar un Play-Off.');
  }

  if (seededTeams.length < option.minTeams) {
    throw new Error(
      `Para iniciar en ${option.shortLabel} se necesitan al menos ${option.minTeams} equipos (hay ${seededTeams.length}). Seleccioná una instancia menor.`
    );
  }

  const orderedPhases: PlayoffInitialPhase[] = ['octavos', 'cuartos', 'semifinal', 'final'];
  const startIdx = orderedPhases.indexOf(initialPhase);
  const activePhases = orderedPhases.slice(startIdx); // e.g., ['cuartos', 'semifinal', 'final']
  const hasThirdPlace = activePhases.includes('semifinal');

  const topTeams = seededTeams.slice(0, option.slots);
  const seedLookup = new Map<number, BracketSeedInput>();
  topTeams.forEach((team, idx) => {
    seedLookup.set(idx + 1, team);
  });

  // Crear filas desde la Final hacia atrás para que los IDs padre existan antes de los hijos
  const rowsByPhase = new Map<PlayoffPhase, GeneratedBracketRow[]>();

  // 1. Final (siempre 1 partido)
  const finalRow: GeneratedBracketRow = {
    id: generateId(idGenerator),
    tournament_id: tournamentId,
    category_id: categoryId,
    round: 'Final',
    es_playoff: true,
    fase_playoff: 'final',
    ronda_playoff_numero: 4,
    orden_llave: 1,
    siguiente_partido_ganador_id: null,
    slot_siguiente_ganador: null,
    siguiente_partido_perdedor_id: null,
    slot_siguiente_perdedor: null,
    cantidad_sets: defaultSets,
    es_bye: false,
    seed_local: null,
    seed_visitante: null,
    home_team_id: null,
    away_team_id: null,
    status: 'borrador',
    is_published: false,
    court_name: null,
    scheduled_time: null,
  };
  rowsByPhase.set('final', [finalRow]);

  // 2. 3er y 4to Puesto (en estado 'sugerido', oculto al público por defecto)
  let thirdPlaceRow: GeneratedBracketRow | null = null;
  if (hasThirdPlace) {
    thirdPlaceRow = {
      id: generateId(idGenerator),
      tournament_id: tournamentId,
      category_id: categoryId,
      round: '3er y 4to Puesto',
      es_playoff: true,
      fase_playoff: 'tercer_puesto',
      ronda_playoff_numero: 4,
      orden_llave: 2,
      siguiente_partido_ganador_id: null,
      slot_siguiente_ganador: null,
      siguiente_partido_perdedor_id: null,
      slot_siguiente_perdedor: null,
      cantidad_sets: defaultSets,
      es_bye: false,
      seed_local: null,
      seed_visitante: null,
      home_team_id: null,
      away_team_id: null,
      status: 'sugerido',
      is_published: false,
      court_name: null,
      scheduled_time: null,
    };
    rowsByPhase.set('tercer_puesto', [thirdPlaceRow]);
  }

  // 3. Rondas previas hacia atrás (semifinal -> cuartos -> octavos)
  const reverseNonFinalPhases = activePhases.filter((p) => p !== 'final').reverse();
  for (const phase of reverseNonFinalPhases) {
    const nextPhase = orderedPhases[orderedPhases.indexOf(phase) + 1];
    const nextPhaseRows = rowsByPhase.get(nextPhase) || [];
    const matchCount = nextPhaseRows.length * 2;
    const phaseRows: GeneratedBracketRow[] = [];

    for (let i = 0; i < matchCount; i++) {
      const parentIdx = Math.floor(i / 2);
      const slot: PlayoffSlot = i % 2 === 0 ? 'local' : 'visitante';
      const parentRow = nextPhaseRows[parentIdx];
      const roundLabel = `${PHASE_LABELS[phase]} - Llave ${i + 1}`;

      phaseRows.push({
        id: generateId(idGenerator),
        tournament_id: tournamentId,
        category_id: categoryId,
        round: roundLabel,
        es_playoff: true,
        fase_playoff: phase,
        ronda_playoff_numero: PHASE_ROUND_NUMBER[phase],
        orden_llave: i + 1,
        siguiente_partido_ganador_id: parentRow ? parentRow.id : null,
        slot_siguiente_ganador: parentRow ? slot : null,
        siguiente_partido_perdedor_id: phase === 'semifinal' && thirdPlaceRow ? thirdPlaceRow.id : null,
        slot_siguiente_perdedor: phase === 'semifinal' && thirdPlaceRow ? slot : null,
        cantidad_sets: defaultSets,
        es_bye: false,
        seed_local: null,
        seed_visitante: null,
        home_team_id: null,
        away_team_id: null,
        status: 'borrador',
        is_published: false,
        court_name: null,
        scheduled_time: null,
      });
    }

    rowsByPhase.set(phase, phaseRows);
  }

  // 4. Poblar la ronda inicial con seeds estándar y resolver BYEs automáticamente
  const initialRows = rowsByPhase.get(initialPhase) || [];
  const seedPairs = STANDARD_BRACKET_SEED_PAIRS[initialPhase];
  const allRowsById = new Map<string, GeneratedBracketRow>();
  for (const list of rowsByPhase.values()) {
    list.forEach((r) => allRowsById.set(r.id, r));
  }

  let byeCount = 0;
  initialRows.forEach((row, idx) => {
    const [seedA, seedB] = seedPairs[idx];
    const teamA = seedLookup.get(seedA) || null;
    const teamB = seedLookup.get(seedB) || null;

    row.home_team_id = teamA ? teamA.team_id : null;
    row.seed_local = teamA ? seedA : null;
    row.away_team_id = teamB ? teamB.team_id : null;
    row.seed_visitante = teamB ? seedB : null;

    // Detectar BYE (exactamente 1 equipo presente)
    const isBye = Boolean(teamA) !== Boolean(teamB);
    if (isBye) {
      byeCount++;
      row.es_bye = true;
      row.status = 'bye';

      // Promover automáticamente al equipo con BYE a la siguiente ronda
      const advancingTeam = teamA || teamB;
      const advancingSeed = teamA ? seedA : seedB;
      if (advancingTeam && row.siguiente_partido_ganador_id) {
        const nextRow = allRowsById.get(row.siguiente_partido_ganador_id);
        if (nextRow) {
          if (row.slot_siguiente_ganador === 'local') {
            nextRow.home_team_id = advancingTeam.team_id;
            nextRow.seed_local = advancingSeed;
          } else if (row.slot_siguiente_ganador === 'visitante') {
            nextRow.away_team_id = advancingTeam.team_id;
            nextRow.seed_visitante = advancingSeed;
          }
        }
      }
    }
  });

  // 5. Construir lotes de inserción ordenados de padres -> hijos (Final + 3er Puesto -> Semis -> Cuartos -> Octavos)
  const insertBatches: GeneratedBracketRow[][] = [];
  const finalBatch: GeneratedBracketRow[] = [finalRow];
  if (thirdPlaceRow) finalBatch.push(thirdPlaceRow);
  insertBatches.push(finalBatch);

  for (const phase of reverseNonFinalPhases) {
    const batch = rowsByPhase.get(phase);
    if (batch && batch.length > 0) {
      insertBatches.push(batch);
    }
  }

  const allRows = insertBatches.flat();
  return { insertBatches, allRows, byeCount, hasThirdPlace };
}

/**
 * Normaliza una fila proveniente de public_playoff_bracket_view al shape estándar PlayoffMatchNode
 */
export function normalizePublicBracketRow(row: Record<string, any>): PlayoffMatchNode {
  return {
    id: row.id,
    tournament_id: row.tournament_id,
    category_id: row.category_id ?? null,
    round: row.round ?? null,
    es_playoff: true,
    fase_playoff: row.fase_playoff ?? null,
    ronda_playoff_numero: row.ronda_playoff_numero ?? null,
    orden_llave: row.orden_llave ?? null,
    siguiente_partido_ganador_id: row.siguiente_partido_ganador_id ?? null,
    slot_siguiente_ganador: row.slot_siguiente_ganador ?? null,
    siguiente_partido_perdedor_id: row.siguiente_partido_perdedor_id ?? null,
    slot_siguiente_perdedor: row.slot_siguiente_perdedor ?? null,
    cantidad_sets: row.cantidad_sets ?? null,
    es_bye: Boolean(row.es_bye),
    seed_local: row.seed_local ?? null,
    seed_visitante: row.seed_visitante ?? null,
    home_team_id: row.home_team_id ?? null,
    away_team_id: row.away_team_id ?? null,
    status: row.status,
    is_published: row.is_published ?? false,
    scheduled_time: row.scheduled_time ?? null,
    court_name: row.court_name ?? null,
    home_score: row.home_score ?? 0,
    away_score: row.away_score ?? 0,
    set_scores: row.set_scores ?? null,
    home_team: row.home_team_id
      ? {
          id: row.home_team_id,
          name: row.home_team_name || 'Equipo Local',
          shield_url: row.home_team_shield_url ?? null,
        }
      : null,
    away_team: row.away_team_id
      ? {
          id: row.away_team_id,
          name: row.away_team_name || 'Equipo Visitante',
          shield_url: row.away_team_shield_url ?? null,
        }
      : null,
  };
}

/**
 * Verifica si algún partido del Play-Off ya fue iniciado, suspendido o finalizado,
 * lo que bloquea el reseteo/regeneración de llaves.
 */
export function hasStartedPlayoffMatches(matches: PlayoffMatchNode[]): boolean {
  return matches.some((m) => {
    if (m.es_bye) return false;
    if (['en_curso', 'live', 'finalizado', 'finished', 'suspendido'].includes(m.status)) {
      return true;
    }
    if (m.sheet_status === 'submitted' || m.sheet_status === 'suspended') {
      return true;
    }
    const setsHistory = (m.sheet_data as any)?.sets_history;
    if (Array.isArray(setsHistory) && setsHistory.length > 0) {
      const hasRealActivity = setsHistory.some((s: any) => {
        const home = Number(s?.home ?? s?.score_home ?? s?.homeScore ?? 0);
        const away = Number(s?.away ?? s?.score_away ?? s?.awayScore ?? 0);
        return home > 0 || away > 0 || s?.finished === true;
      });
      if (hasRealActivity) return true;
    }
    return false;
  });
}

/**
 * Determina la fase inicial del bracket a partir de los partidos existentes.
 */
export function getInitialPlayoffPhase(matches: PlayoffMatchNode[]): PlayoffPhase | null {
  const nonThird = matches.filter((m) => m.fase_playoff && m.fase_playoff !== 'tercer_puesto');
  if (nonThird.length === 0) return null;
  let minRound = Infinity;
  let phase: PlayoffPhase | null = null;
  for (const m of nonThird) {
    const r = m.ronda_playoff_numero ?? PHASE_ROUND_NUMBER[m.fase_playoff!];
    if (r < minRound) {
      minRound = r;
      phase = m.fase_playoff;
    }
  }
  return phase;
}

/**
 * Verifica si un partido pertenece a Play-Offs.
 */
export function isPlayoffMatch(m: { es_playoff?: boolean | null }): boolean {
  return m?.es_playoff === true;
}

export interface ReplacementTeamOption {
  id: string;
  name: string;
  seed: number;
  pts: number;
  isCurrentSlotTeam: boolean;
  isOpponent: boolean;
  isInOtherMatchSameRound: boolean;
}

/**
 * Construye la lista de equipos de la tabla general disponibles para reemplazar
 * un slot (local o visitante) de un partido de Play-Off en estado Borrador.
 * Evita duplicados contra el rival del mismo partido o contra otras llaves de la misma ronda.
 */
export function getEligibleReplacementTeams(params: {
  tablaGeneral: Array<{ id: string; name: string; pts?: number }>;
  allPlayoffMatches: PlayoffMatchNode[];
  targetMatch: PlayoffMatchNode;
  slot: PlayoffSlot;
  currentHomeTeamId: string | null;
  currentAwayTeamId: string | null;
}): ReplacementTeamOption[] {
  const {
    tablaGeneral,
    allPlayoffMatches,
    targetMatch,
    slot,
    currentHomeTeamId,
    currentAwayTeamId,
  } = params;

  const currentSlotTeamId = slot === 'local' ? currentHomeTeamId : currentAwayTeamId;
  const opponentTeamId = slot === 'local' ? currentAwayTeamId : currentHomeTeamId;

  const teamsInOtherMatchesSameRound = new Set<string>();
  for (const m of allPlayoffMatches) {
    if (m.id === targetMatch.id) continue;
    if (m.fase_playoff !== targetMatch.fase_playoff) continue;
    if (m.status === 'cancelado') continue;
    if (m.home_team_id) teamsInOtherMatchesSameRound.add(m.home_team_id);
    if (m.away_team_id) teamsInOtherMatchesSameRound.add(m.away_team_id);
  }

  return tablaGeneral.map((team, idx) => ({
    id: team.id,
    name: team.name,
    seed: idx + 1,
    pts: Number(team.pts ?? 0),
    isCurrentSlotTeam: team.id === currentSlotTeamId,
    isOpponent: team.id === opponentTeamId,
    isInOtherMatchSameRound: teamsInOtherMatchesSameRound.has(team.id),
  }));
}
