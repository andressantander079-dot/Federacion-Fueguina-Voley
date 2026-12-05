'use client';

import React, { useMemo } from 'react';
import { Trophy, Medal } from 'lucide-react';
import {
  PHASE_LABELS,
  PHASE_ROUND_NUMBER,
  PlayoffMatchNode,
  PlayoffPhase,
  PlayoffSlot,
  getInitialPlayoffPhase,
} from '@/lib/playoffBracket';
import BracketMatchCard, { SelectedSwapSlot } from './BracketMatchCard';

interface BracketTreeProps {
  matches: PlayoffMatchNode[];
  mode: 'admin' | 'public';
  selectedSwap?: SelectedSwapSlot | null;
  isBusy?: boolean;
  onSelectSwapSlot?: (match: PlayoffMatchNode, slot: PlayoffSlot) => void;
  onDropSwapSlot?: (
    sourceMatchId: string,
    sourceSlot: PlayoffSlot,
    targetMatch: PlayoffMatchNode,
    targetSlot: PlayoffSlot
  ) => void;
  onEditMatch?: (match: PlayoffMatchNode) => void;
  onConfirmMatch?: (match: PlayoffMatchNode) => void;
  onRevertToDraft?: (match: PlayoffMatchNode) => void;
  onEnableThirdPlace?: (match: PlayoffMatchNode) => void;
  onDiscardThirdPlace?: (match: PlayoffMatchNode) => void;
  onOpenMatchDetails?: (matchId: string) => void;
}

interface RoundColumn {
  phase: PlayoffPhase;
  roundNumber: number;
  label: string;
  matches: PlayoffMatchNode[];
}

