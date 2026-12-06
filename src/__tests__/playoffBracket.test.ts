import { describe, expect, it } from 'vitest';
import {
  buildPlayoffBracketPlan,
  getEligibleReplacementTeams,
  hasStartedPlayoffMatches,
  PlayoffMatchNode,
} from '@/lib/playoffBracket';
import { calculateStandings } from '@/lib/tournamentUtils';
import { translateSupabaseError } from '@/lib/supabaseErrorTranslator';
import { getLivePlayoffStageLabel } from '@/components/home/LiveMatchFloater';

const makeTeams = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    team_id: `team-${i + 1}`,
    name: `Club ${i + 1}`,
  }));

describe('Motor de Tournament Bracket (Play-Offs)', () => {
  it('genera Cuartos de Final (8 equipos) en orden FIVB (1 y 2 en ramas opuestas) + 3er Puesto sugerido', () => {
    let seq = 1;
    const plan = buildPlayoffBracketPlan({
      tournamentId: 't-1',
      categoryId: 'cat-1',
      initialPhase: 'cuartos',
      seededTeams: makeTeams(8),
      defaultBestOfSets: 5,
      idGenerator: () => `m-${seq++}`,
    });

    expect(plan.byeCount).toBe(0);
    expect(plan.hasThirdPlace).toBe(true);
    // 4 cuartos + 2 semis + 1 final + 1 tercer puesto = 8 nodos
    expect(plan.allRows).toHaveLength(8);

    // Verificar orden de lotes FK-safe: [Final + 3er Puesto], [Semis], [Cuartos]
    expect(plan.insertBatches).toHaveLength(3);
    expect(plan.insertBatches[0].map((r) => r.fase_playoff)).toEqual(['final', 'tercer_puesto']);
    expect(plan.insertBatches[1].every((r) => r.fase_playoff === 'semifinal')).toBe(true);
    expect(plan.insertBatches[2].every((r) => r.fase_playoff === 'cuartos')).toBe(true);

    const qfs = plan.allRows.filter((r) => r.fase_playoff === 'cuartos');
    const sfs = plan.allRows.filter((r) => r.fase_playoff === 'semifinal');
    const finalMatch = plan.allRows.find((r) => r.fase_playoff === 'final')!;
    const thirdMatch = plan.allRows.find((r) => r.fase_playoff === 'tercer_puesto')!;

    // 1v8 y 4v5 van a SF1; 2v7 y 3v6 van a SF2
    expect(qfs.map((q) => [q.seed_local, q.seed_visitante])).toEqual([
      [1, 8],
      [4, 5],
      [2, 7],
      [3, 6],
    ]);
    expect(qfs[0].siguiente_partido_ganador_id).toBe(sfs[0].id);
    expect(qfs[1].siguiente_partido_ganador_id).toBe(sfs[0].id);
    expect(qfs[2].siguiente_partido_ganador_id).toBe(sfs[1].id);
    expect(qfs[3].siguiente_partido_ganador_id).toBe(sfs[1].id);

    // Semifinales apuntan a Final (ganador) y a 3er Puesto sugerido (perdedor)
    expect(sfs[0].siguiente_partido_ganador_id).toBe(finalMatch.id);
    expect(sfs[0].slot_siguiente_ganador).toBe('local');
    expect(sfs[1].siguiente_partido_ganador_id).toBe(finalMatch.id);
    expect(sfs[1].slot_siguiente_ganador).toBe('visitante');

    expect(thirdMatch.status).toBe('sugerido');
    expect(sfs[0].siguiente_partido_perdedor_id).toBe(thirdMatch.id);
    expect(sfs[0].slot_siguiente_perdedor).toBe('local');
    expect(sfs[1].siguiente_partido_perdedor_id).toBe(thirdMatch.id);
    expect(sfs[1].slot_siguiente_perdedor).toBe('visitante');

    // Respeta cantidad_sets por defecto
    expect(finalMatch.cantidad_sets).toBe(5);
  });

  it('asigna BYEs automáticos a #1 y #2 cuando hay 6 equipos en Cuartos de Final y los promueve a Semifinales', () => {
    const plan = buildPlayoffBracketPlan({
      tournamentId: 't-1',
      categoryId: 'cat-1',
      initialPhase: 'cuartos',
      seededTeams: makeTeams(6),
    });

    expect(plan.byeCount).toBe(2);

    const qfs = plan.allRows.filter((r) => r.fase_playoff === 'cuartos');
    const sfs = plan.allRows.filter((r) => r.fase_playoff === 'semifinal');

    // QF1 (1 vs BYE) y QF3 (2 vs BYE) son BYE
    expect(qfs[0].es_bye).toBe(true);
    expect(qfs[0].status).toBe('bye');
    expect(qfs[0].home_team_id).toBe('team-1');
    expect(qfs[0].away_team_id).toBeNull();

    expect(qfs[1].es_bye).toBe(false);
    expect(qfs[1].status).toBe('borrador');
    expect([qfs[1].home_team_id, qfs[1].away_team_id]).toEqual(['team-4', 'team-5']);

    expect(qfs[2].es_bye).toBe(true);
    expect(qfs[2].status).toBe('bye');
    expect(qfs[2].home_team_id).toBe('team-2');
    expect(qfs[2].away_team_id).toBeNull();

    expect(qfs[3].es_bye).toBe(false);
    expect([qfs[3].home_team_id, qfs[3].away_team_id]).toEqual(['team-3', 'team-6']);

    // #1 y #2 ya aparecen precargados como local en SF1 y SF2
    expect(sfs[0].home_team_id).toBe('team-1');
    expect(sfs[0].seed_local).toBe(1);
    expect(sfs[0].away_team_id).toBeNull();

    expect(sfs[1].home_team_id).toBe('team-2');
    expect(sfs[1].seed_local).toBe(2);
    expect(sfs[1].away_team_id).toBeNull();
  });

  it('resuelve 11 equipos en Octavos de Final con 5 BYEs (seeds #1 a #5) promoviendo #4 vs #5 a QF2', () => {
    const plan = buildPlayoffBracketPlan({
      tournamentId: 't-11',
      categoryId: 'cat-1',
      initialPhase: 'octavos',
      seededTeams: makeTeams(11),
    });

    expect(plan.byeCount).toBe(5);
    const qfs = plan.allRows.filter((r) => r.fase_playoff === 'cuartos');
    // QF2 recibe a los ganadores de OF3 (4 vs BYE) y OF4 (5 vs BYE)
    expect(qfs[1].home_team_id).toBe('team-4');
    expect(qfs[1].away_team_id).toBe('team-5');
    expect(qfs[1].seed_local).toBe(4);
    expect(qfs[1].seed_visitante).toBe(5);
  });

  it('no crea nodo de 3er puesto si el Play-Off arranca directamente en la Final', () => {
    const plan = buildPlayoffBracketPlan({
      tournamentId: 't-final',
      categoryId: 'cat-1',
      initialPhase: 'final',
      seededTeams: makeTeams(2),
    });

    expect(plan.hasThirdPlace).toBe(false);
    expect(plan.allRows).toHaveLength(1);
    expect(plan.allRows[0].fase_playoff).toBe('final');
    expect([plan.allRows[0].home_team_id, plan.allRows[0].away_team_id]).toEqual(['team-1', 'team-2']);
  });

  it('bloquea el reseteo solo si existe algún partido iniciado, suspendido o finalizado', () => {
    const baseNode = (overrides: Partial<PlayoffMatchNode>): PlayoffMatchNode => ({
      id: 'id-1',
      tournament_id: 't-1',
      category_id: 'c-1',
      round: 'Semifinal - Llave 1',
      es_playoff: true,
      fase_playoff: 'semifinal',
      ronda_playoff_numero: 3,
      orden_llave: 1,
      siguiente_partido_ganador_id: null,
      slot_siguiente_ganador: null,
      siguiente_partido_perdedor_id: null,
      slot_siguiente_perdedor: null,
      cantidad_sets: 3,
      es_bye: false,
      seed_local: 1,
      seed_visitante: 4,
      home_team_id: 'team-1',
      away_team_id: 'team-4',
      status: 'programado',
      sheet_status: 'pending',
      scheduled_time: null,
      court_name: null,
      home_score: 0,
      away_score: 0,
      ...overrides,
    });

    expect(
      hasStartedPlayoffMatches([
        baseNode({ status: 'borrador' }),
        baseNode({
          status: 'borrador',
          sheet_data: { sets_history: [{ number: 1, home: 0, away: 0, finished: false }] },
        }),
        baseNode({ status: 'programado' }),
        baseNode({ status: 'bye', es_bye: true }),
        baseNode({ status: 'sugerido' }),
      ])
    ).toBe(false);

    expect(hasStartedPlayoffMatches([baseNode({ status: 'en_curso' })])).toBe(true);
    expect(
      hasStartedPlayoffMatches([
        baseNode({
          status: 'programado',
          sheet_data: { sets_history: [{ number: 1, home: 1, away: 0, finished: false }] },
        }),
      ])
    ).toBe(true);
    expect(hasStartedPlayoffMatches([baseNode({ status: 'finalizado', sheet_status: 'submitted' })])).toBe(true);
    expect(hasStartedPlayoffMatches([baseNode({ status: 'suspendido' })])).toBe(true);
  });

  it('aísla la tabla de posiciones: los partidos finalizados con es_playoff = true no suman puntos ni sets', () => {
    const participants = [
      { id: 'team-1', name: 'Club A' },
      { id: 'team-2', name: 'Club B' },
    ];

    const matches = [
      {
        id: 'reg-1',
        home_team_id: 'team-1',
        away_team_id: 'team-2',
        home_score: 3,
        away_score: 0,
        set_scores: ['25-18', '25-20', '25-15'],
        status: 'finalizado',
        round: 'Fecha 1',
        es_playoff: false,
      },
      {
        id: 'po-1',
        home_team_id: 'team-2',
        away_team_id: 'team-1',
        home_score: 3,
        away_score: 0,
        set_scores: ['25-10', '25-10', '25-10'],
        status: 'finalizado',
        round: 'Final',
        es_playoff: true,
      },
    ];

    const standings = calculateStandings(matches, 'fivb', participants);
    expect(standings[0].id).toBe('team-1');
    expect(standings[0].pts).toBe(3);
    expect(standings[0].pg).toBe(1);
    expect(standings[0].pp).toBe(0);
    expect(standings[1].id).toBe('team-2');
    expect(standings[1].pts).toBe(0);
    expect(standings[1].pg).toBe(0);
    expect(standings[1].pp).toBe(1);
  });

  it('traduce errores técnicos de RLS y Refresh Token a español claro con bandera de sesión', () => {
    const rlsRes = translateSupabaseError({
      code: '42501',
      message: 'new row violates row-level security policy for table "matches"',
    });
    expect(rlsRes.isAuthError).toBe(true);
    expect(rlsRes.message).toContain('sesión de administrador venció');

    const tokenRes = translateSupabaseError({
      message: 'Invalid Refresh Token: Refresh Token Not Found',
    });
    expect(tokenRes.isAuthError).toBe(true);
    expect(tokenRes.message).toContain('Volvé a iniciar sesión');
  });

  it('muestra la etiqueta de etapa de Play-Off correcta para el cartel En Vivo del Home', () => {
    expect(getLivePlayoffStageLabel({ fase_playoff: 'octavos', round: 'Octavos de Final - Llave 1' })).toBe('OCTAVOS DE FINAL');
    expect(getLivePlayoffStageLabel({ fase_playoff: 'cuartos', round: 'Cuartos de Final - Llave 2' })).toBe('CUARTOS DE FINAL');
    expect(getLivePlayoffStageLabel({ fase_playoff: 'semifinal', round: 'Semifinales - Llave 1' })).toBe('SEMIFINAL');
    expect(getLivePlayoffStageLabel({ fase_playoff: 'tercer_puesto', round: '3er y 4to Puesto' })).toBe('3ER Y 4TO PUESTO');
    expect(getLivePlayoffStageLabel({ fase_playoff: 'final', round: 'Final' })).toBe('FINAL');
    expect(getLivePlayoffStageLabel({ fase_playoff: null, round: 'Fecha 5' })).toBeNull();
  });

  it('calcula los equipos elegibles de la tabla para reemplazar a un clasificado sin duplicar rivales ni otras llaves', () => {
    const tabla = [
      { id: 't1', name: 'Club 1', pts: 24 },
      { id: 't2', name: 'Club 2', pts: 21 },
      { id: 't3', name: 'Club 3', pts: 18 },
      { id: 't4', name: 'Club 4', pts: 15 },
      { id: 't5', name: 'Club 5', pts: 12 },
      { id: 't6', name: 'Club 6', pts: 9 },
    ];

    const sf1: PlayoffMatchNode = {
      id: 'sf1',
      tournament_id: 'torneo-1',
      category_id: 'cat-1',
      round: 'Semifinales - Llave 1',
      es_playoff: true,
      fase_playoff: 'semifinal',
      ronda_playoff_numero: 3,
      orden_llave: 1,
      siguiente_partido_ganador_id: 'fin',
      slot_siguiente_ganador: 'local',
      siguiente_partido_perdedor_id: null,
      slot_siguiente_perdedor: null,
      cantidad_sets: 3,
      es_bye: false,
      seed_local: 1,
      seed_visitante: 4,
      home_team_id: 't1',
      away_team_id: 't4',
      status: 'borrador',
      scheduled_time: null,
      court_name: null,
      home_score: 0,
      away_score: 0,
    };

    const sf2: PlayoffMatchNode = {
      ...sf1,
      id: 'sf2',
      round: 'Semifinales - Llave 2',
      orden_llave: 2,
      slot_siguiente_ganador: 'visitante',
      seed_local: 2,
      seed_visitante: 3,
      home_team_id: 't2',
      away_team_id: 't3',
    };

    const opts = getEligibleReplacementTeams({
      tablaGeneral: tabla,
      allPlayoffMatches: [sf1, sf2],
      targetMatch: sf2,
      slot: 'visitante',
      currentHomeTeamId: 't2',
      currentAwayTeamId: 't3',
    });

    // t1 y t4 están en sf1 (otra llave de la misma ronda)
    expect(opts.find((o) => o.id === 't1')?.isInOtherMatchSameRound).toBe(true);
    expect(opts.find((o) => o.id === 't4')?.isInOtherMatchSameRound).toBe(true);
    // t2 es el rival actual en sf2
    expect(opts.find((o) => o.id === 't2')?.isOpponent).toBe(true);
    // t3 es el equipo actual del slot visitante
    expect(opts.find((o) => o.id === 't3')?.isCurrentSlotTeam).toBe(true);
    // t5 y t6 (siguientes en la tabla) están 100% libres con sus seeds #5 y #6
    const t5 = opts.find((o) => o.id === 't5')!;
    expect(t5.seed).toBe(5);
    expect(t5.isOpponent).toBe(false);
    expect(t5.isInOtherMatchSameRound).toBe(false);
    const t6 = opts.find((o) => o.id === 't6')!;
    expect(t6.seed).toBe(6);
    expect(t6.isOpponent).toBe(false);
    expect(t6.isInOtherMatchSameRound).toBe(false);
  });
});
