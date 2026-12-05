'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  Lock,
  MapPin,
  Medal,
  Radio,
  RotateCcw,
  Trophy,
  XCircle,
} from 'lucide-react';
import { PlayoffMatchNode, PlayoffSlot } from '@/lib/playoffBracket';
import { formatArgentinaDateLiteral, formatArgentinaTimeLiteral } from '@/lib/dateUtils';

export interface SelectedSwapSlot {
  matchId: string;
  slot: PlayoffSlot;
  teamName: string;
}

interface BracketMatchCardProps {
  match: PlayoffMatchNode;
  mode: 'admin' | 'public';
  isInitialRound: boolean;
  nextMatchStatus?: string | null;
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

function TeamAvatar({ url, name, isBye }: { url?: string | null; name: string; isBye?: boolean }) {
  if (isBye) {
    return (
      <div className="w-6 h-6 rounded-full bg-zinc-800/80 border border-dashed border-zinc-700 flex items-center justify-center text-[9px] font-black text-zinc-500 shrink-0">
        —
      </div>
    );
  }
  if (url) {
    return (
      <img
        src={url}
        alt={name}
        className="w-6 h-6 rounded-full object-contain bg-white/10 p-0.5 shrink-0 border border-white/10"
      />
    );
  }
  return (
    <div className="w-6 h-6 rounded-full bg-zinc-800 dark:bg-zinc-800 border border-zinc-700 flex items-center justify-center text-[10px] font-black text-zinc-300 shrink-0">
      {name.slice(0, 2).toUpperCase()}
    </div>
  );
}

export default function BracketMatchCard({
  match,
  mode,
  isInitialRound,
  nextMatchStatus,
  selectedSwap,
  isBusy = false,
  onSelectSwapSlot,
  onDropSwapSlot,
  onEditMatch,
  onConfirmMatch,
  onRevertToDraft,
  onEnableThirdPlace,
  onDiscardThirdPlace,
  onOpenMatchDetails,
}: BracketMatchCardProps) {
  const isAdmin = mode === 'admin';
  const isFinal = match.fase_playoff === 'final';
  const isThirdPlace = match.fase_playoff === 'tercer_puesto';
  const isBye = match.es_bye || match.status === 'bye';
  const isSuggested = match.status === 'sugerido';
  const isCanceled = match.status === 'cancelado';
  const isDraft = match.status === 'borrador';
  const isConfirmed = match.status === 'programado';
  const isLive = match.status === 'en_curso' || match.status === 'live';
  const isSuspended = match.status === 'suspendido';
  const isFinished = match.status === 'finalizado' || match.status === 'finished';

  const canSwap =
    isAdmin &&
    isInitialRound &&
    !isThirdPlace &&
    (isDraft || (isBye && (!nextMatchStatus || nextMatchStatus === 'borrador')));

  const canRevertToDraft =
    isAdmin &&
    isConfirmed &&
    (!match.sheet_status || match.sheet_status === 'pending');

  const homeScore = match.home_score ?? 0;
  const awayScore = match.away_score ?? 0;
  const homeWon = isFinished && homeScore > awayScore;
  const awayWon = isFinished && awayScore > homeScore;

  const hasBothTeams = Boolean(match.home_team_id && match.away_team_id);
  const hasLogistics = Boolean(match.scheduled_time && match.court_name && match.court_name.trim() !== '');

  const getStatusBadge = () => {
    if (isBye) {
      return (
        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
          BYE
        </span>
      );
    }
    if (isSuggested) {
      return (
        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
          Sugerido
        </span>
      );
    }
    if (isCanceled) {
      return (
        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-500 border border-zinc-700">
          Descartado
        </span>
      );
    }
    if (isLive) {
      return (
        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-500/20 text-red-400 border border-red-500/40 flex items-center gap-1 animate-pulse">
          <Radio size={10} /> En Vivo
        </span>
      );
    }
    if (isFinished) {
      return (
        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
          Finalizado
        </span>
      );
    }
    if (isSuspended) {
      return (
        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30">
          Suspendido
        </span>
      );
    }
    if (isConfirmed) {
      return (
        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/30">
          Confirmado
        </span>
      );
    }
    return isAdmin ? (
      <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-400 border border-orange-500/30">
        Borrador
      </span>
    ) : (
      <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-200 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 border border-slate-300 dark:border-zinc-700">
        Por definir
      </span>
    );
  };

  const renderTeamRow = (slot: PlayoffSlot) => {
    const isLocal = slot === 'local';
    const teamId = isLocal ? match.home_team_id : match.away_team_id;
    const team = isLocal ? match.home_team : match.away_team;
    const seed = isLocal ? match.seed_local : match.seed_visitante;
    const score = isLocal ? homeScore : awayScore;
    const isWinner = isLocal ? homeWon : awayWon;
    const isLoser = isFinished && !isWinner && homeScore !== awayScore;

    const isByeEmptySlot = isBye && !teamId;
    const displayName = team?.name
      ? team.name
      : isByeEmptySlot
      ? 'PASE DIRECTO (BYE)'
      : isThirdPlace
      ? `Perdedor Semifinal ${isLocal ? '1' : '2'}`
      : 'Por definir';

    const isSelected = selectedSwap?.matchId === match.id && selectedSwap?.slot === slot;
    const isSwapTarget = Boolean(selectedSwap) && canSwap && !isSelected;

    const handleDragStart = (e: React.DragEvent) => {
      if (!canSwap) return;
      e.dataTransfer.setData('application/json', JSON.stringify({ matchId: match.id, slot }));
      e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e: React.DragEvent) => {
      if (!canSwap) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    };

    const handleDrop = (e: React.DragEvent) => {
      if (!canSwap || !onDropSwapSlot) return;
      e.preventDefault();
      try {
        const payload = JSON.parse(e.dataTransfer.getData('application/json'));
        if (payload?.matchId && payload?.slot) {
          onDropSwapSlot(payload.matchId, payload.slot, match, slot);
        }
      } catch {
        // Ignorar drops inválidos
      }
    };

    return (
      <div
        draggable={canSwap && !isBusy}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onClick={() => {
          if (canSwap && !isBusy && onSelectSwapSlot) {
            onSelectSwapSlot(match, slot);
          }
        }}
        title={
          canSwap
            ? 'Arrastrá o hacé click para intercambiar este equipo con otro slot en borrador'
            : isAdmin && isInitialRound && !isThirdPlace
            ? 'Partido confirmado: volvelo a borrador para reordenar equipos'
            : undefined
        }
        className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-all select-none ${
          isLocal ? 'border-b border-slate-200/70 dark:border-zinc-800/80' : ''
        } ${
          isSelected
            ? 'bg-tdf-blue/25 ring-2 ring-inset ring-tdf-blue'
            : isSwapTarget
            ? 'hover:bg-tdf-orange/15 cursor-pointer ring-1 ring-inset ring-tdf-orange/30'
            : canSwap
            ? 'hover:bg-zinc-800/70 cursor-grab active:cursor-grabbing'
            : ''
        } ${isWinner ? 'bg-amber-500/10' : ''} ${isLoser ? 'opacity-60' : ''}`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {seed ? (
            <span
              className={`text-[10px] font-mono font-black w-5 text-center rounded px-1 py-0.5 shrink-0 ${
                seed <= 2
                  ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                  : 'bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
              }`}
            >
              #{seed}
            </span>
          ) : (
            <span className="w-5 text-center text-[10px] font-mono text-zinc-600 shrink-0">•</span>
          )}

          <TeamAvatar url={team?.shield_url} name={displayName} isBye={!teamId} />

          <span
            className={`text-xs font-bold truncate ${
              !teamId
                ? isByeEmptySlot
                  ? 'text-indigo-400/80 italic font-semibold'
                  : 'text-slate-400 dark:text-zinc-500 italic font-medium'
                : isWinner
                ? 'text-slate-900 dark:text-amber-300 font-black'
                : isAdmin
                ? 'text-white'
                : 'text-slate-800 dark:text-white'
            }`}
          >
            {displayName}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canSwap && (
            <ArrowLeftRight
              size={12}
              className={isSelected ? 'text-tdf-blue' : 'text-zinc-500 hover:text-zinc-300'}
            />
          )}
          {!canSwap && isAdmin && isInitialRound && !isThirdPlace && !isBye && (
            <Lock size={11} className="text-zinc-600" />
          )}
          {(isFinished || isLive || isSuspended) && !isBye && (
            <span
              className={`min-w-[22px] text-center font-mono text-xs font-black px-1.5 py-0.5 rounded ${
                isWinner
                  ? 'bg-amber-500 text-zinc-950'
                  : isLive
                  ? 'bg-red-500/20 text-red-400'
                  : 'bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
              }`}
            >
              {score}
            </span>
          )}
          {isBye && teamId && (
            <span className="text-[9px] font-black uppercase text-indigo-300 bg-indigo-500/15 px-1.5 py-0.5 rounded">
              Avanza
            </span>
          )}
        </div>
      </div>
    );
  };

  // Tarjeta compacta si el 3er puesto fue descartado en Admin
  if (isAdmin && isThirdPlace && isCanceled) {
    return (
      <div className="w-[270px] sm:w-[290px] rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 p-4 flex items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-black uppercase tracking-widest text-zinc-500 block">
            3er y 4to Puesto
          </span>
          <span className="text-xs text-zinc-400">Descartado para este torneo</span>
        </div>
        {onEnableThirdPlace && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onEnableThirdPlace(match)}
            className="text-[11px] font-bold px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition shrink-0"
          >
            Reactivar
          </button>
        )}
      </div>
    );
  }

  const cardBaseClasses = isAdmin
    ? isFinal
      ? 'bg-gradient-to-b from-zinc-900/95 via-zinc-900/90 to-amber-950/20 border-amber-500/40 shadow-[0_0_30px_rgba(245,158,11,0.08)]'
      : isSuggested
      ? 'bg-zinc-900/60 border-dashed border-amber-500/40'
      : isConfirmed
      ? 'bg-zinc-900/90 border-blue-500/35 shadow-lg shadow-blue-950/20'
      : isLive
      ? 'bg-zinc-900/95 border-red-500/50 shadow-lg shadow-red-950/25'
      : isFinished
      ? 'bg-zinc-900/90 border-emerald-500/30'
      : isBye
      ? 'bg-zinc-900/60 border-indigo-500/25'
      : 'bg-zinc-900/80 border-zinc-800'
    : isFinal
    ? 'bg-white dark:bg-zinc-900/95 border-amber-400/60 dark:border-amber-500/40 shadow-md shadow-amber-500/10'
    : isLive
    ? 'bg-white dark:bg-zinc-900 border-red-500/60 shadow-md shadow-red-500/10'
    : 'bg-white dark:bg-zinc-900/90 border-slate-200 dark:border-zinc-800 shadow-sm';

  const cardClickableInPublic = !isAdmin && isFinished && Boolean(onOpenMatchDetails);

  return (
    <div
      onClick={() => {
        if (cardClickableInPublic && onOpenMatchDetails) {
          onOpenMatchDetails(match.id);
        }
      }}
      className={`w-[270px] sm:w-[290px] rounded-2xl border backdrop-blur-md overflow-hidden transition-all ${cardBaseClasses} ${
        cardClickableInPublic ? 'cursor-pointer hover:border-tdf-orange/60 hover:scale-[1.01]' : ''
      }`}
    >
      {/* HEADER */}
      <div
        className={`px-3 py-2 flex items-center justify-between gap-2 border-b ${
          isAdmin
            ? 'bg-zinc-950/60 border-zinc-800/80'
            : 'bg-slate-50 dark:bg-zinc-950/60 border-slate-200/80 dark:border-zinc-800/80'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isFinal && <Trophy size={13} className="text-amber-400 shrink-0" />}
          {isThirdPlace && <Medal size={13} className="text-amber-500 shrink-0" />}
          <span
            className={`text-[10px] font-black uppercase tracking-wider truncate ${
              isFinal
                ? 'text-amber-500 dark:text-amber-400'
                : isAdmin
                ? 'text-zinc-300'
                : 'text-slate-600 dark:text-zinc-300'
            }`}
          >
            {match.round || (isFinal ? 'Final' : isThirdPlace ? '3er y 4to Puesto' : `Llave ${match.orden_llave || ''}`)}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {match.cantidad_sets && !isBye && (isAdmin || !isDraft) && (
            <span className="text-[9px] font-mono font-black px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30">
              {match.cantidad_sets} SETS
            </span>
          )}
          {getStatusBadge()}
        </div>
      </div>

      {/* TEAM SLOTS */}
      <div>
        {renderTeamRow('local')}
        {renderTeamRow('visitante')}
      </div>

      {/* LOGISTICS BAR */}
      {!isBye && (
        <div
          className={`px-3 py-2 border-t text-[11px] flex items-center justify-between gap-2 ${
            isAdmin
              ? 'bg-zinc-950/40 border-zinc-800/80 text-zinc-400'
              : 'bg-slate-50/80 dark:bg-zinc-950/40 border-slate-200/70 dark:border-zinc-800/80 text-slate-500 dark:text-zinc-400'
          }`}
        >
          {hasLogistics ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <div className="flex items-center gap-1 truncate">
                <Calendar size={11} className="text-tdf-orange shrink-0" />
                <span className="truncate font-semibold">
                  {formatArgentinaDateLiteral(match.scheduled_time!).split(',').slice(0, 2).join(',')} ·{' '}
                  {formatArgentinaTimeLiteral(match.scheduled_time!)} hs
                </span>
              </div>
              <div className="flex items-center gap-1 truncate text-[10px] opacity-80">
                <MapPin size={10} className="shrink-0" />
                <span className="truncate">{match.court_name}</span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[10px] italic text-zinc-500">
              <Clock size={11} />
              <span>
                {isSuggested
                  ? 'Oculto al público (opcional)'
                  : isAdmin
                  ? 'Sin fecha/cancha asignada'
                  : 'Horario y sede a confirmar'}
              </span>
            </div>
          )}

          {!isAdmin && isLive && (
            <Link
              href={`/vivo/${match.id}`}
              onClick={(e) => e.stopPropagation()}
              className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[10px] font-black uppercase tracking-wider shrink-0 transition"
            >
              Ver Vivo
            </Link>
          )}
          {!isAdmin && isFinished && (
            <span className="text-[10px] font-bold text-tdf-orange shrink-0">Ver detalle →</span>
          )}
        </div>
      )}

      {/* ADMIN ACTION FOOTER */}
      {isAdmin && !isBye && !isFinished && !isLive && (
        <div className="px-3 py-2 bg-zinc-950/70 border-t border-zinc-800/80 flex items-center gap-2">
          {isSuggested && isThirdPlace ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onEnableThirdPlace?.(match)}
                className="flex-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-black flex items-center justify-center gap-1.5 shadow-sm shadow-amber-950/30 transition disabled:opacity-50"
              >
                Habilitar 3er Puesto
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onDiscardThirdPlace?.(match)}
                className="py-2 px-3 rounded-xl bg-zinc-900 hover:bg-red-500/15 border border-zinc-800 hover:border-red-500/40 text-zinc-400 hover:text-red-400 text-[11px] font-bold flex items-center justify-center gap-1 transition disabled:opacity-50"
                title="Descartar partido por 3er puesto"
              >
                <XCircle size={12} /> Descartar
              </button>
            </>
          ) : isDraft ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onEditMatch?.(match)}
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
              >
                <Edit3 size={12} /> Editar
              </button>
              <button
                type="button"
                disabled={isBusy || !hasBothTeams}
                onClick={() => (hasLogistics ? onConfirmMatch?.(match) : onEditMatch?.(match))}
                title={
                  !hasBothTeams
                    ? 'Esperando que se definan ambos equipos'
                    : hasLogistics
                    ? 'Confirmar partido y habilitar para Designaciones de Árbitros'
                    : 'Completar fecha, cancha y sets para confirmar'
                }
                className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-black flex items-center justify-center gap-1.5 transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  hasBothTeams && hasLogistics
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-950/50'
                    : 'bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-blue-300'
                }`}
              >
                <CheckCircle2 size={12} /> {hasLogistics ? 'Confirmar' : 'Programar'}
              </button>
            </>
          ) : isConfirmed ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onEditMatch?.(match)}
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
              >
                <Edit3 size={12} /> Editar
              </button>
              {canRevertToDraft && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onRevertToDraft?.(match)}
                  title="Volver a borrador (oculta de Designaciones y permite reordenar equipos)"
                  className="py-1.5 px-2.5 rounded-lg bg-zinc-900 hover:bg-orange-500/15 border border-zinc-800 hover:border-orange-500/30 text-zinc-400 hover:text-orange-400 text-[11px] font-bold flex items-center justify-center gap-1 transition disabled:opacity-50"
                >
                  <RotateCcw size={11} /> Borrador
                </button>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