export default function BracketTree({
  matches,
  mode,
  selectedSwap,
  isBusy,
  onSelectSwapSlot,
  onDropSwapSlot,
  onEditMatch,
  onConfirmMatch,
  onRevertToDraft,
  onEnableThirdPlace,
  onDiscardThirdPlace,
  onOpenMatchDetails,
}: BracketTreeProps) {
  const isAdmin = mode === 'admin';

  const { columns, thirdPlaceMatch, matchById, initialPhase, champion } = useMemo(() => {
    const byId = new Map<string, PlayoffMatchNode>();
    matches.forEach((m) => byId.set(m.id, m));

    const third = matches.find((m) => m.fase_playoff === 'tercer_puesto') || null;
    const mainMatches = matches.filter((m) => m.fase_playoff !== 'tercer_puesto');

    // Agrupar por fase principal (octavos -> cuartos -> semifinal -> final)
    const phaseOrder: PlayoffPhase[] = ['octavos', 'cuartos', 'semifinal', 'final'];
    const cols: RoundColumn[] = [];

    for (const phase of phaseOrder) {
      const phaseMatches = mainMatches
        .filter((m) => m.fase_playoff === phase)
        .sort((a, b) => (a.orden_llave ?? 99) - (b.orden_llave ?? 99));

      if (phaseMatches.length > 0) {
        cols.push({
          phase,
          roundNumber: PHASE_ROUND_NUMBER[phase],
          label: PHASE_LABELS[phase],
          matches: phaseMatches,
        });
      }
    }

    // Detectar campeón si la Final ya finalizó
    const finalMatch = cols.find((c) => c.phase === 'final')?.matches[0];
    let champ: { name: string; shield_url?: string | null; seed?: number | null; score: string } | null = null;
    if (finalMatch && (finalMatch.status === 'finalizado' || finalMatch.status === 'finished')) {
      const hs = finalMatch.home_score ?? 0;
      const as = finalMatch.away_score ?? 0;
      if (hs !== as) {
        const winner = hs > as ? finalMatch.home_team : finalMatch.away_team;
        const winnerSeed = hs > as ? finalMatch.seed_local : finalMatch.seed_visitante;
        if (winner) {
          champ = {
            name: winner.name,
            shield_url: winner.shield_url,
            seed: winnerSeed,
            score: `${Math.max(hs, as)} - ${Math.min(hs, as)}`,
          };
        }
      }
    }

    return {
      columns: cols,
      thirdPlaceMatch: third,
      matchById: byId,
      initialPhase: getInitialPlayoffPhase(matches),
      champion: champ,
    };
  }, [matches]);

  if (columns.length === 0) {
    return null;
  }

  return (
    <div className="space-y-6">
      {/* BANNER CAMPEÓN */}
      {champion && (
        <div className="bg-gradient-to-r from-amber-500/20 via-yellow-500/25 to-amber-500/20 border-2 border-amber-500/50 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl shadow-amber-950/20">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-yellow-400 to-amber-600 flex items-center justify-center text-zinc-950 shadow-lg shrink-0">
              <Trophy size={28} />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-amber-500 dark:text-amber-400 block">
                Campeón del Torneo
              </span>
              <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                {champion.shield_url && (
                  <img src={champion.shield_url} alt={champion.name} className="w-7 h-7 object-contain" />
                )}
                {champion.name}
              </h3>
            </div>
          </div>
          <div className="px-4 py-2 rounded-xl bg-zinc-900/90 border border-amber-500/40 font-mono font-black text-amber-400 text-lg">
            Final {champion.score}
          </div>
        </div>
      )}

      {/* INDICADOR DE DESLIZAMIENTO SOLO EN MÓVIL */}
      {columns.length > 0 && (
        <div className="flex md:hidden items-center justify-between text-[11px] font-bold text-slate-500 dark:text-zinc-400 px-1">
          <span>
            Rondas: {[...columns.map((c) => c.label.split(' ')[0]), 'Campeón'].join(' → ')}
          </span>
          <span className="text-tdf-orange">Deslizá →</span>
        </div>
      )}

      {/* ÁRBOL DE ELIMINACIÓN DIRECTA (IZQUIERDA -> DERECHA CON SCROLL SNAP EN MÓVIL) */}
      <div className="overflow-x-auto pb-4 -mx-2 px-2 snap-x snap-mandatory md:snap-none">
        <div className="inline-flex items-stretch min-w-full gap-0">
          {columns.map((col, colIdx) => {
            const isLastCol = colIdx === columns.length - 1;
            const isFinalCol = col.phase === 'final';
            const isInitial = col.phase === initialPhase;
            const confirmedCount = col.matches.filter(
              (m) => !m.es_bye && ['programado', 'en_curso', 'live', 'finalizado', 'finished', 'suspendido'].includes(m.status)
            ).length;
            const playableCount = col.matches.filter((m) => !m.es_bye).length;

            return (
              <div key={col.phase} className="flex flex-col shrink-0 snap-start">
                {/* CABECERA DE RONDA */}
                <div className="mb-4 pr-8">
                  <div
                    className={`rounded-xl px-4 py-2.5 border flex items-center justify-between gap-3 ${
                      isFinalCol
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                        : isAdmin
                        ? 'bg-zinc-900/90 border-zinc-800 text-zinc-200'
                        : 'bg-slate-100 dark:bg-zinc-900/90 border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-200'
                    }`}
                  >
                    <span className="text-xs font-black uppercase tracking-wider">{col.label}</span>
                    <span className="text-[10px] font-mono font-bold opacity-75">
                      {isAdmin ? `${confirmedCount}/${playableCount} conf.` : `${col.matches.length} ${col.matches.length === 1 ? 'cruce' : 'cruces'}`}
                    </span>
                  </div>
                </div>

                {/* COLUMNA DE NODOS + CONECTORES */}
                <div className="flex-1 flex flex-col justify-around gap-5">
                  {col.matches.map((match, matchIdx) => {
                    const nextMatch = match.siguiente_partido_ganador_id
                      ? matchById.get(match.siguiente_partido_ganador_id)
                      : null;
                    const isTopOfPair = matchIdx % 2 === 0;
                    const showBracketConnector = !isLastCol && Boolean(match.siguiente_partido_ganador_id);

                    return (
                      <div key={match.id} className="relative flex items-center flex-1 py-1.5">
                        {/* CONECTOR DE ENTRADA DESDE RONDA ANTERIOR */}
                        {colIdx > 0 && (
                          <div className="w-5 h-px bg-slate-300 dark:bg-zinc-700 shrink-0" />
                        )}

                        {/* TARJETA DEL PARTIDO */}
                        <BracketMatchCard
                          match={match}
                          mode={mode}
                          isInitialRound={isInitial}
                          nextMatchStatus={nextMatch?.status ?? null}
                          selectedSwap={selectedSwap}
                          isBusy={isBusy}
                          onSelectSwapSlot={onSelectSwapSlot}
                          onDropSwapSlot={onDropSwapSlot}
                          onEditMatch={onEditMatch}
                          onConfirmMatch={onConfirmMatch}
                          onRevertToDraft={onRevertToDraft}
                          onEnableThirdPlace={onEnableThirdPlace}
                          onDiscardThirdPlace={onDiscardThirdPlace}
                          onOpenMatchDetails={onOpenMatchDetails}
                        />

                        {/* CONECTOR DE SALIDA HACIA RONDA SIGUIENTE */}
                        {showBracketConnector && (
                          <div className="relative w-7 self-stretch shrink-0">
                            {/* Línea horizontal saliendo del centro de la tarjeta */}
                            <div className="absolute left-0 top-1/2 w-full h-px bg-slate-300 dark:bg-zinc-700" />
                            {/* Brazo vertical que une el par (arriba baja, abajo sube) */}
                            <div
                              className={`absolute right-0 w-px bg-slate-300 dark:bg-zinc-700 ${
                                isTopOfPair ? 'top-1/2 bottom-0' : 'top-0 bottom-1/2'
                              }`}
                            />
                          </div>
                        )}

                        {/* CONECTOR DORADO DESDE LA FINAL HACIA EL CUADRO DE CAMPEÓN */}
                        {isFinalCol && (
                          <div className="w-7 h-0.5 bg-gradient-to-r from-amber-500/60 to-amber-400 shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* COLUMNA FINAL DEL ÁRBOL: CUADRO EXCLUSIVO DEL EQUIPO CAMPEÓN */}
          {columns.some((c) => c.phase === 'final') && (
            <div className="flex flex-col shrink-0 snap-start">
              <div className="mb-4">
                <div className="rounded-xl px-4 py-2.5 border bg-gradient-to-r from-amber-500/20 to-yellow-500/15 border-amber-500/40 text-amber-500 dark:text-amber-300 flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-wider flex items-center gap-1.5">
                    <Trophy size={13} /> Campeón
                  </span>
                  <span className="text-[10px] font-mono font-bold opacity-80">
                    {champion ? 'Definido' : 'Final'}
                  </span>
                </div>
              </div>

              <div className="flex-1 flex flex-col justify-center py-1.5">
                <div
                  className={`w-[240px] sm:w-[260px] rounded-2xl border backdrop-blur-md overflow-hidden transition-all ${
                    champion
                      ? isAdmin
                        ? 'bg-gradient-to-b from-amber-500/20 via-zinc-900/95 to-zinc-950 border-amber-400/70 shadow-[0_0_35px_rgba(245,158,11,0.22)]'
                        : 'bg-gradient-to-b from-amber-50 via-white to-amber-50/60 dark:from-amber-500/20 dark:via-zinc-900/95 dark:to-zinc-950 border-amber-400/80 shadow-lg shadow-amber-500/15'
                      : isAdmin
                      ? 'bg-zinc-900/60 border-dashed border-amber-500/35'
                      : 'bg-slate-50/80 dark:bg-zinc-900/60 border-dashed border-amber-500/40'
                  }`}
                >
                  <div className="px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex items-center justify-center gap-1.5">
                    <Trophy size={13} className="text-amber-400" />
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-500 dark:text-amber-300">
                      {champion ? 'Campeón Oficial' : 'Campeón del Torneo'}
                    </span>
                  </div>

                  <div className="p-5 flex flex-col items-center text-center gap-3">
                    {champion ? (
                      <>
                        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-400/25 to-yellow-600/20 border-2 border-amber-400/60 flex items-center justify-center p-2 shadow-inner">
                          {champion.shield_url ? (
                            <img
                              src={champion.shield_url}
                              alt={champion.name}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <Trophy size={28} className="text-amber-400" />
                          )}
                        </div>
                        <div className="space-y-1 min-w-0 w-full">
                          {champion.seed && (
                            <span className="inline-block text-[10px] font-mono font-black px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">
                              Seed #{champion.seed}
                            </span>
                          )}
                          <h4
                            className={`text-base font-black leading-tight break-words ${
                              isAdmin ? 'text-white' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {champion.name}
                          </h4>
                          <span className="inline-block mt-1 text-[11px] font-mono font-black px-2.5 py-0.5 rounded-lg bg-zinc-950/80 text-amber-400 border border-amber-500/30">
                            Final {champion.score}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-dashed border-amber-500/30 flex items-center justify-center text-amber-500/50">
                          <Trophy size={26} />
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-xs font-bold text-slate-500 dark:text-zinc-400 block">
                            Por definir
                          </span>
                          <span className="text-[10px] text-slate-400 dark:text-zinc-500 block">
                            Ganador de la Final
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SECCIÓN DEDICADA: PARTIDO POR 3ER Y 4TO PUESTO */}
      {thirdPlaceMatch && (isAdmin || !['sugerido', 'cancelado'].includes(thirdPlaceMatch.status)) && (
        <div
          className={`max-w-3xl rounded-3xl border p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 relative overflow-hidden ${
            isAdmin
              ? 'bg-gradient-to-br from-zinc-900/95 via-zinc-900/80 to-amber-950/20 border-zinc-800 shadow-xl shadow-black/30'
              : 'bg-gradient-to-br from-white to-amber-50/40 dark:from-zinc-900/95 dark:to-amber-950/20 border-slate-200 dark:border-zinc-800 shadow-sm'
          }`}
        >
          <div className="space-y-2.5 max-w-sm">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-500 dark:text-amber-400 text-[10px] font-black uppercase tracking-widest">
              <Medal size={13} /> Definición de Podio
            </div>
            <h4
              className={`text-lg font-black tracking-tight ${
                isAdmin ? 'text-white' : 'text-slate-900 dark:text-white'
              }`}
            >
              Partido por el 3er y 4to Puesto
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
              {thirdPlaceMatch.status === 'sugerido'
                ? 'Se encuentra oculto al público y listo para recibir automáticamente a los perdedores de Semifinales. Habilitalo si se disputa o descartalo.'
                : thirdPlaceMatch.status === 'cancelado'
                ? 'Partido descartado por administración. Podés reactivarlo en cualquier momento.'
                : 'Enfrentamiento entre los perdedores de ambas Semifinales por el tercer lugar del podio.'}
            </p>
          </div>

          <div className="shrink-0">
            <BracketMatchCard
              match={thirdPlaceMatch}
              mode={mode}
              isInitialRound={false}
              isBusy={isBusy}
              onEditMatch={onEditMatch}
              onConfirmMatch={onConfirmMatch}
              onRevertToDraft={onRevertToDraft}
              onEnableThirdPlace={onEnableThirdPlace}
              onDiscardThirdPlace={onDiscardThirdPlace}
              onOpenMatchDetails={onOpenMatchDetails}
            />
          </div>
        </div>
      )}
    </div>
  );
}
