'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { translateSupabaseError } from '@/lib/supabaseErrorTranslator';
import {
  AbsoluteTieException,
  calculateStandings,
  TeamStats,
} from '@/lib/tiebreakerEngine';
import {
  buildPlayoffBracketPlan,
  hasStartedPlayoffMatches,
  PLAYOFF_PHASE_OPTIONS,
  PlayoffInitialPhase,
  PlayoffMatchNode,
  PlayoffSlot,
} from '@/lib/playoffBracket';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CheckCircle2,
  Cpu,
  Info,
  LogIn,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import BracketTree from './BracketTree';
import { SelectedSwapSlot } from './BracketMatchCard';
import PlayoffMatchEditModal, { VenueOption } from './PlayoffMatchEditModal';
import PlayoffResetModal from './PlayoffResetModal';

interface PlayoffBracketManagerProps {
  tournamentId: string;
  categoryId: string | null;
  defaultBestOfSets?: number;
  tablaGeneral: any[];
  regularMatches: any[];
  playoffMatches: PlayoffMatchNode[];
  onRefresh: () => void;
}

export default function PlayoffBracketManager({
  tournamentId,
  categoryId,
  defaultBestOfSets = 3,
  tablaGeneral,
  regularMatches,
  playoffMatches,
  onRefresh,
}: PlayoffBracketManagerProps) {
  const supabase = createClient();
  const router = useRouter();

  // Selector inteligente de fase inicial según la cantidad de equipos
  const suggestedInitialPhase: PlayoffInitialPhase = useMemo(() => {
    const count = tablaGeneral.length;
    if (count >= 9) return 'octavos';
    if (count >= 5) return 'cuartos';
    if (count >= 3) return 'semifinal';
    return 'final';
  }, [tablaGeneral.length]);

  const [selectedPhase, setSelectedPhase] = useState<PlayoffInitialPhase>(suggestedInitialPhase);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [isAuthErrorBanner, setIsAuthErrorBanner] = useState(false);
  const [successBanner, setSuccessBanner] = useState('');

  // Resolución manual de Empate Absoluto
  const [manualTieState, setManualTieState] = useState<{
    tiedTeams: TeamStats[];
    allStats: TeamStats[];
  } | null>(null);

  // Swap interactivo (2-click + drag&drop)
  const [selectedSwap, setSelectedSwap] = useState<SelectedSwapSlot | null>(null);

  // Modales
  const [editingMatch, setEditingMatch] = useState<PlayoffMatchNode | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  // Sugerencias de canchas (venues + gimnasios históricos reales de matches)
  const [courtSuggestions, setCourtSuggestions] = useState<VenueOption[]>([]);

  useEffect(() => {
    // Actualizar fase sugerida si el usuario aún no generó llaves y cambió el conteo
    if (playoffMatches.length === 0) {
      setSelectedPhase(suggestedInitialPhase);
    }
  }, [suggestedInitialPhase, playoffMatches.length]);

  useEffect(() => {
    let active = true;
    async function loadCourtSuggestions() {
      const [{ data: venuesData }, { data: recentCourts }] = await Promise.all([
        supabase.from('venues').select('id, name').order('name'),
        supabase
          .from('matches')
          .select('court_name')
          .not('court_name', 'is', null)
          .limit(300),
      ]);

      if (!active) return;

      const map = new Map<string, VenueOption>();
      (venuesData || []).forEach((v: any) => {
        if (v?.name) {
          map.set(v.name.trim().toLowerCase(), { id: v.id, name: v.name.trim() });
        }
      });

      const freq = new Map<string, { label: string; count: number }>();
      (recentCourts || []).forEach((r: any) => {
        const raw = typeof r.court_name === 'string' ? r.court_name.trim() : '';
        if (!raw || raw.toLowerCase() === 'sede a confirmar') return;
        const key = raw.toLowerCase();
        const prev = freq.get(key);
        if (prev) {
          prev.count++;
        } else {
          freq.set(key, { label: raw, count: 1 });
        }
      });

      Array.from(freq.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .forEach(([key, val]) => {
          if (!map.has(key)) {
            map.set(key, { name: val.label });
          }
        });

      setCourtSuggestions(Array.from(map.values()));
    }
    loadCourtSuggestions();
    return () => {
      active = false;
    };
  }, [supabase]);

  const hasBracket = playoffMatches.length > 0;
  const isResetBlocked = useMemo(() => hasStartedPlayoffMatches(playoffMatches), [playoffMatches]);
  const isLegacyIncompleteBracket = useMemo(
    () => hasBracket && !playoffMatches.some((m) => m.fase_playoff === 'final'),
    [hasBracket, playoffMatches]
  );

  const selectedPhaseOption = useMemo(
    () => PLAYOFF_PHASE_OPTIONS.find((o) => o.phase === selectedPhase) || PLAYOFF_PHASE_OPTIONS[2],
    [selectedPhase]
  );

  const previewByeCount = useMemo(() => {
    const eligible = Math.min(tablaGeneral.length, selectedPhaseOption.slots);
    if (eligible < selectedPhaseOption.minTeams) return 0;
    return Math.max(0, selectedPhaseOption.slots - eligible);
  }, [tablaGeneral.length, selectedPhaseOption]);

  // Métricas rápidas de la barra superior
  const statsSummary = useMemo(() => {
    const playable = playoffMatches.filter(
      (m) => !m.es_bye && !['sugerido', 'cancelado'].includes(m.status)
    );
    const confirmed = playable.filter((m) =>
      ['programado', 'en_curso', 'live', 'suspendido'].includes(m.status)
    ).length;
    const finished = playable.filter((m) => ['finalizado', 'finished'].includes(m.status)).length;
    const drafts = playable.filter((m) => m.status === 'borrador').length;
    const byes = playoffMatches.filter((m) => m.es_bye || m.status === 'bye').length;
    const readyToConfirm = playable.filter(
      (m) =>
        m.status === 'borrador' &&
        Boolean(m.home_team_id && m.away_team_id && m.scheduled_time && m.court_name?.trim())
    );
    return { confirmed, finished, drafts, byes, readyToConfirm };
  }, [playoffMatches]);

  const clearFeedback = () => {
    setErrorBanner('');
    setIsAuthErrorBanner(false);
    setSuccessBanner('');
  };

  const reportError = (err: unknown, fallback: string) => {
    const translated = translateSupabaseError(err, fallback);
    setErrorBanner(translated.message);
    setIsAuthErrorBanner(translated.isAuthError);
  };

  const ensureActiveAdminSession = async (): Promise<boolean> => {
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data?.user) {
        if (error) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => { });
        }
        setErrorBanner(
          'Tu sesión de administrador venció o se cerró en este navegador. Volvé a iniciar sesión para poder crear o editar las llaves.'
        );
        setIsAuthErrorBanner(true);
        return false;
      }
      return true;
    } catch (err) {
      reportError(err, 'No se pudo verificar tu sesión de administrador.');
      return false;
    }
  };

  const persistBracketWithOrderedTeams = async (orderedStats: TeamStats[]) => {
    const plan = buildPlayoffBracketPlan({
      tournamentId,
      categoryId,
      initialPhase: selectedPhase,
      seededTeams: orderedStats.map((t) => ({
        team_id: t.team_id,
        name: t.name || 'Equipo',
      })),
      defaultBestOfSets,
    });

    // Insertar por lotes desde la Final hacia atrás para cumplir FKs atómicamente
    for (const batch of plan.insertBatches) {
      const { error } = await supabase.from('matches').insert(batch);
      if (error) {
        throw error;
      }
    }

    setSuccessBanner(
      `Llaves creadas en modo Borrador (${plan.allRows.length} nodos${plan.byeCount > 0 ? `, ${plan.byeCount} BYE automáticos` : ''
      }${plan.hasThirdPlace ? ' + 3er Puesto sugerido' : ''}).`
    );
    onRefresh();
  };

  const handleGenerate = async () => {
    clearFeedback();
    setIsGenerating(true);

    const hasSession = await ensureActiveAdminSession();
    if (!hasSession) {
      setIsGenerating(false);
      return;
    }

    const stats: TeamStats[] = tablaGeneral.map((t) => ({
      team_id: t.id,
      name: t.name,
      matchesWon: t.pg ?? t.matchesWon ?? 0,
      points: t.pts ?? t.points ?? 0,
      setsWon: t.setsW ?? t.sf ?? t.setsWon ?? 0,
      setsLost: t.setsL ?? t.sc ?? t.setsLost ?? 0,
      pointsWon: t.pW ?? t.pf ?? t.pointsWon ?? 0,
      pointsLost: t.pL ?? t.pc ?? t.pointsLost ?? 0,
    }));

    try {
      if (stats.length < selectedPhaseOption.minTeams) {
        setErrorBanner(
          `Hay ${stats.length} equipos en la tabla general. Para iniciar en ${selectedPhaseOption.shortLabel} se requieren al menos ${selectedPhaseOption.minTeams} equipos (elegí una instancia menor).`
        );
        return;
      }

      const validStandings = calculateStandings(stats, regularMatches);
      await persistBracketWithOrderedTeams(validStandings);
    } catch (e: any) {
      if (e instanceof AbsoluteTieException) {
        setManualTieState({ tiedTeams: [...e.tiedTeams], allStats: stats });
      } else {
        console.warn('Error generando llaves de Play-Off:', e?.message || e);
        reportError(e, 'No se pudieron generar las llaves. Intentá nuevamente.');
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const moveTiedTeam = (index: number, direction: -1 | 1) => {
    if (!manualTieState) return;
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= manualTieState.tiedTeams.length) return;
    const updated = [...manualTieState.tiedTeams];
    const [moved] = updated.splice(index, 1);
    updated.splice(nextIdx, 0, moved);
    setManualTieState({ ...manualTieState, tiedTeams: updated });
  };

  const handleConfirmManualTieOrder = async () => {
    if (!manualTieState) return;
    clearFeedback();
    setIsGenerating(true);
    try {
      // Construir lista final aplicando el orden manual de los equipos empatados sobre la tabla general
      const tiedIds = new Set(manualTieState.tiedTeams.map((t) => t.team_id));
      const baseOrdered = [...manualTieState.allStats];
      const manualQueue = [...manualTieState.tiedTeams];
      const finalOrdered = baseOrdered.map((t) => (tiedIds.has(t.team_id) ? manualQueue.shift()! : t));

      await persistBracketWithOrderedTeams(finalOrdered);
      setManualTieState(null);
    } catch (e: any) {
      reportError(e, 'No se pudieron crear las llaves con la resolución manual.');
    } finally {
      setIsGenerating(false);
    }
  };

  const executeSwap = async (
    matchAId: string,
    slotA: PlayoffSlot,
    matchBId: string,
    slotB: PlayoffSlot
  ) => {
    if (matchAId === matchBId && slotA === slotB) {
      setSelectedSwap(null);
      return;
    }

    clearFeedback();
    setIsBusy(true);
    try {
      const { data, error } = await supabase.rpc('rpc_swap_playoff_slots', {
        p_match_a_id: matchAId,
        p_slot_a: slotA,
        p_match_b_id: matchBId,
        p_slot_b: slotB,
      });

      if (error) throw error;
      if (data && data.success === false) {
        reportError(data.error, 'No se pudo realizar el intercambio.');
      } else {
        setSuccessBanner('Equipos intercambiados correctamente.');
        onRefresh();
      }
    } catch (err: any) {
      reportError(err, 'No se pudieron intercambiar los equipos.');
    } finally {
      setSelectedSwap(null);
      setIsBusy(false);
    }
  };

  const handleSelectSwapSlot = (match: PlayoffMatchNode, slot: PlayoffSlot) => {
    if (!selectedSwap) {
      const teamName =
        slot === 'local'
          ? match.home_team?.name || 'BYE'
          : match.away_team?.name || 'BYE';
      setSelectedSwap({ matchId: match.id, slot, teamName });
      return;
    }

    if (selectedSwap.matchId === match.id && selectedSwap.slot === slot) {
      setSelectedSwap(null);
      return;
    }

    executeSwap(selectedSwap.matchId, selectedSwap.slot, match.id, slot);
  };

  const handleDropSwapSlot = (
    sourceMatchId: string,
    sourceSlot: PlayoffSlot,
    targetMatch: PlayoffMatchNode,
    targetSlot: PlayoffSlot
  ) => {
    executeSwap(sourceMatchId, sourceSlot, targetMatch.id, targetSlot);
  };

  const handleSaveLogistics = async (payload: {
    matchId: string;
    scheduled_time: string | null;
    court_name: string;
    cancha_id: string | null;
    cantidad_sets: 3 | 5;
    confirmNow: boolean;
    home_team_id?: string | null;
    seed_local?: number | null;
    away_team_id?: string | null;
    seed_visitante?: number | null;
  }) => {
    clearFeedback();
    const targetMatch = playoffMatches.find((m) => m.id === payload.matchId);
    const updateData: Record<string, any> = {
      scheduled_time: payload.scheduled_time,
      court_name: payload.court_name || null,
      cancha_id: payload.cancha_id,
      cantidad_sets: payload.cantidad_sets,
    };

    // Regla estricta (Opción 2): solo permitir cambio de equipos si el partido está en Borrador
    if (targetMatch?.status === 'borrador') {
      if (payload.home_team_id !== undefined) {
        updateData.home_team_id = payload.home_team_id;
        updateData.seed_local = payload.seed_local ?? null;
      }
      if (payload.away_team_id !== undefined) {
        updateData.away_team_id = payload.away_team_id;
        updateData.seed_visitante = payload.seed_visitante ?? null;
      }
    }

    if (payload.confirmNow) {
      updateData.status = 'programado';
      updateData.is_published = true;
    }

    const { error } = await supabase
      .from('matches')
      .update(updateData)
      .eq('id', payload.matchId);

    if (error) throw error;

    setSuccessBanner(
      payload.confirmNow
        ? 'Partido confirmado: quedó habilitado para Designaciones de Árbitros y visible en el Portal Público.'
        : 'Cambios guardados correctamente.'
    );
    onRefresh();
  };

  const handleConfirmMatch = async (match: PlayoffMatchNode) => {
    clearFeedback();
    if (!match.home_team_id || !match.away_team_id) {
      setErrorBanner('No se puede confirmar un partido hasta que tenga ambos equipos definidos.');
      return;
    }
    if (!match.scheduled_time || !match.court_name?.trim()) {
      setEditingMatch(match);
      return;
    }

    setIsBusy(true);
    try {
      const { error } = await supabase
        .from('matches')
        .update({
          status: 'programado',
          is_published: true,
          cantidad_sets: match.cantidad_sets || (defaultBestOfSets === 5 ? 5 : 3),
        })
        .eq('id', match.id);

      if (error) throw error;
      setSuccessBanner(`Partido "${match.round}" confirmado y habilitado para arbitraje.`);
      onRefresh();
    } catch (err: any) {
      reportError(err, 'No se pudo confirmar el partido.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmAllReady = async () => {
    if (statsSummary.readyToConfirm.length === 0) return;
    clearFeedback();
    setIsBusy(true);
    try {
      const ids = statsSummary.readyToConfirm.map((m) => m.id);
      const { error } = await supabase
        .from('matches')
        .update({ status: 'programado', is_published: true })
        .in('id', ids);

      if (error) throw error;
      setSuccessBanner(`Se confirmaron ${ids.length} partidos listos y se habilitaron para arbitraje.`);
      onRefresh();
    } catch (err: any) {
      reportError(err, 'No se pudieron confirmar los partidos.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRevertToDraft = async (match: PlayoffMatchNode) => {
    clearFeedback();
    // Verificar si ya tiene árbitros designados para advertir al admin
    const { count } = await supabase
      .from('match_officials')
      .select('id', { count: 'exact', head: true })
      .eq('match_id', match.id);

    const warning =
      count && count > 0
        ? `Este partido ya tiene ${count} autoridad(es) designada(s). Al volverlo a Borrador se ocultará del portal público y de Designaciones hasta que lo confirmes nuevamente. ¿Continuar?`
        : '¿Pasar este partido nuevamente a Borrador? Se desbloqueará el intercambio de equipos y se ocultará de Designaciones y del Portal Público.';

    if (!confirm(warning)) return;

    setIsBusy(true);
    try {
      const { error } = await supabase
        .from('matches')
        .update({ status: 'borrador', is_published: false })
        .eq('id', match.id);

      if (error) throw error;
      setSuccessBanner(`"${match.round}" volvió a modo Borrador.`);
      onRefresh();
    } catch (err: any) {
      reportError(err, 'No se pudo pasar el partido a borrador.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleEnableThirdPlace = async (match: PlayoffMatchNode) => {
    clearFeedback();
    setIsBusy(true);
    try {
      const { error } = await supabase
        .from('matches')
        .update({ status: 'borrador', is_published: false })
        .eq('id', match.id);

      if (error) throw error;
      setSuccessBanner('Partido por 3er y 4to Puesto habilitado en Borrador. Ahora podés asignarle cancha, horario y sets.');
      onRefresh();
    } catch (err: any) {
      reportError(err, 'No se pudo habilitar el partido por 3er puesto.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDiscardThirdPlace = async (match: PlayoffMatchNode) => {
    if (!confirm('¿Descartar el partido por el 3er y 4to puesto? Podrás reactivarlo luego si lo necesitás.')) return;
    clearFeedback();
    setIsBusy(true);
    try {
      const { error } = await supabase
        .from('matches')
        .update({ status: 'cancelado', is_published: false })
        .eq('id', match.id);

      if (error) throw error;
      setSuccessBanner('Partido por 3er y 4to puesto descartado.');
      onRefresh();
    } catch (err: any) {
      reportError(err, 'No se pudo descartar el partido por 3er puesto.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleResetBracket = async (pin: string) => {
    clearFeedback();
    const { data, error } = await supabase.rpc('rpc_reset_playoff_bracket', {
      p_tournament_id: tournamentId,
      p_security_pin: pin,
    });

    if (error) {
      return { success: false, error: translateSupabaseError(error).message };
    }
    if (!data?.success) {
      return { success: false, error: translateSupabaseError(data?.error, 'Operación rechazada.').message };
    }

    setSelectedSwap(null);
    setSuccessBanner('Llaves eliminadas. Ya podés generar un nuevo cuadro de Play-Offs.');
    onRefresh();
    return { success: true };
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
      {/* FEEDBACK BANNERS */}
      {errorBanner && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-bold">
          <div className="flex items-start sm:items-center gap-2.5">
            <ShieldAlert size={18} className="text-red-400 shrink-0 mt-0.5 sm:mt-0" />
            <span className="leading-relaxed">{errorBanner}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            {isAuthErrorBanner && (
              <button
                type="button"
                onClick={async () => {
                  await supabase.auth.signOut({ scope: 'local' }).catch(() => { });
                  router.push('/login');
                }}
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-xs flex items-center gap-1.5 transition"
              >
                <LogIn size={14} /> Iniciar Sesión
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorBanner('');
                setIsAuthErrorBanner(false);
              }}
              className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-300 hover:text-white transition"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {successBanner && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs font-bold">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button type="button" onClick={() => setSuccessBanner('')} className="hover:text-white">
            <X size={15} />
          </button>
        </div>
      )}

      {/* === ESTADO 1: GENERADOR DE LLAVES (NO HAY BRACKET TODAVÍA) === */}
      {!hasBracket ? (
        <div className="bg-gradient-to-br from-zinc-900/95 via-zinc-900/90 to-blue-950/20 backdrop-blur-md border border-zinc-800 rounded-3xl p-6 lg:p-8 relative overflow-hidden shadow-2xl shadow-black/40">
          <div className="absolute -right-12 -top-12 text-blue-500/[0.04] pointer-events-none">
            <Cpu size={280} />
          </div>

          <div className="relative z-10 space-y-6">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-tdf-orange/15 border border-tdf-orange/30 text-tdf-orange text-[10px] font-black uppercase tracking-widest mb-3">
                <Trophy size={12} /> Árbol de Eliminación Directa
              </div>
              <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight mb-2">
                Configurar Fase Final
              </h2>
              <p className="text-zinc-400 text-sm leading-relaxed">
                Elegí desde qué instancia arranca el Play-Off. El sistema ordena la tabla con las métricas oficiales FEVA/FVF y genera el árbol completo en <strong className="text-zinc-200">modo borrador editable</strong>, asignando BYEs automáticamente si quedan cupos libres.
              </p>
            </div>

            {/* SELECTOR VISUAL DE ETAPA INICIAL (2x2 en móvil para ver todo sin scroll) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
              {PLAYOFF_PHASE_OPTIONS.map((o) => {
                const disabled = tablaGeneral.length < o.minTeams;
                const active = selectedPhase === o.phase && !disabled;
                const eligible = Math.min(tablaGeneral.length, o.slots);
                const byesForOption = disabled ? 0 : Math.max(0, o.slots - eligible);

                return (
                  <button
                    key={o.phase}
                    type="button"
                    disabled={disabled}
                    onClick={() => setSelectedPhase(o.phase)}
                    className={`p-4 rounded-2xl border text-left transition-all flex flex-col justify-between gap-3 ${active
                        ? 'bg-tdf-blue/15 border-tdf-blue ring-1 ring-tdf-blue/50 shadow-lg shadow-blue-950/40'
                        : disabled
                          ? 'bg-zinc-950/40 border-zinc-800/60 opacity-45 cursor-not-allowed'
                          : 'bg-zinc-950/80 border-zinc-800 hover:border-zinc-600 hover:bg-zinc-900'
                      }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-sm font-black ${active ? 'text-white' : 'text-zinc-200'}`}>
                        {o.shortLabel}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${active
                            ? 'bg-tdf-blue text-white'
                            : 'bg-zinc-900 text-zinc-400 border border-zinc-800'
                          }`}
                      >
                        {o.slots} cupos
                      </span>
                    </div>

                    <div className="text-[11px] text-zinc-400 space-y-1">
                      {disabled ? (
                        <span className="text-zinc-500">Requiere mín. {o.minTeams} equipos</span>
                      ) : byesForOption > 0 ? (
                        <span className="text-indigo-300 font-semibold block">
                          {eligible} equipos · {byesForOption} BYE automáticos
                        </span>
                      ) : (
                        <span className="text-emerald-400/90 font-semibold block">
                          Cuadro completo ({o.slots} clasificados)
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* PIE DE GENERACIÓN + PREVIEW */}
            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-zinc-800/80">
              <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800">
                  <Info size={13} className="text-tdf-blue shrink-0" />
                  <strong className="text-white">{tablaGeneral.length}</strong> equipos en tabla regular
                </span>
                {previewByeCount > 0 && (
                  <span className="px-3 py-1.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-bold">
                    BYE directo para seeds #1{previewByeCount > 1 ? ` a #${previewByeCount}` : ''}
                  </span>
                )}
                {selectedPhase !== 'final' && (
                  <span className="px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-300 font-bold">
                    + 3er y 4to Puesto opcional
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleGenerate}
                disabled={isGenerating || tablaGeneral.length < 2}
                className="bg-gradient-to-r from-tdf-blue to-blue-600 hover:from-blue-500 hover:to-blue-600 border border-blue-400/40 disabled:opacity-40 text-white font-black px-7 py-3.5 rounded-xl transition shadow-lg shadow-blue-950/50 flex items-center justify-center gap-2 shrink-0"
              >
                {isGenerating ? (
                  <>
                    <RefreshCw size={16} className="animate-spin" /> Calculando llaves...
                  </>
                ) : (
                  'Crear llaves en borrador'
                )}
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* === ESTADO 2: TOURNAMENT BRACKET ACTIVO === */
        <>
          {/* BARRA DE CONTROL SUPERIOR */}
          <div className="bg-zinc-900/90 backdrop-blur-md border border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Trophy size={18} className="text-tdf-orange" />
                <h2 className="text-lg font-black text-white">Cuadro de Play-Offs</h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/30">
                  {statsSummary.confirmed} confirmados
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-400 border border-orange-500/30">
                  {statsSummary.drafts} en borrador
                </span>
                {statsSummary.byes > 0 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    {statsSummary.byes} BYE
                  </span>
                )}
                {statsSummary.finished > 0 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    {statsSummary.finished} finalizados
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                Arrastrá o hacé click en dos equipos de la ronda inicial (en borrador) para intercambiarlos. Al confirmar un partido, sus rivales quedan bloqueados y se habilita en Designaciones.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {statsSummary.readyToConfirm.length > 0 && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleConfirmAllReady}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center gap-2 transition shadow-md shadow-emerald-950/40 disabled:opacity-50"
                >
                  <CheckCircle2 size={15} /> Confirmar Listos ({statsSummary.readyToConfirm.length})
                </button>
              )}

              <button
                type="button"
                disabled={isBusy}
                onClick={() => setResetModalOpen(true)}
                className="px-4 py-2.5 rounded-xl border font-bold text-xs flex items-center gap-2 transition bg-red-500/15 hover:bg-red-500/25 border-red-500/40 text-red-300 hover:text-white disabled:opacity-50"
              >
                <Trash2 size={14} /> Reiniciar Etapa
              </button>
            </div>
          </div>

          {/* AVISO SI HAY LLAVES BORRADOR LEGACY INCOMPLETAS */}
          {isLegacyIncompleteBracket && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-300">
              <div className="flex items-start gap-2.5">
                <Info size={16} className="shrink-0 mt-0.5" />
                <span>
                  Se detectaron llaves borrador de una versión anterior sin conexión de árbol hacia la Final. Usá <strong>Resetear / Regenerar Llaves</strong> (PIN 1004) para generar el árbol completo con avance automático.
                </span>
              </div>
            </div>
          )}

          {/* BANNER DE INTERCAMBIO ACTIVO (2-CLICK SWAP) */}
          {selectedSwap && (
            <div className="bg-tdf-blue/15 border border-tdf-blue/40 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-blue-200 animate-in fade-in duration-150">
              <div className="flex items-center gap-2 font-bold">
                <ArrowLeftRight size={15} className="text-tdf-blue shrink-0" />
                <span>
                  Seleccionaste <strong className="text-white">{selectedSwap.teamName}</strong>. Hacé click en otro slot de la ronda inicial en borrador para intercambiar posiciones.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSwap(null)}
                className="px-3 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-bold shrink-0"
              >
                Cancelar
              </button>
            </div>
          )}

          {/* ÁRBOL INTERACTIVO */}
          <BracketTree
            matches={playoffMatches}
            mode="admin"
            selectedSwap={selectedSwap}
            isBusy={isBusy}
            onSelectSwapSlot={handleSelectSwapSlot}
            onDropSwapSlot={handleDropSwapSlot}
            onEditMatch={(m) => setEditingMatch(m)}
            onConfirmMatch={handleConfirmMatch}
            onRevertToDraft={handleRevertToDraft}
            onEnableThirdPlace={handleEnableThirdPlace}
            onDiscardThirdPlace={handleDiscardThirdPlace}
          />
        </>
      )}

      {/* MODAL: RESOLUCIÓN MANUAL DE EMPATE ABSOLUTO */}
      {manualTieState && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 z-50">
          <div className="bg-zinc-900 border-t sm:border border-red-500/60 rounded-t-3xl sm:rounded-3xl max-w-xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-[0_0_50px_rgba(239,68,68,0.2)]">
            <div className="p-5 sm:p-6 pb-3 text-center space-y-1.5 shrink-0">
              <div className="mx-auto w-12 h-12 bg-red-500/20 text-red-400 flex items-center justify-center rounded-full">
                <ShieldAlert size={24} />
              </div>
              <h3 className="text-lg sm:text-2xl font-black text-white">Empate Aritmético Absoluto</h3>
              <p className="text-zinc-400 text-xs sm:text-sm leading-relaxed">
                Definí manualmente el orden clasificatorio de estos equipos antes de generar el borrador:
              </p>
            </div>

            <div className="px-4 sm:px-6 py-2 space-y-2 overflow-y-auto flex-1">
              {manualTieState.tiedTeams.map((t, idx) => (
                <div
                  key={t.team_id}
                  className="bg-zinc-950 border border-zinc-800 p-3 rounded-xl flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-tdf-orange/20 text-tdf-orange text-xs font-black flex items-center justify-center shrink-0">
                      {idx + 1}°
                    </span>
                    <div className="min-w-0">
                      <span className="font-bold text-white text-sm truncate block">{t.name}</span>
                      <span className="font-mono text-zinc-500 text-[11px]">
                        PTS: {t.points} · PG: {t.matchesWon} · Sets: {t.setsWon}-{t.setsLost}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveTiedTeam(idx, -1)}
                      className="w-9 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 disabled:opacity-30 flex items-center justify-center transition"
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === manualTieState.tiedTeams.length - 1}
                      onClick={() => moveTiedTeam(idx, 1)}
                      className="w-9 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 disabled:opacity-30 flex items-center justify-center transition"
                    >
                      <ArrowDown size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 sm:p-6 pt-3 bg-zinc-950 border-t border-zinc-800 flex gap-2.5 shrink-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={() => setManualTieState(null)}
                className="flex-1 py-3 rounded-xl border border-zinc-800 hover:bg-zinc-800 text-zinc-400 font-bold text-xs sm:text-sm transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={handleConfirmManualTieOrder}
                className="flex-[1.4] py-3 rounded-xl bg-tdf-orange hover:bg-orange-600 text-white font-black text-xs sm:text-sm transition disabled:opacity-50"
              >
                {isGenerating ? 'Generando...' : 'Confirmar y Crear Llaves'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDICIÓN LOGÍSTICA Y REEMPLAZO DE EQUIPOS EN BORRADOR */}
      <PlayoffMatchEditModal
        match={editingMatch}
        defaultBestOfSets={defaultBestOfSets}
        courtSuggestions={courtSuggestions}
        tablaGeneral={tablaGeneral}
        allPlayoffMatches={playoffMatches}
        onClose={() => setEditingMatch(null)}
        onSave={handleSaveLogistics}
      />

      {/* MODAL: REINICIAR LLAVES CON PIN 1004 */}
      <PlayoffResetModal
        isOpen={resetModalOpen}
        hasStartedMatches={isResetBlocked}
        onClose={() => setResetModalOpen(false)}
        onConfirmReset={handleResetBracket}
      />
    </div>
  );
}
