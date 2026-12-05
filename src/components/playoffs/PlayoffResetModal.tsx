'use client';

import React, { useState, useEffect } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';

interface PlayoffResetModalProps {
  isOpen: boolean;
  hasStartedMatches: boolean;
  onClose: () => void;
  onConfirmReset: (pin: string) => Promise<{ success: boolean; error?: string }>;
}

export default function PlayoffResetModal({
  isOpen,
  hasStartedMatches,
  onClose,
  onConfirmReset,
}: PlayoffResetModalProps) {
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setPin('');
    setErrorMsg('');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.trim() !== '1004') {
      setErrorMsg('PIN INCORRECTO');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const res = await onConfirmReset(pin.trim());
      if (!res.success) {
        setErrorMsg(res.error || 'No se pudieron reiniciar las llaves.');
      } else {
        setPin('');
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al reiniciar las llaves.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-zinc-900 rounded-t-3xl sm:rounded-2xl p-5 sm:p-7 w-full sm:max-w-sm shadow-2xl border-t sm:border border-zinc-800 text-center pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      >
        <div className="w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-3.5 border bg-red-500/10 border-red-500/25 text-red-500">
          <AlertTriangle size={28} />
        </div>

        <h3 className="text-lg sm:text-xl font-black text-white mb-1.5">
          Reiniciar Etapa de Play-Offs
        </h3>

        <form onSubmit={handleConfirm}>
          <p className="text-xs sm:text-sm text-zinc-400 mb-4 leading-relaxed">
            Se eliminarán todas las llaves actuales de este Play-Off para volver a configurarlas desde cero. La fase regular y la tabla de posiciones no se modifican.
          </p>

          {hasStartedMatches && (
            <div className="mb-4 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-left text-[11px] text-amber-300 leading-relaxed font-medium">
              <strong className="text-amber-200 block mb-0.5">Atención: hay partidos iniciados o finalizados</strong>
              Al confirmar con el PIN oficial, se borrarán también los resultados de esta etapa eliminatoria.
            </div>
          )}

          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
            Ingresá el PIN de Administrador Oficial
          </p>

          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            autoFocus
            placeholder="****"
            className={`w-full bg-zinc-950 border ${
              errorMsg
                ? 'border-red-500 focus:border-red-500'
                : 'border-zinc-800 focus:border-tdf-blue'
            } p-3.5 text-center text-2xl sm:text-3xl tracking-[1em] rounded-xl outline-none text-white font-mono mb-2 transition-colors`}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              setErrorMsg('');
            }}
          />

          {errorMsg && <p className="text-xs text-red-500 font-bold mb-3">{errorMsg}</p>}

          <div className="flex gap-2.5 mt-4">
            <button
              type="button"
              disabled={loading}
              onClick={onClose}
              className="flex-1 py-3 border border-zinc-800 hover:bg-zinc-800 rounded-xl font-bold text-xs sm:text-sm text-zinc-400 transition"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-[1.3] py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-black text-xs sm:text-sm transition flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Trash2 size={15} /> {loading ? 'Reiniciando...' : 'Reiniciar Etapa'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
