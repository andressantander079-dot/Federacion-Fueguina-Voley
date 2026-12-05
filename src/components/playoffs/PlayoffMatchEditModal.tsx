'use client';

import React, { useState, useEffect } from 'react';
import { Calendar, CheckCircle2, Layers, MapPin, Save, X } from 'lucide-react';
import { PlayoffMatchNode } from '@/lib/playoffBracket';
import { translateSupabaseError } from '@/lib/supabaseErrorTranslator';

export interface VenueOption {
  id?: string;
  name: string;
}

interface PlayoffMatchEditModalProps {
  match: PlayoffMatchNode | null;
  defaultBestOfSets: number;
  courtSuggestions: VenueOption[];
  onClose: () => void;
  onSave: (payload: {
    matchId: string;
    scheduled_time: string | null;
    court_name: string;
    cancha_id: string | null;
    cantidad_sets: 3 | 5;
    confirmNow: boolean;
  }) => Promise<void>;
}

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  // Mantener literal YYYY-MM-DDTHH:mm sin conversión de huso del navegador
  const clean = String(iso).replace(' ', 'T');
  return clean.length >= 16 ? clean.slice(0, 16) : '';
}

export default function PlayoffMatchEditModal({
  match,
  defaultBestOfSets,
  courtSuggestions,
  onClose,
  onSave,
}: PlayoffMatchEditModalProps) {
  const [scheduledTime, setScheduledTime] = useState('');
  const [courtName, setCourtName] = useState('');
  const [canchaId, setCanchaId] = useState<string | null>(null);
  const [cantidadSets, setCantidadSets] = useState<3 | 5>(defaultBestOfSets === 5 ? 5 : 3);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!match) return;
    setScheduledTime(toDatetimeLocalValue(match.scheduled_time));
    setCourtName(match.court_name && match.court_name !== 'Sede a confirmar' ? match.court_name : '');
    setCanchaId(match.cancha_id ?? null);
    setCantidadSets(match.cantidad_sets === 5 ? 5 : match.cantidad_sets === 3 ? 3 : defaultBestOfSets === 5 ? 5 : 3);
    setErrorMsg('');
  }, [match, defaultBestOfSets]);

  // Bloquear scroll del fondo mientras el modal está abierto
  useEffect(() => {
    if (!match) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [match]);

  if (!match) return null;

  const hasBothTeams = Boolean(match.home_team_id && match.away_team_id);
  const isAlreadyConfirmed = match.status === 'programado';

  const handleCourtChange = (val: string) => {
    setCourtName(val);
    const matchedVenue = courtSuggestions.find(
      (v) => v.id && v.name.toLowerCase() === val.trim().toLowerCase()
    );
    setCanchaId(matchedVenue?.id ?? null);
  };

  const handleSubmit = async (confirmNow: boolean) => {
    setErrorMsg('');

    if (confirmNow) {
      if (!hasBothTeams) {
        setErrorMsg('No se puede confirmar hasta que estén definidos ambos equipos.');
        return;
      }
      if (!scheduledTime) {
        setErrorMsg('Ingresá la fecha y hora para confirmar el partido.');
        return;
      }
      if (!courtName.trim()) {
        setErrorMsg('Ingresá la cancha o gimnasio para confirmar el partido.');
        return;
      }
    }

    setSaving(true);
    try {
      await onSave({
        matchId: match.id,
        scheduled_time: scheduledTime ? `${scheduledTime}:00+00:00` : null,
        court_name: courtName.trim(),
        cancha_id: canchaId,
        cantidad_sets: cantidadSets,
        confirmNow,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(translateSupabaseError(err, 'No se pudieron guardar los datos del partido.').message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-zinc-900 border-t sm:border border-zinc-800 rounded-t-3xl sm:rounded-3xl w-full sm:max-w-lg max-h-[96dvh] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* HEADER COMPACTO */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 bg-zinc-950 border-b border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <span className="text-[10px] font-black uppercase tracking-widest text-tdf-orange block leading-none mb-1">
              Logística de Play-Off
            </span>
            <h3 className="text-base sm:text-lg font-black text-white truncate leading-tight">
              {match.round || 'Editar Encuentro'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl bg-zinc-900 hover:bg-zinc-800 active:scale-95 text-zinc-400 hover:text-white flex items-center justify-center transition shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* CONTENIDO COMPACTO (SIN SCROLL EN MÓVILES ESTÁNDAR) */}
        <div className="px-4 py-3.5 sm:p-6 space-y-3 sm:space-y-4 overflow-y-auto flex-1">
          {/* CRUCE SUMMARY */}
          <div className="bg-zinc-950 border border-zinc-800 rounded-2xl px-3 py-2.5 sm:p-3.5 flex items-center justify-between gap-2.5">
            <div className="flex-1 text-right min-w-0">
              <span className="text-[10px] font-mono text-zinc-500 block leading-none mb-0.5">
                {match.seed_local ? `Seed #${match.seed_local}` : 'Local'}
              </span>
              <span className="text-xs sm:text-sm font-black text-white truncate block">
                {match.home_team?.name || 'Por definir'}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-lg bg-zinc-900 border border-zinc-800 text-[10px] font-black text-zinc-500 shrink-0">
              VS
            </span>
            <div className="flex-1 text-left min-w-0">
              <span className="text-[10px] font-mono text-zinc-500 block leading-none mb-0.5">
                {match.seed_visitante ? `Seed #${match.seed_visitante}` : 'Visitante'}
              </span>
              <span className="text-xs sm:text-sm font-black text-white truncate block">
                {match.away_team?.name || 'Por definir'}
              </span>
            </div>
          </div>

          {/* FECHA Y HORA */}
          <div>
            <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
              <Calendar size={13} className="text-tdf-orange" /> Fecha y Hora
            </label>
            <input
              type="datetime-local"
              value={scheduledTime}
              onChange={(e) => setScheduledTime(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 focus:border-tdf-blue rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 text-sm font-bold text-white outline-none [color-scheme:dark] transition"
            />
          </div>

          {/* CANCHA / GIMNASIO */}
          <div>
            <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
              <MapPin size={13} className="text-tdf-orange" /> Cancha / Gimnasio
            </label>
            <input
              type="text"
              list="playoff-court-suggestions"
              placeholder="Ej: Gimnasio Petrina, Casa del Deporte 1..."
              value={courtName}
              onChange={(e) => handleCourtChange(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 focus:border-tdf-blue rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 text-sm font-bold text-white placeholder-zinc-600 outline-none transition"
            />
            <datalist id="playoff-court-suggestions">
              {courtSuggestions.map((c) => (
                <option key={c.id || c.name} value={c.name} />
              ))}
            </datalist>
            {/* En móvil: una sola fila horizontal deslizable para no empujar el modal; en desktop wrap */}
            {courtSuggestions.length > 0 && (
              <div className="flex flex-nowrap sm:flex-wrap gap-1.5 mt-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {courtSuggestions.slice(0, 6).map((c) => (
                  <button
                    key={c.id || c.name}
                    type="button"
                    onClick={() => handleCourtChange(c.name)}
                    className={`text-[11px] sm:text-[10px] font-bold px-2.5 py-1.5 sm:py-1 rounded-lg border whitespace-nowrap shrink-0 transition active:scale-95 ${
                      courtName.toLowerCase() === c.name.toLowerCase()
                        ? 'bg-tdf-blue/20 border-tdf-blue text-blue-300'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* CANTIDAD DE SETS */}
          <div>
            <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
              <Layers size={13} className="text-purple-400" /> Formato del Partido (Planilla)
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {[3, 5].map((setsNum) => {
                const active = cantidadSets === setsNum;
                return (
                  <button
                    key={setsNum}
                    type="button"
                    onClick={() => setCantidadSets(setsNum as 3 | 5)}
                    className={`p-2.5 sm:p-3.5 rounded-2xl border text-left transition active:scale-[0.98] ${
                      active
                        ? 'bg-purple-500/15 border-purple-500 text-white shadow-md shadow-purple-950/30'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <span className="text-xs sm:text-sm font-black block leading-tight">
                      Al mejor de {setsNum} sets
                    </span>
                    <span className="text-[10px] sm:text-[11px] opacity-75 block mt-0.5">
                      Gana con {Math.ceil(setsNum / 2)} sets
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {errorMsg && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2 text-xs font-bold text-red-400">
              {errorMsg}
            </div>
          )}
        </div>

        {/* FOOTER FIJO EN UNA SOLA FILA (CERO DESBORDAMIENTO EN MÓVIL) */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 bg-zinc-950 border-t border-zinc-800 flex flex-row gap-2.5 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSubmit(false)}
            className="flex-1 py-3 px-3 sm:px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 active:scale-[0.98] text-white font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
          >
            <Save size={15} className="shrink-0" />
            <span>{isAlreadyConfirmed ? 'Guardar' : 'Borrador'}</span>
          </button>
          {!isAlreadyConfirmed && (
            <button
              type="button"
              disabled={saving || !hasBothTeams}
              onClick={() => handleSubmit(true)}
              title={!hasBothTeams ? 'Esperando que se definan ambos equipos' : 'Confirmar y habilitar en Designaciones'}
              className="flex-[1.35] py-3 px-3 sm:px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-950/40 transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <CheckCircle2 size={15} className="shrink-0" />
              <span>Confirmar</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
