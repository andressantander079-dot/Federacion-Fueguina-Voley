'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useVolleyMatch, TeamSide } from '@/hooks/useVolleyMatch';
import { useMatchPreflight } from '@/hooks/useMatchPreflight';
import { SheetData } from '@/types/match';
import { createClient } from '@/lib/supabase/client';
import LogoutButton from '@/components/LogoutButton';
import { CourtView } from './CourtView';
import { ScoreControls } from './ScoreControls';
import { IntermissionModal } from './IntermissionModal';
import { R5Modal } from './R5Modal';
import {
    RefreshCw, Trophy, X, Check, Search, Plus,
    Download, User, Users, Calendar, Clock, ArrowRightLeft, Volleyball,
    QrCode, MapPin, ArrowLeft, Trash2, Edit2, AlertTriangle, Maximize2, Minimize2, Palette, ShieldCheck, Lock, AlertCircle
} from 'lucide-react';
import Link from 'next/link';
import { formatArgentinaDateLiteral, formatArgentinaTimeLiteral } from '@/lib/dateUtils';
import { hexToRgb, getContrastColor, resolveTeamColors } from '@/lib/colorUtils';
import { finishLiveMatchAction } from '@/app/admin/actions/liveMatchActions';
import { homologateMatchSheetAction } from '@/app/admin/actions/homologateAction';
import { resumeMatchAction } from '@/app/actions/resumeMatchAction';

export function sanitizeSheetData(data: unknown): Record<string, unknown> {
    if (!data || typeof data !== 'object') return {};

    const sanitizeValue = (val: unknown): unknown => {
        if (val === undefined) return null;
        if (val === null) return null;
        if (Array.isArray(val)) return val.map(sanitizeValue);
        if (typeof val === 'object') {
            const res: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
                res[k] = sanitizeValue(v);
            }
            return res;
        }
        return val;
    };

    return sanitizeValue(data) as Record<string, unknown>;
}

interface OfficialMatchSheetProps {
    redirectAfterSubmit: string;
    readOnly?: boolean;
    initialReadOnly?: boolean;
    matchIdOverride?: string;
    isAdminOverride?: boolean;
}

export default function OfficialMatchSheet({ redirectAfterSubmit, readOnly = false, initialReadOnly = false, matchIdOverride, isAdminOverride = false }: OfficialMatchSheetProps) {
    const [supabase] = useState(() => createClient());
    const router = useRouter();
    const params = useParams();
    const matchId = matchIdOverride || (params.id as string);

    const { bestOfSets, sets, currentSetIdx, posHome, posAway, benchHome, benchAway, servingTeam, setServingTeam, addPoint, subtractPoint, substitutePlayer, finishSet, startNextSet, canFinishSet, initPositions, addPlayerToBench, setAllState, setBenchHome, setBenchAway, setPosHome, setPosAway, // Important for hydration
        moveToCourt, removeFromCourt, removePlayerFromMatch,
        blockedPlayers, blockPlayer, unblockSetPlayers, sanctionsLog, addSanction,
        timeouts, requestTimeout, subsCount, subHistory,
        courtPositionsHome, courtPositionsAway, warnings, USE_NEW_ROTATION, confirmR5Lineup,
        intermissionStartAt,
        isScoringBlocked,
        timeLeft,
        audioBlockedWarning,
        clearAlarm,
        setIntermissionStartAt,
        teamColors,
        updateTeamColors
    } = useVolleyMatch();

    // --- ESTADOS DE UI ---
    const [selectedPlayer, setSelectedPlayer] = useState<any>(null);
    const [modalActionOpen, setModalActionOpen] = useState(false);
    const [modalSubOpen, setModalSubOpen] = useState(false);
    const [timeoutModal, setTimeoutModal] = useState<{ isOpen: boolean, team: 'home' | 'away' | 'set_break' | null, timeLeft: number }>({ isOpen: false, team: null, timeLeft: 30 });
    
    // Estados para Homologación y Cierre Administrativo (Admin Override v3.0)
    const [isHomologateModalOpen, setIsHomologateModalOpen] = useState(false);
    const [adminPasswordInput, setAdminPasswordInput] = useState('');
    const [adminSignatureData, setAdminSignatureData] = useState<string | null>(null);
    const [homologateError, setHomologateError] = useState<string | null>(null);
    const [isHomologating, setIsHomologating] = useState(false);
    const [isResumingMatch, setIsResumingMatch] = useState(false);

    const handleResumeMatch = async () => {
        if (!matchId || matchId === 'test') return;
        setIsResumingMatch(true);
        try {
            const res = await resumeMatchAction(matchId);
            if (res.success) {
                setMatchStatus('live');
            }
        } catch (e: any) {
            alert(e.message || "Error al reanudar el partido.");
        } finally {
            setIsResumingMatch(false);
        }
    };
    
    // Layout and audio control states for set break
    const [isIntermissionMinimized, setIsIntermissionMinimized] = useState(() => {
        if (typeof window !== 'undefined') {
            return localStorage.getItem('fvf_intermission_minimized') === 'true';
        }
        return false;
    });

    // Sincronizar estado de minimizado en localStorage
    useEffect(() => {
        localStorage.setItem('fvf_intermission_minimized', String(isIntermissionMinimized));
    }, [isIntermissionMinimized]);





    // Sincronizar el descanso entre sets de useVolleyMatch (F5 Safe y Anti-Negativos)
    useEffect(() => {
        if (intermissionStartAt) {
            setTimeoutModal({
                isOpen: true,
                team: 'set_break',
                timeLeft: timeLeft
            });
        } else {
            setTimeoutModal(prev => {
                if (prev.team === 'set_break') {
                    return { isOpen: false, team: null, timeLeft: 0 };
                }
                return prev;
            });
        }
    }, [intermissionStartAt, timeLeft]);

    // Bucle del temporizador para tiempos muertos regulares de 30s
    useEffect(() => {
        let interval: NodeJS.Timeout;
        if (timeoutModal.isOpen) {
            if (timeoutModal.team === 'set_break') {
                setTimeoutModal(prev => {
                    if (prev.timeLeft !== timeLeft) {
                        return { ...prev, timeLeft };
                    }
                    return prev;
                });
            } else if (timeoutModal.timeLeft > 0) {
                interval = setInterval(() => {
                    setTimeoutModal(prev => ({ ...prev, timeLeft: prev.timeLeft - 1 }));
                }, 1000);
            }
        }
        return () => {
            if (interval) clearInterval(interval);
        };
    }, [timeoutModal.isOpen, timeoutModal.team, timeoutModal.timeLeft, timeLeft]);
    
    // R5 Modal States
    const [showR5ModalHome, setShowR5ModalHome] = useState(false);
    const [showR5ModalAway, setShowR5ModalAway] = useState(false);
    const [ignoreR5WarningHome, setIgnoreR5WarningHome] = useState(false);
    const [ignoreR5WarningAway, setIgnoreR5WarningAway] = useState(false);

    const [r5Form, setR5Form] = useState<(any | null)[]>([null, null, null, null, null, null]);
    const [r5Libero, setR5Libero] = useState<any | null>(null);
    const [r5Libero2, setR5Libero2] = useState<any | null>(null);
    const [activeR5Box, setActiveR5Box] = useState<number>(0);
    const [duplicateNumberWarning, setDuplicateNumberWarning] = useState<string | null>(null);
    const [subMode, setSubMode] = useState<'regular' | 'libero'>('regular');
    const [manualSideSwap, setManualSideSwap] = useState(false);
    
    // Si cambia el set, podríamos resetear el manualSideSwap, pero para mantenerlo simple aplicamos el XOR.
    const isSidesSwapped = (currentSetIdx % 2 !== 0) !== manualSideSwap;

    const leftTeam: 'home' | 'away' = isSidesSwapped ? 'away' : 'home';
    const rightTeam: 'home' | 'away' = isSidesSwapped ? 'home' : 'away';

    const leftPositions = leftTeam === 'home' ? courtPositionsHome : courtPositionsAway;
    const rightPositions = rightTeam === 'home' ? courtPositionsHome : courtPositionsAway;

    const leftRawPos = leftTeam === 'home' ? posHome : posAway;
    const rightRawPos = rightTeam === 'home' ? posHome : posAway;

    const openR5 = (team: 'home' | 'away') => {
        setR5Form([null, null, null, null, null, null]);
        setR5Libero(null);
        setR5Libero2(null);
        setActiveR5Box(0);
        if (team === 'home') setShowR5ModalHome(true);
        else setShowR5ModalAway(true);
    };

    const confirmR5 = (team: 'home' | 'away') => {
        const liberos = [r5Libero, r5Libero2].filter((p): p is any => p !== null);

        // Reordenar las jugadoras del R5 para que coincidan con la lógica de celdas físicas de la cancha
        const orderedForm = [
            r5Form[0], // Posición I   -> posicion_cancha = 1
            r5Form[5], // Posición VI  -> posicion_cancha = 2
            r5Form[4], // Posición V   -> posicion_cancha = 3
            r5Form[3], // Posición IV  -> posicion_cancha = 4
            r5Form[2], // Posición III -> posicion_cancha = 5
            r5Form[1], // Posición II  -> posicion_cancha = 6
        ];

        try {
            confirmR5Lineup(team, orderedForm, liberos);
            
            if (team === 'home') {
                setShowR5ModalHome(false);
            } else {
                setShowR5ModalAway(false);
            }
        } catch (err: any) {
            setDuplicateNumberWarning(err.message || "Error en la formación.");
            setTimeout(() => setDuplicateNumberWarning(null), 3000);
        }
    };

    useEffect(() => {
        setIgnoreR5WarningHome(false);
        setIgnoreR5WarningAway(false);
    }, [currentSetIdx]);

    const handleAddPointWrapper = (team: 'home' | 'away') => {
        const currentPos = team === 'home' ? posHome : posAway;
        const isCourtEmpty = currentPos.filter(p => p !== null).length === 0;
        const scoreSum = sets[currentSetIdx].home + sets[currentSetIdx].away;
        
        if (isCourtEmpty && scoreSum === 0) {
            const ignoreWarning = team === 'home' ? ignoreR5WarningHome : ignoreR5WarningAway;
            if (!ignoreWarning) {
                const proceed = confirm(`¿Desea continuar el set sin Jugadores/as cargados en el equipo ${team === 'home' ? 'Local' : 'Visitante'}?`);
                if (!proceed) {
                    if (team === 'home') setShowR5ModalHome(true);
                    else setShowR5ModalAway(true);
                    return;
                } else {
                    if (team === 'home') setIgnoreR5WarningHome(true);
                    else setIgnoreR5WarningAway(true);
                }
            }
        }
        addPoint(team);
    };

    // New: Match Status & Metadata
    const [matchStatus, setMatchStatus] = useState<'scheduled' | 'live' | 'finished' | 'suspended'>('scheduled'); // 'finalizado' is db value but let's map 'scheduled' = 'programmado'

    // Limpiar localStorage cuando el partido se finalice (submitted o W.O.)
    useEffect(() => {
        if (matchStatus === 'finished') {
            localStorage.removeItem('fvf_intermission_minimized');
        }
    }, [matchStatus]);

    const [teamsInfo, setTeamsInfo] = useState<{
        home: { name: string, shield: string | null },
        away: { name: string, shield: string | null },
        category: string,
        date?: string,
        time?: string,
        phase?: string,
        gym?: string,
        gender?: string
    } | null>(null);

    // --- BUSCADOR JUGADORES ---
    const [modalAddPlayerOpen, setModalAddPlayerOpen] = useState(false);
    const [targetTeamForAdd, setTargetTeamForAdd] = useState<'home' | 'away'>('home');
    const [searchTerm, setSearchTerm] = useState('');
    const [searchResults, setSearchResults] = useState<any[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [stagedPlayersForAdd, setStagedPlayersForAdd] = useState<any[]>([]);

    // --- STAFF & CIERRE ---
    const [referees, setReferees] = useState<any[]>([]);
    const [loggedReferee, setLoggedReferee] = useState<any>(null);
    const [staff, setStaff] = useState({ ref1: '', ref2: '', scorer: '', coachHome: '', ayTecHome: '', coachAway: '', ayTecAway: '' });
    const [clubCoachesHome, setClubCoachesHome] = useState<string[]>([]);
    const [clubCoachesAway, setClubCoachesAway] = useState<string[]>([]);

    const [closingFlow, setClosingFlow] = useState(readOnly);
    const [closingStep, setClosingStep] = useState(readOnly ? 6 : 0);
    const [observations, setObservations] = useState('');
    const sigPadRef = useRef<HTMLCanvasElement>(null);
    const [signatures, setSignatures] = useState<{
        capHome: string | null;
        capAway: string | null;
        ref1: string | null;
        ref2: string | null;
        scorer: string | null;
        dtHome: string | null;
        dtAway: string | null;
    }>({ capHome: null, capAway: null, ref1: null, ref2: null, scorer: null, dtHome: null, dtAway: null });

    // Instanciación reactiva de Preflight
    const preflight = useMatchPreflight({
        sheet_data: { referees: staff.ref1 ? [staff.ref1] : [], staff, signatures },
        posHome,
        posAway,
        benchHome,
        benchAway,
        staff,
        signatures
    });

    // --- PALETA DE COLORES DINÁMICOS POR EQUIPO ---
    const defaultHomeColors = ["#E11D48", "#FDA4AF"];
    const defaultAwayColors = ["#2563EB", "#93C5FD"];

    // Estado local rápido síncrono para cero lag
    const [localTeamColors, setLocalTeamColors] = useState<{ home: string[]; away: string[] }>(() => ({
        home: teamColors?.home || defaultHomeColors,
        away: teamColors?.away || defaultAwayColors
    }));

    // Sincronizar estado local al hidratar
    useEffect(() => {
        if (teamColors) {
            setLocalTeamColors({
                home: teamColors.home || defaultHomeColors,
                away: teamColors.away || defaultAwayColors
            });
        }
    }, [teamColors]);

    const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

    // Limpieza de timer al desmontar
    useEffect(() => {
        return () => {
            if (debounceTimerRef.current) {
                clearTimeout(debounceTimerRef.current);
            }
        };
    }, []);

    // Persistencia con Safe Merge y Type-Safety (aserción estricta de SheetData)
    const persistColors = useCallback(async (updatedColors: { home: string[]; away: string[] }) => {
        try {
            const { data: currentMatch } = await supabase
                .from('matches')
                .select('sheet_data')
                .eq('id', matchId)
                .single();

            const rawSheet = currentMatch?.sheet_data;
            const sheetData = (rawSheet as SheetData | null) || {};
            
            // Fusión segura (Safe Merge)
            const updatedSheetData: SheetData = {
                ...sheetData,
                teamColors: updatedColors
            };

            const { error } = await supabase
                .from('matches')
                .update({ sheet_data: updatedSheetData })
                .eq('id', matchId);

            if (error) throw error;
        } catch (err) {
            console.error("Error al persistir colores en Supabase:", err);
        }
    }, [matchId, supabase]);

    const handleColorChange = useCallback((team: 'home' | 'away', type: 'primary' | 'secondary', color: string) => {
        setLocalTeamColors(prev => {
            const currentColors = [...prev[team]];
            if (type === 'primary') currentColors[0] = color;
            else currentColors[1] = color;

            const nextColors = {
                ...prev,
                [team]: currentColors
            };

            // Cambiar reactivamente en memoria en el hook central
            updateTeamColors(team, currentColors);

            // Debounce a base de datos de 500ms
            if (debounceTimerRef.current) {
                clearTimeout(debounceTimerRef.current);
            }
            debounceTimerRef.current = setTimeout(() => {
                persistColors(nextColors);
            }, 500);

            return nextColors;
        });
    }, [updateTeamColors, persistColors]);

    const [activeColorTeam, setActiveColorTeam] = useState<'home' | 'away' | null>(null);

    // Componente Modal de Selección de Color Centrado en Pantalla (Premium UI/UX)
    const ColorPickerModal = ({ team, onClose }: { team: 'home' | 'away'; onClose: () => void }) => {
        const colors = localTeamColors[team];
        const teamName = team === 'home' ? teamsInfo?.home.name : teamsInfo?.away.name;
        
        // Sincronización Obligatoria al Abrir (Reset on Open)
        const [localPrimary, setLocalPrimary] = useState(colors[0]);
        const [localSecondary, setLocalSecondary] = useState(colors[1]);
        
        const primaryInputRef = useRef<HTMLInputElement | null>(null);
        const secondaryInputRef = useRef<HTMLInputElement | null>(null);
        
        const presetColors = ["#E11D48", "#2563EB", "#16A34A", "#D97706", "#7C3AED", "#111827", "#FFFFFF", "#EA580C"];

        const handleConfirm = () => {
            // Persistir cambios al confirmar explícitamente
            handleColorChange(team, 'primary', localPrimary);
            handleColorChange(team, 'secondary', localSecondary);
            onClose();
        };

        return (
            <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                <div 
                    className="bg-white rounded-3xl p-6 shadow-2xl max-w-lg w-full border border-slate-100 flex flex-col gap-6 animate-in fade-in zoom-in duration-200 text-left pointer-events-auto"
                    onClick={(e) => e.stopPropagation()}
                >
                    {/* Encabezado */}
                    <div className="flex justify-between items-center border-b pb-3">
                        <h3 className="font-black text-slate-800 text-lg">
                            Configurar Colores - {teamName || (team === 'home' ? 'LOCAL' : 'VISITANTE')}
                        </h3>
                        <button 
                            type="button" 
                            onClick={onClose} 
                            className="text-slate-400 hover:text-slate-600 transition"
                        >
                            <X size={18} />
                        </button>
                    </div>
                    
                    {/* Cuerpo Principal (2 Columnas) */}
                    <div className="grid grid-cols-5 gap-6 items-center">
                        
                        {/* Columna Izquierda: Vista Previa Jersey Gigante */}
                        <div className="col-span-2 border-r border-slate-100 pr-6 flex flex-col items-center justify-center gap-2 shrink-0">
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Previsualización</span>
                            
                            <svg viewBox="0 0 100 100" className="w-28 h-28 drop-shadow-lg mx-auto">
                                {/* Cuerpo de la Camiseta */}
                                <path 
                                    d="M 30,20 L 70,20 L 85,35 L 75,45 L 68,38 L 68,90 L 32,90 L 32,38 L 25,45 L 15,35 Z" 
                                    fill={localPrimary} 
                                    stroke={localSecondary} 
                                    strokeWidth="2" 
                                    className="transition-all duration-300"
                                />
                                {/* Cuello */}
                                <path 
                                    d="M 40,20 A 10,10 0 0,0 60,20 Z" 
                                    fill={localSecondary} 
                                    className="transition-all duration-300"
                                />
                                {/* Borde Mangas */}
                                <path d="M 15,35 L 25,45" stroke={localSecondary} strokeWidth="3" className="transition-all duration-300" />
                                <path d="M 85,35 L 75,45" stroke={localSecondary} strokeWidth="3" className="transition-all duration-300" />
                                {/* Borde Inferior */}
                                <line x1="32" y1="90" x2="68" y2="90" stroke={localSecondary} strokeWidth="4" className="transition-all duration-300" />
                                {/* Número 10 */}
                                <text 
                                    x="50" 
                                    y="62" 
                                    textAnchor="middle" 
                                    fill={getContrastColor(localPrimary)} 
                                    className="font-black text-2xl transition-all duration-300 select-none" 
                                    fontSize="24"
                                >
                                    10
                                </text>
                            </svg>

                            <div className="flex flex-col items-center gap-0.5 mt-2">
                                <span className="text-[9px] font-bold text-slate-500 uppercase">Texto: {getContrastColor(localPrimary)}</span>
                                <div className="flex gap-1.5 items-center mt-1">
                                    <span className="w-3.5 h-3.5 rounded-full border border-slate-200" style={{ backgroundColor: localPrimary }} title="Principal"></span>
                                    <span className="w-3.5 h-3.5 rounded-full border border-slate-200" style={{ backgroundColor: localSecondary }} title="Secundario"></span>
                                </div>
                            </div>
                        </div>

                        {/* Columna Derecha: Controles de Selección */}
                        <div className="col-span-3 flex flex-col gap-4">
                            
                            {/* Sección 1: Color Primario (Fondo) */}
                            <div className="flex flex-col gap-1.5">
                                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">1. Color Primario (Fondo)</span>
                                <div className="flex items-center gap-2">
                                    <div className="flex flex-wrap gap-1.5 flex-1">
                                        {presetColors.map(color => (
                                            <button
                                                key={`prim-${color}`}
                                                type="button"
                                                onClick={() => setLocalPrimary(color)}
                                                className={`w-6 h-6 rounded-full border shadow-sm transition hover:scale-110 active:scale-95 cursor-pointer ${
                                                    localPrimary === color 
                                                        ? 'border-slate-800 ring-2 ring-slate-400 ring-offset-1 scale-105' 
                                                        : color === '#FFFFFF' ? 'border-slate-200' : 'border-transparent'
                                                }`}
                                                style={{ backgroundColor: color }}
                                                title={color}
                                            />
                                        ))}
                                    </div>
                                    <input 
                                        type="color" 
                                        ref={primaryInputRef}
                                        value={localPrimary} 
                                        onChange={(e) => setLocalPrimary(e.target.value)}
                                        className="hidden"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => primaryInputRef.current?.click()}
                                        className="px-2 py-1 bg-slate-50 hover:bg-slate-100 text-[9px] font-black text-slate-600 border border-slate-200 rounded-lg transition active:scale-95 cursor-pointer whitespace-nowrap"
                                    >
                                        + Custom
                                    </button>
                                </div>
                            </div>

                            {/* Sección 2: Color Secundario (Bordes) */}
                            <div className="flex flex-col gap-1.5">
                                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">2. Color Secundario (Bordes/Cuello)</span>
                                <div className="flex items-center gap-2">
                                    <div className="flex flex-wrap gap-1.5 flex-1">
                                        {presetColors.map(color => (
                                            <button
                                                key={`sec-${color}`}
                                                type="button"
                                                onClick={() => setLocalSecondary(color)}
                                                className={`w-6 h-6 rounded-full border shadow-sm transition hover:scale-110 active:scale-95 cursor-pointer ${
                                                    localSecondary === color 
                                                        ? 'border-slate-800 ring-2 ring-slate-400 ring-offset-1 scale-105' 
                                                        : color === '#FFFFFF' ? 'border-slate-200' : 'border-transparent'
                                                }`}
                                                style={{ backgroundColor: color }}
                                                title={color}
                                            />
                                        ))}
                                    </div>
                                    <input 
                                        type="color" 
                                        ref={secondaryInputRef}
                                        value={localSecondary} 
                                        onChange={(e) => setLocalSecondary(e.target.value)}
                                        className="hidden"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => secondaryInputRef.current?.click()}
                                        className="px-2 py-1 bg-slate-50 hover:bg-slate-100 text-[9px] font-black text-slate-600 border border-slate-200 rounded-lg transition active:scale-95 cursor-pointer whitespace-nowrap"
                                    >
                                        + Custom
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Footer */}
                    <div className="flex gap-3 justify-end border-t pt-4">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-6 py-2 bg-slate-100 hover:bg-slate-200 text-xs font-black text-slate-600 rounded-xl transition cursor-pointer uppercase tracking-wider"
                        >
                            Cancelar
                        </button>
                        <button
                            type="button"
                            onClick={handleConfirm}
                            className="px-6 py-2 bg-slate-900 hover:bg-black text-xs font-black text-white rounded-xl transition cursor-pointer uppercase tracking-wider shadow-sm"
                        >
                            Confirmar Selección
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    const [uploadingSig, setUploadingSig] = useState(false);
    const [uploadingDtSig, setUploadingDtSig] = useState(false);

    // Helper to convert Base64 DataURL from canvas to Blob for Supabase Storage Upload
    const dataURLtoBlob = (dataUrl: string): Blob => {
        const arr = dataUrl.split(',');
        const mime = arr[0].match(/:(.*?);/)?.[1] || 'image/png';
        const bstr = atob(arr[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
            u8arr[n] = bstr.charCodeAt(n);
        }
        return new Blob([u8arr], { type: mime });
    };

    // DT Signature Flow
    const [dtSignModalOpen, setDtSignModalOpen] = useState(false);
    const [dtSignStep, setDtSignStep] = useState(0); // 0: Home, 1: Away

    // --- DEBUG SYNC STATUS ---
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [lastSync, setLastSync] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);

    // --- LIVE TOAST STATE ---
    const [showLiveToast, setShowLiveToast] = useState(false);

    // --- ROSTERS VIEW ---
    const [showRostersModal, setShowRostersModal] = useState(false);
    const [fullRosters, setFullRosters] = useState<{ home: any[], away: any[] }>({ home: [], away: [] });

    // --- W.O. (WALK OVER) ---
    const [woModalOpen, setWoModalOpen] = useState(false);
    const [woWinner, setWoWinner] = useState<'home' | 'away' | null>(null);
    const [woObservations, setWoObservations] = useState('');

    // Load Lineups from DB
    const loadLineups = async () => {
        if (!matchId || matchId === 'test') return;

        try {
            let lineups: any[] | null = null;
            try {
                const { data, error } = await supabase
                    .from('match_lineups')
                    .select(`
                        team_id,
                        jersey_number,
                        is_libero,
                        is_captain,
                        player:players(id, name, number, team_id)
                    `)
                    .eq('match_id', matchId);

                if (error) console.error("Error fetching lineups (ignoring):", error);
                else lineups = data;
            } catch (e) {
                console.error("Exception fetching lineups:", e);
            }

            // Continue regardless of lineups error
            if (true) {
                // Process for Roster View
                const homeRoster: any[] = [];
                const awayRoster: any[] = [];

                // Helper to format player
                const formatPlayer = (l: any) => ({
                    id: l.player.id,
                    name: l.player.name,
                    number: l.jersey_number || l.player.number, // Prefer jersey_number from lineup
                    isLibero: l.is_libero,
                    isCaptain: l.is_captain
                });

                // Get Team IDs from metadata if available, else infer?
                // We have teamsInfo state, but it might not be ready yet.
                // However, we can group by team_id.
                // We'll rely on the fetched data to populate bench if empty.

                // We need to know which team_id is home/away.
                // Re-fetch match basic info to be sure about IDs and category
                const { data: matchData } = await supabase.from('matches').select('home_team_id, away_team_id, category_id').eq('id', matchId).single();

                if (matchData) {
                    if (lineups) {
                        lineups.forEach((l: any) => {
                            const p = formatPlayer(l);
                            // Robustness: Use player's team_id directly from the JOIN if available, otherwise lineup's team_id
                            // This handles cases where lineup was saved with Club ID but player has Team ID
                            const pTeamId = l.player?.team_id || l.team_id;

                            if (pTeamId === matchData.home_team_id) homeRoster.push(p);
                            else if (pTeamId === matchData.away_team_id) awayRoster.push(p);
                        });
                    }



                    // 2. CHECK IF EMPTY -> FETCH ALL PLAYERS (Fallback)



                    // 2. CHECK IF EMPTY -> FETCH ALL PLAYERS (Fallback)
                    if (homeRoster.length === 0) {
                        try {
                            const { data: homeSquad } = await supabase.from('squads').select('id').eq('team_id', matchData.home_team_id).eq('category_id', matchData.category_id).maybeSingle();
                            if (homeSquad) {
                                const { data: allHome, error: errH } = await supabase.from('players').select('id, name, number').eq('squad_id', homeSquad.id).eq('status', 'active');
                                if (errH) console.error("Error fetching home players:", errH);
                                if (allHome) {
                                    allHome.forEach((p: any) => homeRoster.push({
                                        id: p.id,
                                        name: p.name,
                                        number: p.number,
                                        isLibero: false,
                                        isCaptain: false
                                    }));
                                }
                            }
                        } catch (e) {
                            console.error("Exception fetching home players:", e);
                        }
                    }

                    if (awayRoster.length === 0) {
                        try {
                            const { data: awaySquad } = await supabase.from('squads').select('id').eq('team_id', matchData.away_team_id).eq('category_id', matchData.category_id).maybeSingle();
                            if (awaySquad) {
                                const { data: allAway, error: errA } = await supabase.from('players').select('id, name, number').eq('squad_id', awaySquad.id).eq('status', 'active');
                                if (errA) console.error("Error fetching away players:", errA);
                                if (allAway) {
                                    allAway.forEach((p: any) => awayRoster.push({
                                        id: p.id,
                                        name: p.name,
                                        number: p.number,
                                        isLibero: false,
                                        isCaptain: false
                                    }));
                                }
                            }
                        } catch (e) {
                            console.error("Exception fetching away players:", e);
                        }
                    }

                    // Ensure unique IDs before sorting and storing
                    const uniqueHome = homeRoster.filter((p, i, arr) => arr.findIndex(t => t.id === p.id) === i);
                    const uniqueAway = awayRoster.filter((p, i, arr) => arr.findIndex(t => t.id === p.id) === i);
                    
                    uniqueHome.sort((a, b) => a.number - b.number);
                    uniqueAway.sort((a, b) => a.number - b.number);

                    setFullRosters({ home: uniqueHome, away: uniqueAway });

                    // AUTO-POPULATE BENCH IF EMPTY (And not hydrate)
                    // We check if we have "hydrated" data.
                    // If benchHome and posHome are empty, we assume new match state.
                    // BUT: useVolleyMatch is initialized empty.
                    // Accessing state here directly?
                    // We can use the setter.
                    setBenchHome(prev => {
                        const activePos = posHome.filter(p => p !== null);
                        if (prev.length === 0 && activePos.length === 0) return uniqueHome;
                        return prev;
                    });
                    setBenchAway(prev => {
                        const activePos = posAway.filter(p => p !== null);
                        if (prev.length === 0 && activePos.length === 0) return uniqueAway;
                        return prev;
                    });
                }
            }
        } catch (err) {
            console.error("Error loading lineups:", err);
        }
    };

    // --- AUTOSAVE & REALTIME (LIVE VIEW) ---

    useEffect(() => {
        if (!matchId || matchId === 'test') return;

        const fetchMetadata = async () => {
            const { data, error } = await supabase.from('matches').select(`
                status,
                scheduled_time,
                round,
                court_name,
                cantidad_sets,
                home_team:teams!home_team_id(id, name, shield_url),
                away_team:teams!away_team_id(id, name, shield_url),
                category:categories(id, name),
                tournament:tournaments!tournament_id(gender, best_of_sets)
            `).eq('id', matchId).single();

            if (error) {
                console.error("Match metadata fetch error:", error);
            }

            if (data) {
                // Map DB status to UI Status if needed
                if (data.status === 'live' || data.status === 'en_curso') setMatchStatus('live');
                else if (data.status === 'finalizado') setMatchStatus('finished');
                else if (data.status === 'suspendido') setMatchStatus('suspended');
                else setMatchStatus('scheduled');

                // Robustly handle if Supabase returns objects or arrays for the joins
                const getJoinData = (itemData: any) => {
                    if (!itemData) return null;
                    if (Array.isArray(itemData)) return itemData[0];
                    return itemData;
                };

                const hTeam = getJoinData(data.home_team);
                const aTeam = getJoinData(data.away_team);
                const catInfo = getJoinData(data.category);
                const tournInfo = getJoinData(data.tournament);

                const getTeamInfo = (teamData: any) => {
                    const t = getJoinData(teamData);
                    return { name: t?.name || '', shield: t?.shield_url || null };
                };

                const homeInfo = getTeamInfo(data.home_team);
                const awayInfo = getTeamInfo(data.away_team);

                const rawDateStr = data.scheduled_time;

                // Formato de fecha completo: "Jue, 04 Abr"
                const formattedDate = rawDateStr
                    ? (() => {
                        const full = formatArgentinaDateLiteral(rawDateStr);
                        // Retorna solo la parte de día y mes ("Jue, 04 Abr"), sin la hora
                        const parts = full.split(',');
                        return parts.slice(0, 2).join(',').trim();
                    })()
                    : 'A CONFIRMAR';

                setTeamsInfo({
                    home: homeInfo,
                    away: awayInfo,
                    // @ts-ignore
                    category: catInfo?.name || 'Voley',
                    date: formattedDate,
                    time: rawDateStr ? formatArgentinaTimeLiteral(rawDateStr) : 'A CONFIRMAR',
                    phase: data.round || 'Fase Regular',
                    gym: data.court_name || 'Polivalente',
                    // @ts-ignore
                    gender: tournInfo?.gender || 'S/D'
                });

                // Hidratación inteligente de colores institucionales de clubes si no existía selección previa en sheet_data
                if (!teamColors) {
                    const homeResolved = resolveTeamColors(hTeam?.name, hTeam, null, true);
                    const awayResolved = resolveTeamColors(aTeam?.name, aTeam, null, false, homeResolved.primary);

                    setLocalTeamColors({
                        home: [homeResolved.primary, homeResolved.secondary],
                        away: [awayResolved.primary, awayResolved.secondary]
                    });
                }

                // Auto-fill Coaches from Squads (squads usa team_id = hTeam.id)
                if (hTeam?.id) {
                    // Traer todos los entrenadores del equipo local por team_id
                    const { data: allHomeSquads } = await supabase
                        .from('squads')
                        .select('coach_name')
                        .eq('team_id', hTeam.id);
                    const homeSet = new Set<string>();
                    allHomeSquads?.forEach(s => {
                        if (s.coach_name) homeSet.add(s.coach_name);
                    });
                    setClubCoachesHome(Array.from(homeSet));

                    // Auto-fill DT Local con el primero que encuentre
                    if (allHomeSquads && allHomeSquads.length > 0) {
                        setStaff(prev => ({
                            ...prev,
                            coachHome: prev.coachHome || allHomeSquads[0]?.coach_name || ''
                        }));
                    }
                }

                if (aTeam?.id) {
                    // Traer todos los entrenadores del equipo visitante por team_id
                    const { data: allAwaySquads } = await supabase
                        .from('squads')
                        .select('coach_name')
                        .eq('team_id', aTeam.id);
                    const awaySet = new Set<string>();
                    allAwaySquads?.forEach(s => {
                        if (s.coach_name) awaySet.add(s.coach_name);
                    });
                    setClubCoachesAway(Array.from(awaySet));

                    // Auto-fill DT Visitante
                    if (allAwaySquads && allAwaySquads.length > 0) {
                        setStaff(prev => ({
                            ...prev,
                            coachAway: prev.coachAway || allAwaySquads[0]?.coach_name || ''
                        }));
                    }
                }

                const catName = catInfo?.name || '';
                const is5SetsCategory = catName.includes('16') || catName.includes('18') || catName.toLowerCase().includes('mayor') || catName.toLowerCase().includes('primera');
                const defaultCategorySets = is5SetsCategory ? 5 : 3;
                // Precedencia estricta: cantidad_sets del partido (ej. Play-Off BO5/BO3) > best_of_sets del torneo > default por categoría
                const fetchedBestOfSets = data.cantidad_sets || tournInfo?.best_of_sets || defaultCategorySets;

                // ✅ Regla: siempre arrancar desde Set 1 si el partido NO fue iniciado todavía.
                // Solo restaurar estado previo si el partido está live o suspendido (en curso).
                if (!readOnly) {
                    const matchIsInProgress = data.status === 'live' || data.status === 'en_curso' || data.status === 'suspendido';

                    if (matchIsInProgress) {
                        // Partido ya iniciado: restaurar desde donde quedó
                        const { data: matchWithSheet } = await supabase.from('matches').select('sheet_data').eq('id', matchId).single();
                        if (matchWithSheet?.sheet_data && Object.keys(matchWithSheet.sheet_data).length > 0) {
                            hydrateMatchState(matchWithSheet.sheet_data, fetchedBestOfSets);
                        } else {
                            setAllState({ bestOfSets: fetchedBestOfSets });
                        }
                    } else {
                        // Partido PROGRAMADO (no iniciado): siempre Set 1, posiciones vacías
                        setAllState({
                            bestOfSets: fetchedBestOfSets,
                            sets: [{ number: 1, home: 0, away: 0, finished: false }],
                            currentSetIdx: 0,
                            posHome: Array(6).fill(null),
                            posAway: Array(6).fill(null),
                            servingTeam: null,
                        });
                    }
                }
            }
        };
        fetchMetadata();
        cargarArbitros(); // Load referees list for dropdowns

        // Auto-select current referee logic and load logged referee details
        const autoSelectReferee = async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (user) {
                // Find referee ID and details for this user
                const { data: ref } = await supabase.from('referees').select('*, profile:profiles(full_name)').eq('user_id', user.id).maybeSingle();
                if (ref) {
                    setLoggedReferee(ref);
                    setStaff(prev => {
                        if (!prev.ref1) {
                            return { ...prev, ref1: ref.id };
                        }
                        return prev;
                    });
                }
            }
        };
        if (!readOnly) autoSelectReferee();


        // 1. If Viewer (readOnly): Subscribe to changes
        if (readOnly) {
            // ... (Existing readOnly logic)
            const fetchState = async () => {
                const { data } = await supabase.from('matches').select(`
                    sheet_data,
                    cantidad_sets,
                    tournament:tournaments!tournament_id(best_of_sets)
                `).eq('id', matchId).single();
                if (data?.sheet_data) {
                    const getJoinData = (itemData: any) => {
                        if (!itemData) return null;
                        if (Array.isArray(itemData)) return itemData[0];
                        return itemData;
                    };
                    const tournInfo = getJoinData(data.tournament);
                    const fetchedBestOfSets = data.cantidad_sets || tournInfo?.best_of_sets || 3;
                    hydrateMatchState(data.sheet_data, fetchedBestOfSets);
                }
            };
            fetchState();

            // Polling Fallback (Every 4 seconds)
            // Ensures data freshness even if Realtime events are missed
            const intervalId = setInterval(fetchState, 4000);

            // En modo ReadOnly se inicializa directamente en closingStep=6 y closingFlow=true

            // Realtime Subscription
            const channel = supabase
                .channel(`match:${matchId}`)
                .on('postgres_changes', {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'matches',
                    filter: `id=eq.${matchId}`
                }, (payload) => {
                    // ROBUST STRATEGY: Always re-fetch the full state on update signal
                    fetchState();

                    // Update local status immediately if present
                    const newData = payload.new as any;
                    if (newData && (newData.status === 'live' || newData.status === 'en_curso')) setMatchStatus('live');
                    else if (newData && newData.status === 'finalizado') setMatchStatus('finished');
                    else if (newData && newData.status === 'suspendido') setMatchStatus('suspended');
                })
                .subscribe();

            return () => {
                supabase.removeChannel(channel);
                clearInterval(intervalId);
            };
        }
    }, [matchId, readOnly]);

    // Separate Effect for Lineups
    useEffect(() => {
        loadLineups();
    }, [matchId]);



    // Data Normalizer Helper
    const hydrateMatchState = (data: any, fallbackBestOfSets?: number) => {
        if (!data) return;

        const catMeta = data.metadata?.category || '';
        const is5SetsMeta = catMeta.includes('16') || catMeta.includes('18') || catMeta.toLowerCase().includes('mayor') || catMeta.toLowerCase().includes('primera');
        const defaultSetsMeta = is5SetsMeta ? 5 : 3;

        // Map DB snake_case to Hook camelCase
        const normalizedState = {
            bestOfSets: fallbackBestOfSets || defaultSetsMeta,
            sets: data.sets_history || data.sets,
            currentSetIdx: data.current_set_idx, // check if this matches save key
            posHome: data.pos_home || data.posHome,
            posAway: data.pos_away || data.posAway,
            benchHome: data.bench_home || data.benchHome,
            benchAway: data.bench_away || data.benchAway,
            servingTeam: data.serving_team || data.servingTeam,
            blockedPlayers: data.blocked_players || [],
            sanctionsLog: data.sanctionsLog || [],
            intermissionStartAt: data.intermission_start_at || data.intermissionStartAt || null,
            teamColors: data.teamColors || undefined
        };

        setAllState(normalizedState);

        // Restaurar variables de estado locales (Vital para el PDF Resumen)
        if (data.staff) setStaff(data.staff);
        if (data.signatures) setSignatures(data.signatures);
        if (data.observations) setObservations(data.observations);
    };

    // Handle Status Change (UI)
    const handleStatusChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
        const newStatus = e.target.value;
        if (newStatus === 'live') {
            // INTERCEPT: Require DT Signatures first
            if (!signatures.dtHome || !signatures.dtAway) {
                const confirmed = window.confirm("Para poner el partido EN VIVO, se requieren las firmas de ambos Directores Técnicos.\n\n¿Iniciar proceso de firma?");
                if (confirmed) {
                    setDtSignModalOpen(true);
                    setDtSignStep(0); // Start with Home
                }
                return; // Stop here
            }

            // Only if signed (shouldn't reach here via dropdown usually, but logic holds)
            setMatchStatus('live');
            const { error } = await supabase.from('matches').update({ status: 'en_curso' }).eq('id', matchId);
            if (error) {
                console.error("Error setting live:", error);
                alert("Error al poner en vivo: " + error.message);
                setMatchStatus('scheduled');
            }
        } else if (newStatus === 'scheduled') {
            setMatchStatus('scheduled');
            const { error } = await supabase.from('matches').update({ status: 'programado' }).eq('id', matchId);
            if (error) {
                console.error("Error scheduling:", error);
                alert("Error al quitar vivo: " + error.message);
            }
        }
    };

    // DT Signature Handlers
    const saveDtSig = async () => {
        const dataUrl = sigPadRef.current?.toDataURL() || null;
        if (!dataUrl) return;

        setUploadingDtSig(true);
        try {
            const blob = dataURLtoBlob(dataUrl);
            const isHome = dtSignStep === 0;
            const stepName = isHome ? 'dt_local' : 'dt_visitante';
            const fileName = `firmas/${matchId}/${stepName}_${Date.now()}.png`;

            const { data, error: uploadError } = await supabase.storage
                .from('match-signatures')
                .upload(fileName, blob, {
                    contentType: 'image/png',
                    upsert: true
                });

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('match-signatures')
                .getPublicUrl(fileName);

            if (isHome) {
                setSignatures(prev => ({ ...prev, dtHome: publicUrl }));
                clearSig();
                setDtSignStep(1); // Move to Away
            } else {
                const finalSignatures = { ...signatures, dtAway: publicUrl };
                setSignatures(prev => ({ ...prev, dtAway: publicUrl }));
                clearSig();
                setDtSignModalOpen(false); // Close Modal

                // AUTO START LIVE AFTER SIGNING
                setMatchStatus('live');
                const { error } = await supabase.from('matches').update({
                    status: 'en_curso',
                    sheet_data: {
                        ...allCurrentData(),
                        signatures: finalSignatures
                    }
                }).eq('id', matchId);

                if (error) alert("Error al iniciar partido: " + error.message);
                else {
                    setShowLiveToast(true);
                    setTimeout(() => setShowLiveToast(false), 1500);
                }
            }
        } catch (err: any) {
            console.error("Error al guardar firma de DT:", err);
            alert("No se pudo guardar la firma: " + err.message);
        } finally {
            setUploadingDtSig(false);
        }
    };

    // Helper to get fresh data for immediate save
    const allCurrentData = () => ({
        sets_history: sets,
        final_score: { home: sets[currentSetIdx].home, away: sets[currentSetIdx].away },
        current_set_idx: currentSetIdx,
        pos_home: posHome,
        pos_away: posAway,
        bench_home: benchHome,
        bench_away: benchAway,
        serving_team: servingTeam,
        blocked_players: blockedPlayers,
        sanctionsLog,
        staff,
        intermission_start_at: intermissionStartAt,
        teamColors: localTeamColors,
        metadata: { 
            category: teamsInfo?.category || 'Voley',
            bestOfSets
        }
    });

    const handleFinalizarEncuentro = () => {
        // 1. Validar si el set actual cumple con las condiciones para cerrarse y sigue abierto
        if (!sets[currentSetIdx].finished && canFinishSet()) {
            alert("No se puede finalizar el partido con sets abiertos que pueden ser cerrados. Por favor, presione 'Cerrar Set' primero para guardar el resultado de este set.");
            return;
        }

        // 2. Validar si el set actual sigue abierto pero NO se puede cerrar todavía
        if (!sets[currentSetIdx].finished) {
            alert("No se puede finalizar el partido porque el set actual aún está en juego y no cumple las condiciones de cierre. Si desea suspender el partido, use el botón 'Suspender'.");
            return;
        }

        // 3. Validar si alguno de los dos equipos ha alcanzado los sets reglamentarios para ganar el partido
        const homeSetsWon = sets.filter(s => s.finished && s.home > s.away).length;
        const awaySetsWon = sets.filter(s => s.finished && s.away > s.home).length;
        const targetSets = Math.ceil(bestOfSets / 2);

        if (homeSetsWon < targetSets && awaySetsWon < targetSets) {
            alert(`No se puede finalizar el partido. Se requiere que un equipo gane ${targetSets} sets (al mejor de ${bestOfSets}).\nResultado actual: Local ${homeSetsWon} - Visitante ${awaySetsWon}.`);
            return;
        }

        // 4. Si todo está correcto, iniciar el flujo de firmas
        setClosingFlow(true);
    };

    const handleIniciarPartido = async () => {
        if (!preflight.isAllDone) return;
        
        try {
            setMatchStatus('live');
            const { error } = await supabase.from('matches').update({ 
                status: 'en_curso',
                sheet_data: allCurrentData()
            }).eq('id', matchId);

            if (error) throw error;
            
            setShowLiveToast(true);
            setTimeout(() => setShowLiveToast(false), 1500);
        } catch (err: any) {
            console.error("Error al iniciar partido:", err);
            alert("No se pudo iniciar el partido: " + err.message);
        }
    };

    const handleSanction = (type: 'yellow' | 'red' | 'expulsion' | 'disqualify') => {
        if (!selectedPlayer) return;

        const sanctionData = {
            playerId: selectedPlayer.id,
            playerName: selectedPlayer.name,
            team: selectedPlayer.team as TeamSide,
            type,
            setNum: currentSetIdx + 1,
            homeScore: sets[currentSetIdx].home,
            awayScore: sets[currentSetIdx].away
        };

        if (type === 'yellow') {
            addSanction(sanctionData);
            alert(`Amonestación (Amarilla) registrada para ${selectedPlayer.name}.`);
        } else if (type === 'red') {
            if (confirm(`¿Castigo (Roja) para ${selectedPlayer.name}?\nEsto otorgará un punto y el saque al equipo contrario.`)) {
                addSanction(sanctionData);
                const opposing = selectedPlayer.team === 'home' ? 'away' : 'home';
                addPoint(opposing);
                alert(`Punto otorgado al equipo contrario.`);
            } else return;
        } else if (type === 'expulsion') {
            if (confirm(`¿Expulsión (Amarilla y Roja juntas) para ${selectedPlayer.name}?\n${selectedPlayer.isCoach ? 'Deberá retirarse del área de juego.' : 'Deberá ser sustituido y no podrá jugar el resto del SET.'}`)) {
                addSanction(sanctionData);
                if (!selectedPlayer.isCoach) blockPlayer(selectedPlayer.id, 'set');
                alert(selectedPlayer.isCoach ? `Expulsado del Set.` : `Expulsado del Set. Seleccione su reemplazo.`);
                if (!selectedPlayer.isCoach) setModalSubOpen(true);
                else { setModalActionOpen(false); setSelectedPlayer(null); }
                return;
            } else return;
        } else if (type === 'disqualify') {
            if (confirm(`¿Descalificación (Amarilla y Roja separadas) para ${selectedPlayer.name}?\n${selectedPlayer.isCoach ? 'Deberá abandonar el partido.' : 'Deberá ser sustituido y no podrá jugar el resto del PARTIDO.'}`)) {
                addSanction(sanctionData);
                if (!selectedPlayer.isCoach) blockPlayer(selectedPlayer.id, 'match');
                alert(selectedPlayer.isCoach ? `Descalificado del Partido.` : `Descalificado del Partido. Seleccione su reemplazo.`);
                if (!selectedPlayer.isCoach) setModalSubOpen(true);
                else { setModalActionOpen(false); setSelectedPlayer(null); }
                return;
            } else return;
        }
        setModalActionOpen(false);
    };

    // Auto-save logic (Referee Only)
    // Debounce to prevent too many DB writes
    // Auto-save logic (Referee Only) with Timeout Detection
    useEffect(() => {
        if (readOnly || !matchId || matchId === 'test') return;

        setSaveStatus('saving');

        // Timeout Watchdog: If saving takes > 7 seconds, alert user
        const watchdog = setTimeout(() => {
            if (saveStatus === 'saving') {
                setSaveStatus('error');
                setSaveError("La conexión es lenta o se perdió. Reintentando...");
            }
        }, 7000);
        const timeoutId = setTimeout(async () => {
            const currentSheetData = {
                // ... (existing data construction)
                sets_history: sets,
                final_score: { home: sets[currentSetIdx].home, away: sets[currentSetIdx].away },
                roster_home: [...posHome, ...benchHome].filter(p => !!p).map(p => ({ number: p!.number, name: p!.name })),
                roster_away: [...posAway, ...benchAway].filter(p => !!p).map(p => ({ number: p!.number, name: p!.name })),
                staff,
                signatures,
                observations,
                current_set_idx: currentSetIdx,
                pos_home: posHome,
                pos_away: posAway,
                bench_home: benchHome,
                bench_away: benchAway,
                serving_team: servingTeam,
                blocked_players: blockedPlayers,
                sanctionsLog,
                intermission_start_at: intermissionStartAt,
                teamColors: localTeamColors,
                warnings: warnings || [], // Telemetry warnings for post-deploy monitoring
                metadata: {
                    category: teamsInfo?.category || 'Voley',
                    competition: 'Torneo Oficial',
                    bestOfSets
                }
            };

            const { error } = await supabase
                .from('matches')
                .update({ sheet_data: currentSheetData })
                .eq('id', matchId);

            clearTimeout(watchdog); // Clear watchdog if successful

            if (error) {
                console.error("Auto-save detailed error:", error);
                setSaveStatus('error');
                setSaveError(error.message);
            } else {
                setSaveStatus('saved');
                setLastSync(new Date().toLocaleTimeString());
                setTimeout(() => setSaveStatus('idle'), 2000);
            }
        }, 2000); // 2 second debounce

        return () => { clearTimeout(timeoutId); clearTimeout(watchdog); };
    }, [sets, currentSetIdx, posHome, posAway, benchHome, benchAway, staff, signatures, observations, servingTeam, readOnly, matchId, teamsInfo, supabase, blockedPlayers, sanctionsLog, warnings, intermissionStartAt, bestOfSets]);

    // Manual Refresh for Viewers
    const handleForceRefresh = () => {
        const fetchState = async () => {
            console.log("Forcing refresh for match:", matchId);
            const { data, error } = await supabase.from('matches').select('sheet_data').eq('id', matchId).single();

            if (error) {
                console.error("Force refresh error:", error);
                alert("Error al actualizar: " + (error.message || JSON.stringify(error)));
            } else if (data?.sheet_data) {
                console.log("Force refresh data received:", data.sheet_data);
                console.log("Received Sets:", JSON.stringify(data.sheet_data.sets_history)); // DEBUG TRACE
                setAllState(data.sheet_data);
                setLastSync(new Date().toLocaleTimeString());
            } else {
                alert("No se encontraron datos para este partido.");
            }
        };
        fetchState();
    };

    async function cargarArbitros() {
        const { data } = await supabase.from('referees').select('*, profile:profiles(full_name)');
        setReferees(data || []);
    }

    // --- LÓGICA BUSCADOR (Simulada para demo) ---
    const loadAvailablePlayers = async (team: 'home' | 'away') => {
        setIsSearching(true);
        try {
            let matchData;
            let matchCategory = null;

            if (matchId === 'test') {
                // Mock match data for "test" mode
                const { data: randomTeam } = await supabase.from('teams').select('id').limit(1).single();
                const { data: randCat } = await supabase.from('categories').select('*').limit(1).single();
                matchData = {
                    home_team_id: randomTeam?.id,
                    away_team_id: randomTeam?.id,
                    category_id: randCat?.id,
                    scheduled_time: new Date().toISOString()
                };
                matchCategory = randCat;
            } else {
                const { data, error: matchErr } = await supabase.from('matches').select('home_team_id, away_team_id, category_id, scheduled_time, home_squad_id, away_squad_id').eq('id', matchId).single();
                if (matchErr || !data) throw new Error("Match data not found");
                matchData = data;
                const { data: catData } = await supabase.from('categories').select('*').eq('id', matchData.category_id).maybeSingle();
                matchCategory = catData;
            }

            const teamId = team === 'home' ? matchData.home_team_id : matchData.away_team_id;
            const squadId = team === 'home' ? matchData.home_squad_id : matchData.away_squad_id;

            let matchGender = null;
            if (squadId) {
                const { data: squadData } = await supabase.from('squads').select('gender').eq('id', squadId).maybeSingle();
                if (squadData) matchGender = squadData.gender;
            }

            const { data: clubSquadsRaw, error: squadErr } = await supabase.from('squads').select('id, category_id, gender').eq('team_id', teamId);
            if (squadErr) console.error("DEBUG SQUADS: " + squadErr.message);
            if (!clubSquadsRaw || clubSquadsRaw.length === 0) {
                setSearchResults([]);
                setIsSearching(false);
                return;
            }

            const categoryIds = Array.from(new Set(clubSquadsRaw.map(s => s.category_id).filter(Boolean)));
            const { data: categoriesData } = await supabase.from('categories').select('id, name, min_year, max_year').in('id', categoryIds);
            
            const clubSquads = clubSquadsRaw.map(squad => {
                return {
                    ...squad,
                    category: categoriesData?.find(c => c.id === squad.category_id)
                };
            });

            const squadIds = clubSquads.map(s => s.id);
            const squadMap = clubSquads.reduce((acc, squad) => {
                acc[squad.id] = { ...squad.category, gender: squad.gender };
                return acc;
            }, {} as Record<string, any>);

            const { data: players } = await supabase.from('players')
                .select('id, name, number, squad_id, team_id')
                .in('squad_id', squadIds)
                .eq('status', 'active');

            let todaysMatches: any[] | null = [];
            if (matchData.scheduled_time) {
                const day = matchData.scheduled_time.split('T')[0];
                const { data } = await supabase
                    .from('matches')
                    .select('id')
                    .gte('scheduled_time', `${day}T00:00:00Z`)
                    .lte('scheduled_time', `${day}T23:59:59Z`);
                todaysMatches = data;
            }

            const otherMatchIds = todaysMatches?.map(m => m.id).filter(id => id !== matchId) || [];
            let dailyMatchCounts: Record<string, number> = {};

            if (otherMatchIds.length > 0) {
                const { data: dailyLineups } = await supabase
                    .from('match_lineups')
                    .select('player_id')
                    .in('match_id', otherMatchIds);

                dailyLineups?.forEach(l => {
                    dailyMatchCounts[l.player_id] = (dailyMatchCounts[l.player_id] || 0) + 1;
                });
            }

            const currentRoster = team === 'home' ? [...posHome, ...benchHome] : [...posAway, ...benchAway];
            // @ts-ignore
            const existingIds = new Set(currentRoster.filter(p => !!p).map(p => p.id));

            const results = (players || []).filter(p => !existingIds.has(p.id)).map(p => {
                const playerCat = squadMap[p.squad_id] || {};
                const catName = playerCat.name || 'S/D';

                let isBlocked = false;
                let blockReason = '';

                if (dailyMatchCounts[p.id] >= 2) {
                    isBlocked = true;
                    blockReason = "Límite: 2 partidos hoy";
                } else if (matchGender && playerCat.gender && matchGender !== playerCat.gender) {
                    isBlocked = true;
                    blockReason = `Rama Diferente`;
                } else if (matchCategory?.min_year) {
                    if (!playerCat.min_year || playerCat.min_year < matchCategory.min_year) {
                        isBlocked = true;
                        blockReason = `Mayor Edad (${catName})`;
                    }
                }

                let isOtherCategory = false;
                if (!isBlocked && playerCat.id !== matchCategory?.id) {
                    isOtherCategory = true; // Mark players from different categories (e.g., younger playing up)
                }

                return {
                    ...p,
                    categoryName: catName,
                    isBlocked,
                    blockReason,
                    isOtherCategory
                };
            });

            results.sort((a, b) => {
                if (a.isBlocked !== b.isBlocked) return a.isBlocked ? 1 : -1;
                return a.name.localeCompare(b.name);
            });

            setSearchResults(results);

        } catch (error: any) {
            console.error("Error loading players:", error);
        } finally {
            setIsSearching(false);
        }
    };

    const openAddPlayerModal = (team: 'home' | 'away') => {
        setTargetTeamForAdd(team);
        setSearchTerm('');
        setSearchResults([]);
        setStagedPlayersForAdd([]);
        setModalAddPlayerOpen(true);
        loadAvailablePlayers(team);
    };

    const confirmAddPlayer = () => {
        stagedPlayersForAdd.forEach(p => addPlayerToBench(targetTeamForAdd, p));
        setModalAddPlayerOpen(false);
    };

    // --- MANEJADORES ACCIÓN ---
    const handleJerseyClick = (player: any, team: 'home' | 'away') => {
        setSelectedPlayer({ ...player, team });
        setModalActionOpen(true);
    };

    const handleSubConfirm = (playerIn: any, isException: boolean = false) => {
        if (!selectedPlayer) return;

        // Duplicate check in substitution
        const currentPos = selectedPlayer.team === 'home' ? posHome : posAway;
        const courtNumbers = currentPos.filter(p => !!p && p.id !== selectedPlayer.id).map(p => p!.number);
        
        if (courtNumbers.includes(playerIn.number)) {
            setDuplicateNumberWarning(`El número ${playerIn.number} ya está en cancha.`);
            setTimeout(() => setDuplicateNumberWarning(null), 3000);
            return;
        }

        const forceLiberoAction = subMode === 'libero';
        substitutePlayer(selectedPlayer.team, selectedPlayer.id, playerIn, forceLiberoAction);
        
        if (isException) {
            setObservations(prev => prev + (prev ? '\n' : '') + 
                `[Set ${currentSetIdx + 1}] Sustitución excepcional: Entró #${playerIn.number} ${playerIn.name} por #${selectedPlayer.number} ${selectedPlayer.name} (${selectedPlayer.team === 'home' ? 'Local' : 'Visita'}).`);
        }
        
        setModalSubOpen(false); setModalActionOpen(false); setSelectedPlayer(null); setSubMode('regular');
    };

    const handleSuspendMatch = () => {
        if(confirm("⚠️ ¿Estás seguro de que deseas SUSPENDER este partido?\n\nDeberás detallar el motivo en las observaciones y completar las firmas de la planilla.")) {
            setMatchStatus('suspended');
            setObservations(prev => prev + (prev ? '\n\n' : '') + '[PARTIDO SUSPENDIDO A LAS ' + new Date().toLocaleTimeString() + '] Razón: ');
            setClosingFlow(true);
        }
    };

    const handleWalkover = (absentTeam: 'home' | 'away') => {
        if (!woObservations.trim()) {
            alert('Debe completar las observaciones antes de confirmar el W.O.');
            return;
        }
        const winnerTeam = absentTeam === 'home' ? 'away' : 'home';
        const absentName = absentTeam === 'home' ? (teamsInfo?.home.name || 'Local') : (teamsInfo?.away.name || 'Visita');
        const winnerName = winnerTeam === 'home' ? (teamsInfo?.home.name || 'Local') : (teamsInfo?.away.name || 'Visita');

        // Construir resultado respetando bestOfSets del partido (2-0 si es a 3 sets, 3-0 si es a 5 sets)
        const woTargetSets = Math.ceil(bestOfSets / 2);
        const woSets = Array.from({ length: woTargetSets }, (_, i) => ({
            number: i + 1,
            home: winnerTeam === 'home' ? 25 : 0,
            away: winnerTeam === 'away' ? 25 : 0,
            finished: true
        }));

        // Setear estado final
        setAllState({
            sets: woSets,
            currentSetIdx: woTargetSets - 1,
        });
        setMatchStatus('finished');

        // Observaciones automáticas + lo que escribió el árbitro
        const autoObs = `[W.O.] ${absentName} no se presentó al partido. Resultado por W.O.: ${winnerName} gana ${woTargetSets}-0.`;
        setObservations(`${autoObs}\n\n${woObservations.trim()}`);

        // Actualizar estado en DB
        if (matchId && matchId !== 'test') {
            supabase.from('matches').update({ status: 'finalizado' }).eq('id', matchId);
        }

        setWoModalOpen(false);
        setClosingFlow(true);  // Va directo al flujo de cierre (observaciones + firmas + planilla)
    };

    const handleTimeout = (team: 'home' | 'away') => {
        if (timeouts[team] >= 2) {
            if (confirm(`El equipo ya consumió sus 2 tiempos muertos permitidos en este set. ¿Conceder tiempo muerto adicional/excepcional?`)) {
                requestTimeout(team);
                setObservations(prev => prev + (prev ? '\n' : '') + `[Set ${currentSetIdx + 1}] Tiempo muerto adicional/excepcional concedido al equipo ${team === 'home' ? 'Local' : 'Visitante'}.`);
                setTimeoutModal({ isOpen: true, team, timeLeft: 30 });
            }
        } else {
            requestTimeout(team);
            setTimeoutModal({ isOpen: true, team, timeLeft: 30 });
        }
    };

    // --- FIRMAS ---
    const clearSig = () => {
        const ctx = sigPadRef.current?.getContext('2d');
        if (ctx && sigPadRef.current) {
            ctx.clearRect(0, 0, sigPadRef.current.width, sigPadRef.current.height);
        }
    };
    const saveSig = async () => {
        const dataUrl = sigPadRef.current?.toDataURL() || null;
        if (!dataUrl) return;

        setUploadingSig(true);
        try {
            const blob = dataURLtoBlob(dataUrl);
            const stepNames = {
                1: 'capitan_local',
                2: 'capitan_visitante',
                3: 'primer_arbitro',
                4: 'segundo_arbitro',
                5: 'planillero'
            };
            // @ts-ignore
            const stepName = stepNames[closingStep] || 'firma';
            const fileName = `firmas/${matchId}/${stepName}_${Date.now()}.png`;

            const { data, error: uploadError } = await supabase.storage
                .from('match-signatures')
                .upload(fileName, blob, {
                    contentType: 'image/png',
                    upsert: true
                });

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('match-signatures')
                .getPublicUrl(fileName);

            if (closingStep === 1) setSignatures(p => ({ ...p, capHome: publicUrl }));
            if (closingStep === 2) setSignatures(p => ({ ...p, capAway: publicUrl }));
            if (closingStep === 3) setSignatures(p => ({ ...p, ref1: publicUrl }));
            if (closingStep === 4) setSignatures(p => ({ ...p, ref2: publicUrl }));
            if (closingStep === 5) setSignatures(p => ({ ...p, scorer: publicUrl }));

            clearSig();

            // Avanzar pasos considerando la lógica condicional del Paso 5 (2do Árbitro)
            if (closingStep === 3) {
                // Si el 2do árbitro está asignado, va a paso 4 (Firma 2do Árbitro). Si no, va directo a paso 5 (Firma Planillero).
                if (staff.ref2) {
                    setClosingStep(4);
                } else {
                    setClosingStep(5);
                }
            } else {
                setClosingStep(p => p + 1);
            }
        } catch (err: any) {
            console.error("Error al subir la firma:", err);
            alert("No se pudo subir la firma: " + err.message);
        } finally {
            setUploadingSig(false);
        }
    };

    const handleBackStep = () => {
        if (closingStep === 0) return;
        if (closingStep === 5) {
            // Si retrocedemos desde Planillero, vamos a 2do árbitro si existe, sino a 1er árbitro
            if (staff.ref2) {
                setClosingStep(4);
            } else {
                setClosingStep(3);
            }
        } else {
            setClosingStep(p => p - 1);
        }
    };
    const startDraw = (e: any) => {
        const ctx = sigPadRef.current?.getContext('2d'); if (!ctx || !sigPadRef.current) return;
        ctx.lineWidth = 2; ctx.strokeStyle = '#000';
        const rect = sigPadRef.current.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        ctx.beginPath(); ctx.moveTo(x, y);
    };
    const moveDraw = (e: any) => {
        if (e.buttons !== 1 && e.type !== 'touchmove') return;
        const ctx = sigPadRef.current?.getContext('2d'); if (!ctx || !sigPadRef.current) return;
        const rect = sigPadRef.current.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        ctx.lineTo(x, y); ctx.stroke();
    };

    // --- CÁLCULO DE SETS GANADOS ---
    const setsWonHome = sets.filter(s => s.finished && s.home > s.away).length;
    const setsWonAway = sets.filter(s => s.finished && s.away > s.home).length;

    // --- ENVÍO Y HOMOLOGACIÓN DE BASE DE DATOS ---
    const submitMatchSheet = async () => {
        if (isAdminOverride) {
            setAdminPasswordInput('');
            setHomologateError(null);
            setIsHomologateModalOpen(true);
            return;
        }

        try {
            if (!matchId || matchId === 'test') {
                alert("Modo Prueba: No hay ID de partido en la URL. (En producción esto guardaría en DB)");
                if (redirectAfterSubmit) router.push(redirectAfterSubmit);
                return;
            }

            const finalSheetData = {
                submittedAt: new Date().toISOString(),
                sets_history: sets,
                final_score: {
                    home: setsWonHome,
                    away: setsWonAway
                },
                roster_home: [...posHome, ...benchHome].filter(p => !!p).map(p => ({ number: p!.number, name: p!.name })),
                roster_away: [...posAway, ...benchAway].filter(p => !!p).map(p => ({ number: p!.number, name: p!.name })),
                staff: staff,
                signatures: signatures,
                observations: observations,
                sanctionsLog: sanctionsLog,
                teamColors: localTeamColors,
                metadata: {
                    category: teamsInfo?.category || 'Mayores',
                    gender: teamsInfo?.gender || 'Masculino',
                    competition: 'Torneo Oficial',
                    bestOfSets: bestOfSets
                }
            };

            // Si tenemos ID, guardamos en Supabase mediante Server Action aislada
            if (matchId) {
                const res = await finishLiveMatchAction(
                    matchId,
                    finalSheetData,
                    setsWonHome,
                    setsWonAway,
                    matchStatus === 'suspended' ? 'suspendido' : 'finalizado'
                );

                if (!res.success) throw new Error(res.error || "Error al cerrar partido");
            }

            alert("¡Planilla enviada correctamente a la Federación!");
            if (redirectAfterSubmit) router.push(redirectAfterSubmit);

        } catch (error: any) {
            console.error("Error:", error);
            alert("Error al guardar: " + error.message);
        }
    };

    const executeHomologation = async () => {
        if (!adminPasswordInput || !adminPasswordInput.trim()) {
            setHomologateError("Debe ingresar la contraseña de Administrador.");
            return;
        }

        setIsHomologating(true);
        setHomologateError(null);

        try {
            const finalSheetData = {
                submittedAt: new Date().toISOString(),
                sets_history: sets,
                final_score: {
                    home: setsWonHome,
                    away: setsWonAway
                },
                roster_home: [...posHome, ...benchHome].filter(p => !!p).map(p => ({ number: p!.number, name: p!.name })),
                roster_away: [...posAway, ...benchAway].filter(p => !!p).map(p => ({ number: p!.number, name: p!.name })),
                staff: staff,
                signatures: signatures,
                observations: observations,
                sanctionsLog: sanctionsLog,
                teamColors: localTeamColors,
                metadata: {
                    category: teamsInfo?.category || 'Mayores',
                    gender: teamsInfo?.gender || 'Masculino',
                    competition: 'Torneo Oficial',
                    bestOfSets: bestOfSets
                }
            };

            const res = await homologateMatchSheetAction({
                matchId,
                passwordInput: adminPasswordInput,
                finalSheetData,
                homeScore: setsWonHome,
                awayScore: setsWonAway,
                adminSignature: adminSignatureData,
                adminNotes: "Homologación y cierre administrativo de acta FVF"
            });

            if (!res.success) {
                setHomologateError(res.error || "Error al homologar la planilla.");
                setIsHomologating(false);
                return;
            }

            alert("✅ ¡Acta homologada y cerrada correctamente por Secretaría!");
            setIsHomologateModalOpen(false);
            router.push(redirectAfterSubmit || '/admin/competencias');

        } catch (err: any) {
            console.error("Error al homologar:", err);
            setHomologateError(err.message || "Error inesperado al homologar.");
        } finally {
            setIsHomologating(false);
        }
    };

    const activeBench = selectedPlayer?.team === 'home' ? benchHome : benchAway;

    // @ts-ignore
    const fullRosterHome = [...posHome, ...benchHome]
        .filter(p => p !== null)
        .filter((p, index, self) => index === self.findIndex(t => t.id === p.id))
        .sort((a, b) => a.number - b.number);
    // @ts-ignore
    const fullRosterAway = [...posAway, ...benchAway]
        .filter(p => p !== null)
        .filter((p, index, self) => index === self.findIndex(t => t.id === p.id))
        .sort((a, b) => a.number - b.number);

    const homeNumbers = fullRosterHome.map(p => p.number);
    const duplicateHomeNumbers = new Set(homeNumbers.filter((item, index) => homeNumbers.indexOf(item) !== index));
    
    const awayNumbers = fullRosterAway.map(p => p.number);
    const duplicateAwayNumbers = new Set(awayNumbers.filter((item, index) => awayNumbers.indexOf(item) !== index));



    return (
        <div className="min-h-screen bg-slate-50 font-sans text-slate-800 flex flex-col">

            {/* HEADER APP (Con Logout) */}
            <header className={`bg-white border-b border-slate-200 px-6 py-3 flex justify-between items-center shadow-sm z-20 ${closingStep === 4 ? 'hidden' : ''}`}>
                <div className="flex gap-3 items-center flex-wrap">
                    <div className="flex items-center gap-2 text-slate-600 text-xs font-bold uppercase"><Calendar size={14} /> {teamsInfo?.date || 'A CONFIRMAR'}</div>
                    <div className="flex items-center gap-2 text-slate-600 text-xs font-bold uppercase"><Clock size={14} /> {teamsInfo?.time || '- : -'}</div>
                    <div className="flex items-center gap-2 text-blue-700 text-xs font-black uppercase bg-blue-50 px-3 py-1 rounded-full border border-blue-100"><Trophy size={12} /> {teamsInfo?.phase || 'Fase Regular'}</div>
                    {teamsInfo?.category && (
                        <div className="flex items-center gap-2 text-emerald-700 text-xs font-black uppercase bg-emerald-50 px-3 py-1 rounded-full border border-emerald-100"><Users size={12} /> {teamsInfo.category}</div>
                    )}
                    <div className="flex items-center gap-2 text-orange-600 text-xs font-black uppercase bg-orange-50 px-3 py-1 rounded-full border border-orange-100">Al Mejor de {bestOfSets} Sets</div>
                    {USE_NEW_ROTATION && (
                        <div 
                            className="flex items-center gap-2 text-indigo-700 text-xs font-black uppercase bg-indigo-50 px-3 py-1 rounded-full border border-indigo-100 cursor-help"
                            title="Mejora: Rotación fluida e inmutable de jugadoras v2 activa para mayor precisión y transiciones suaves."
                        >
                            <Volleyball size={12} className="animate-pulse" /> Rotación Fluida v2
                        </div>
                    )}
                    <button onClick={() => setShowRostersModal(true)} className="flex items-center gap-2 text-slate-500 hover:text-blue-600 text-xs font-bold uppercase transition"><Users size={14} /> Planteles</button>
                </div>

                <div className="flex items-center gap-6">
                    {/* INFO SYNC */}
                    <div className="text-[10px] font-bold text-slate-400 text-right hidden md:block">
                        {readOnly ? (
                            <>
                                <div>Última act: {lastSync || '---'}</div>
                                <button onClick={handleForceRefresh} className="text-blue-500 hover:underline">Forzar Actualización</button>
                            </>
                        ) : (
                            <>
                                {saveStatus === 'saved' && <span className="text-green-500 flex items-center gap-1">Guardado <Check size={10} /></span>}
                                {saveStatus === 'error' && <span className="text-red-500" title={saveError || ''}>Error al guardar ⚠</span>}
                            </>
                        )}
                    </div>

                    {/* FLOATING SAVE INDICATOR (Referee Only) */}
                    {!readOnly && saveStatus === 'saving' && (
                        <div className="fixed bottom-6 right-6 z-50 bg-black/80 backdrop-blur-md text-white px-6 py-3 rounded-full flex items-center gap-3 shadow-2xl animate-in slide-in-from-bottom-5">
                            <RefreshCw size={18} className="animate-spin" />
                            <span className="font-bold text-sm">Guardando...</span>
                        </div>
                    )}
                    {!readOnly && saveStatus === 'error' && (
                        <div className="fixed bottom-6 right-6 z-50 bg-red-600 text-white px-6 py-3 rounded-full flex items-center gap-3 shadow-2xl animate-in slide-in-from-bottom-5">
                            <X size={18} />
                            <div className="flex flex-col">
                                <span className="font-bold text-sm">Error de Conexión</span>
                                <span className="text-[10px]">Reintentando en 5s...</span>
                            </div>
                        </div>
                    )}

                    {/* STATUS DROPDOWN */}
                    {!readOnly ? (
                        <div className="relative">
                            <select
                                value={matchStatus}
                                onChange={(e) => {
                                    if (e.target.value === 'live') {
                                        const missing = [];
                                        if (!preflight.refereesAssigned) missing.push("Designación de Árbitros");
                                        if (!preflight.r5Loaded) missing.push("Formación R5 Inicial completa (6 jugadores en cancha) para ambos equipos");
                                        if (!preflight.captainsAssigned) missing.push("Capitanes asignados en planilla para ambos equipos");
                                        if (!preflight.numbersUnique) missing.push("Números de camisetas únicos (sin duplicados)");
                                        
                                        if (missing.length > 0) {
                                            alert("No se puede iniciar el encuentro. Faltan las siguientes verificaciones previas:\n\n" + missing.map(m => `• ${m}`).join("\n"));
                                            return;
                                        }
                                    }
                                    handleStatusChange(e);
                                }}
                                className={`appearance-none bg-transparent font-black text-xs uppercase pl-3 pr-8 py-1 rounded-full cursor-pointer outline-none transition border-2 ${matchStatus === 'live'
                                    ? 'border-green-500 text-green-700 bg-green-50 animate-pulse'
                                    : 'border-slate-200 text-slate-500 hover:border-slate-300'
                                    }`}
                            >
                                <option value="scheduled">Programado</option>
                                <option value="live">En Vivo 🔴</option>
                            </select>
                            <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                                <div className={`w-2 h-2 rounded-full ${matchStatus === 'live' ? 'bg-green-500' : 'bg-slate-300'}`}></div>
                            </div>
                        </div>
                    ) : (
                        matchStatus === 'live' && (
                            <div className="flex items-center gap-2">
                                <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></span>
                                <span className="text-xs font-bold text-green-700">EN VIVO</span>
                            </div>
                        )
                    )}

                    {!readOnly && (
                        <div className="border-l border-slate-200 pl-4">
                            <LogoutButton />
                        </div>
                    )}
                </div>
            </header>

            {/* BANNER DE SUSPENSIÓN POR INACTIVIDAD (>40 MIN) */}
            {matchStatus === 'suspended' && (
                <div className="mx-2 md:mx-4 mt-2 bg-amber-950/90 border border-amber-500 text-amber-100 rounded-2xl p-4 shadow-xl flex flex-col md:flex-row items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2 z-40">
                    <div className="flex items-center gap-3">
                        <AlertTriangle className="text-amber-400 shrink-0 animate-bounce" size={28} />
                        <div className="flex flex-col">
                            <span className="font-black text-sm uppercase tracking-wider text-amber-300">
                                ⚠️ Partido Suspendido por Inactividad (&gt;40 min)
                            </span>
                            <span className="text-xs text-amber-200/90">
                                Los datos y marcadores están protegidos e intactos. Para reanudar la anotación de puntos, presione el botón a la derecha.
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleResumeMatch}
                        disabled={isResumingMatch}
                        className="px-6 py-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-xs uppercase tracking-widest rounded-xl transition shadow-lg shrink-0 cursor-pointer disabled:opacity-50"
                    >
                        {isResumingMatch ? 'Reanudando...' : 'Reanudar Partido'}
                    </button>
                </div>
            )}

            {/* ÁREA DE JUEGO */}
            <div className={`flex-1 flex flex-col overflow-y-auto md:overflow-hidden p-2 md:p-4 gap-4 ${closingStep === 4 ? 'hidden' : ''} ${isSidesSwapped ? 'md:flex-row-reverse' : 'md:flex-row'}`}>

                {/* LOCAL SIDEBAR */}
                <aside className="w-full md:w-64 shrink-0 bg-white rounded-2xl shadow-sm border border-slate-200 flex flex-col overflow-hidden order-2 md:order-1 h-[500px] md:h-auto">
                    <div 
                        className="p-4 flex flex-col items-center gap-2 relative overflow-hidden shrink-0 transition-all duration-300"
                        style={{ backgroundColor: localTeamColors.home[0] }}
                    >
                        {/* Header Logo Local */}
                        <div className="w-16 h-16 bg-white rounded-full shadow-lg z-10 flex items-center justify-center relative overflow-hidden">
                            {teamsInfo?.home.shield ? (
                                <img
                                    src={teamsInfo.home.shield}
                                    alt={teamsInfo.home.name || 'Local'}
                                    className="w-full h-full object-cover"
                                    onError={(e) => { e.currentTarget.style.display = 'none'; (e.currentTarget.nextElementSibling as HTMLElement)?.style?.setProperty('display', 'flex'); }}
                                />
                            ) : null}
                            <span
                                className="font-black text-2xl absolute inset-0 flex items-center justify-center"
                                style={{ 
                                    display: teamsInfo?.home.shield ? 'none' : 'flex',
                                    color: localTeamColors.home[0]
                                }}
                            >{teamsInfo?.home.name?.charAt(0) || 'L'}</span>
                        </div>
                        
                        <div className="flex items-center gap-2 z-10 relative">
                            <h2 
                                className="font-black text-center leading-tight transition-colors"
                                style={{ color: getContrastColor(localTeamColors.home[0]) }}
                            >
                                {teamsInfo?.home.name || 'LOCAL'}
                            </h2>
                            {!readOnly && (
                                <button 
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); setActiveColorTeam('home'); }}
                                    className="p-1 rounded-full bg-white/20 hover:bg-white/40 transition active:scale-95 cursor-pointer"
                                    title="Personalizar colores"
                                    style={{ color: getContrastColor(localTeamColors.home[0]) }}
                                >
                                    <Palette size={14} />
                                </button>
                            )}
                        </div>

                        {/* Decor */}
                        <div 
                            className="absolute inset-0 opacity-40 mix-blend-multiply transition-colors"
                            style={{ backgroundColor: localTeamColors.home[1] }}
                        ></div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-2 space-y-2">
                        {!readOnly && (
                            <button onClick={() => openAddPlayerModal('home')} className="w-full py-3 border-2 border-dashed border-slate-200 rounded-xl text-slate-400 text-xs font-bold hover:bg-slate-50 hover:text-blue-600 transition flex items-center justify-center gap-2"><Search size={16} /> + Agregar</button>
                        )}
                        {benchHome.map((p, idx) => {
                            const isDuplicated = duplicateHomeNumbers.has(p.number);
                            return (
                            <div key={`bh-${p.id || 'bh'}-${idx}`} className={`flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50 border group ${isDuplicated ? 'animate-pulse bg-yellow-50/50 border-yellow-200' : 'border-transparent hover:border-slate-100'}`}>
                                <div onClick={() => !readOnly && !(posHome.filter(p => !!p).length === 0 && sets[currentSetIdx].home === 0 && sets[currentSetIdx].away === 0) && moveToCourt('home', p)} className={`flex items-center gap-3 flex-1 ${!readOnly ? 'cursor-pointer' : ''}`}>
                                    <span className={`font-black w-6 text-right ${isDuplicated ? 'text-yellow-600' : 'text-slate-400'}`}>#{p.number}</span>
                                    <span className="font-bold text-slate-700 flex-1">{p.name}</span>
                                    {isDuplicated && <span className="bg-yellow-400 text-yellow-900 text-[9px] font-black px-1.5 py-0.5 rounded uppercase">N° Repetido</span>}
                                    {p.isLibero && <span className="bg-purple-100 text-purple-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Líbero</span>}
                                    {p.isCaptain && <span className="bg-yellow-100 text-yellow-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Capitán</span>}
                                </div>
                                {!readOnly && (
                                    <div className="flex gap-1 transition">
                                        <button onClick={(e) => { e.stopPropagation(); setSelectedPlayer({ ...p, team: 'home' }); setModalActionOpen(true); }} className="p-1 text-slate-300 hover:text-blue-500 rounded-full" title="Editar">
                                            <Edit2 size={14} />
                                        </button>
                                        <button onClick={(e) => { e.stopPropagation(); removePlayerFromMatch('home', p); }} className="p-1 text-slate-300 hover:text-red-500 rounded-full" title="Eliminar de lista">
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                )}
                            </div>
                            );
                        })}
                    </div>

                    {/* DT LOCAL INPUTS */}
                    <div className="p-3 bg-blue-50/50 border-t border-blue-100 flex flex-col gap-2 relative z-10 shrink-0 mt-auto">
                        <div className="flex justify-between items-center px-1">
                            <label className="text-[10px] font-black text-blue-600 uppercase tracking-widest">Cuerpo Técnico L</label>
                            {!readOnly && matchStatus === 'live' && staff.coachHome && (
                                <button 
                                    onClick={() => { setSelectedPlayer({ id: 'coach_home', name: staff.coachHome, team: 'home', isCoach: true, number: 'DT' }); setModalActionOpen(true); }}
                                    className="text-[10px] bg-red-100 text-red-600 hover:bg-red-200 px-2 py-0.5 rounded-md font-bold transition"
                                >
                                    Sancionar DT
                                </button>
                            )}
                        </div>
                        <input list="homeCoaches" disabled={readOnly || matchStatus !== 'scheduled'} className="w-full bg-white border border-blue-200 rounded-lg px-3 py-2 text-xs font-black text-slate-700 outline-none focus:border-blue-400 transition disabled:opacity-75 disabled:bg-slate-50" placeholder="Escribir o seleccionar DT..." value={staff.coachHome || ''} onChange={e => setStaff({ ...staff, coachHome: e.target.value })} />
                        <datalist id="homeCoaches">
                            {clubCoachesHome.map((c, i) => <option key={i} value={c} />)}
                        </datalist>
                        <div className="flex justify-between items-center px-1 mt-1">
                            <label className="text-[10px] font-black text-blue-600 uppercase tracking-widest">Ayudante</label>
                            {!readOnly && matchStatus === 'live' && staff.ayTecHome && (
                                <button 
                                    onClick={() => { setSelectedPlayer({ id: 'aytec_home', name: staff.ayTecHome, team: 'home', isCoach: true, number: 'AT' }); setModalActionOpen(true); }}
                                    className="text-[10px] bg-red-100 text-red-600 hover:bg-red-200 px-2 py-0.5 rounded-md font-bold transition"
                                >
                                    Sancionar AT
                                </button>
                            )}
                        </div>
                        <input disabled={readOnly || matchStatus !== 'scheduled'} className="w-full bg-white border border-blue-100 rounded-lg px-3 py-2 text-xs font-medium text-slate-500 outline-none focus:border-blue-400 transition mb-1 disabled:opacity-75 disabled:bg-slate-50" placeholder="Escribir Ayudante Técnico..." value={staff.ayTecHome || ''} onChange={e => setStaff({ ...staff, ayTecHome: e.target.value })} />
                    </div>
                </aside>

                {/* CENTRAL */}
                <main className="flex-1 flex flex-col gap-4 overflow-y-visible md:overflow-y-auto custom-scrollbar order-1 md:order-2">
                    <ScoreControls
                        sets={sets}
                        currentSetIdx={currentSetIdx}
                        bestOfSets={bestOfSets}
                        readOnly={readOnly}
                        matchStatus={matchStatus}
                        isSidesSwapped={isSidesSwapped}
                        isScoringBlocked={isScoringBlocked}
                        timeouts={timeouts}
                        handleAddPointWrapper={handleAddPointWrapper}
                        subtractPoint={subtractPoint}
                        handleTimeout={handleTimeout}
                        canFinishSet={canFinishSet}
                        finishSet={finishSet}
                        startNextSet={startNextSet}
                        setTimeoutModal={setTimeoutModal}
                        setServingTeam={setServingTeam}
                        setManualSideSwap={setManualSideSwap}
                        timeLeft={timeLeft}
                        intermissionStartAt={intermissionStartAt}
                        teamColors={localTeamColors}
                    />

                    <div className="grid grid-cols-2 gap-4">
                        <div className="bg-white p-2 rounded-xl border border-slate-200 flex flex-col">
                            <label className="text-[10px] font-bold text-slate-400 uppercase ml-1">1er Árbitro</label>
                            <select disabled={readOnly || matchStatus !== 'scheduled'} className="font-bold text-slate-700 bg-transparent outline-none text-sm disabled:opacity-50" value={staff.ref1 || ''} onChange={e => setStaff({ ...staff, ref1: e.target.value })}>
                                <option value="">Seleccionar...</option> {referees.map((r, idx) => <option key={`ref1-${r.id}-${idx}`} value={r.id}>{r.last_name || r.profile?.full_name} {r.first_name || ''}</option>)}
                            </select>
                        </div>
                        <div className="bg-white p-2 rounded-xl border border-slate-200 flex flex-col">
                            <label className="text-[10px] font-bold text-slate-400 uppercase ml-1">2do Árbitro</label>
                            <select disabled={readOnly || matchStatus !== 'scheduled'} className="font-bold text-slate-700 bg-transparent outline-none text-sm disabled:opacity-50" value={staff.ref2 || ''} onChange={e => setStaff({ ...staff, ref2: e.target.value })}>
                                <option value="">Opcional</option> {referees.map((r, idx) => <option key={`ref2-${r.id}-${idx}`} value={r.id}>{r.last_name || r.profile?.full_name} {r.first_name || ''}</option>)}
                            </select>
                        </div>
                    </div>

                    {/* CHECKLIST VISUAL PREFLIGHT */}
                    {matchStatus === 'scheduled' && !readOnly && (
                        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm flex flex-col gap-4">
                            <div className="flex items-center justify-between border-b pb-3">
                                <h3 className="font-black text-slate-800 text-base uppercase tracking-wider">Verificaciones Previas al Partido</h3>
                                <span className={`text-[10px] font-black px-2.5 py-1 rounded-full uppercase ${
                                    preflight.refereesAssigned && preflight.r5Loaded && preflight.captainsAssigned && preflight.numbersUnique ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
                                }`}>
                                    {preflight.refereesAssigned && preflight.r5Loaded && preflight.captainsAssigned && preflight.numbersUnique ? 'Listo para iniciar' : 'Validación pendiente'}
                                </span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                                <div className="flex items-center gap-2">
                                    <span className={preflight.refereesAssigned ? 'text-green-600 font-bold flex items-center gap-1.5' : 'text-yellow-600 font-bold flex items-center gap-1.5'}>
                                        <span className="text-base">{preflight.refereesAssigned ? '✓' : '⚠'}</span> Árbitros designados
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className={preflight.r5Loaded ? 'text-green-600 font-bold flex items-center gap-1.5' : 'text-yellow-600 font-bold flex items-center gap-1.5'}>
                                        <span className="text-base">{preflight.r5Loaded ? '✓' : '⚠'}</span> Formación R5 inicial (Local y Visita)
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className={preflight.captainsAssigned ? 'text-green-600 font-bold flex items-center gap-1.5' : 'text-yellow-600 font-bold flex items-center gap-1.5'}>
                                        <span className="text-base">{preflight.captainsAssigned ? '✓' : '⚠'}</span> Capitanes de equipo definidos
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className={preflight.numbersUnique ? 'text-green-600 font-bold flex items-center gap-1.5' : 'text-yellow-600 font-bold flex items-center gap-1.5'}>
                                        <span className="text-base">{preflight.numbersUnique ? '✓' : '⚠'}</span> Camisetas sin números duplicados
                                    </span>
                                </div>
                                <div className="flex items-center gap-2 md:col-span-2">
                                    <span className={preflight.dtSignatures ? 'text-green-600 font-bold flex items-center gap-1.5' : 'text-yellow-600 font-bold flex items-center gap-1.5'}>
                                        <span className="text-base">{preflight.dtSignatures ? '✓' : '⚠'}</span> Firmas de Directores Técnicos (se solicitan al iniciar)
                                    </span>
                                </div>
                            </div>
                            <div className="mt-2 text-center text-xs text-slate-500 font-medium bg-slate-50 py-3 px-4 rounded-xl border border-slate-100">
                                ℹ Para iniciar el encuentro, cambie el estado de **"Programado"** a **"En Vivo 🔴"** en el selector superior derecho de la cabecera.
                            </div>
                        </div>
                    )}

                    <CourtView
                        readOnly={readOnly}
                        currentSetIdx={currentSetIdx}
                        sets={sets}
                        servingTeam={servingTeam}
                        subHistory={subHistory}
                        fullRosterHome={fullRosterHome}
                        fullRosterAway={fullRosterAway}
                        posHome={posHome}
                        posAway={posAway}
                        courtPositionsHome={courtPositionsHome}
                        courtPositionsAway={courtPositionsAway}
                        isSidesSwapped={isSidesSwapped}
                        openR5={openR5}
                        handleJerseyClick={handleJerseyClick}
                        teamColors={localTeamColors}
                    />

                    <div className="flex flex-col items-center pt-8 pb-10 gap-4 w-full px-2">
                        {!readOnly && (
                            <>
                                <div className="flex justify-center items-start gap-4 md:gap-8 w-full">
                                    {/* Botón Sanciones Local */}
                                    <button 
                                        disabled={matchStatus === 'finished' || matchStatus === 'suspended'}
                                        onClick={() => { setSelectedPlayer({ id: 'team_home', name: 'Equipo Local', team: 'home', isCoach: true, number: 'EQ' }); setModalActionOpen(true); }}
                                        className="relative group border-4 border-black bg-white flex items-center justify-center w-14 h-14 rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-y-1 hover:shadow-[0px_0px_0px_0px_rgba(0,0,0,1)] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                        title="Sanciones Equipo Local"
                                    >
                                        <div className="relative w-6 h-6">
                                            <div className="absolute top-0 left-0 w-3.5 h-5 bg-yellow-400 rounded-sm border-2 border-black transform -rotate-12 origin-bottom transition-transform group-hover:-rotate-12 group-hover:scale-110"></div>
                                            <div className="absolute top-1 right-0 w-3.5 h-5 bg-red-500 rounded-sm border-2 border-black transform rotate-12 origin-bottom transition-transform group-hover:rotate-12 group-hover:scale-110 z-10"></div>
                                        </div>
                                    </button>

                                    {/* Columna Central de Botones Principales */}
                                    <div className="flex flex-col gap-3 w-48 shrink-0">
                                        <button
                                            onClick={() => { setWoWinner(null); setWoObservations(''); setWoModalOpen(true); }}
                                            className="bg-purple-700 text-white py-3 rounded-full font-bold text-sm flex items-center justify-center gap-2 shadow-lg hover:bg-purple-800 transition w-full active:scale-95"
                                        >
                                            <X size={16} /> W.O.
                                        </button>
                                        <button 
                                            onClick={handleSuspendMatch} 
                                            className="bg-orange-600 text-white py-3 rounded-full font-bold text-sm flex items-center justify-center gap-2 shadow-lg hover:bg-orange-700 transition w-full active:scale-95"
                                        >
                                            <AlertTriangle size={16} /> Suspender
                                        </button>
                                    </div>

                                    {/* Botón Sanciones Visita */}
                                    <button 
                                        disabled={matchStatus === 'finished' || matchStatus === 'suspended'}
                                        onClick={() => { setSelectedPlayer({ id: 'team_away', name: 'Equipo Visitante', team: 'away', isCoach: true, number: 'EQ' }); setModalActionOpen(true); }}
                                        className="relative group border-4 border-black bg-white flex items-center justify-center w-14 h-14 rounded-xl shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-y-1 hover:shadow-[0px_0px_0px_0px_rgba(0,0,0,1)] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                                        title="Sanciones Equipo Visitante"
                                    >
                                        <div className="relative w-6 h-6">
                                            <div className="absolute top-0 left-0 w-3.5 h-5 bg-yellow-400 rounded-sm border-2 border-black transform -rotate-12 origin-bottom transition-transform group-hover:-rotate-12 group-hover:scale-110"></div>
                                            <div className="absolute top-1 right-0 w-3.5 h-5 bg-red-500 rounded-sm border-2 border-black transform rotate-12 origin-bottom transition-transform group-hover:rotate-12 group-hover:scale-110 z-10"></div>
                                        </div>
                                    </button>
                                </div>
                                
                                {/* Botón Finalizar Encuentro (Debajo de los otros, centrado) */}
                                <button 
                                    onClick={handleFinalizarEncuentro} 
                                    className="bg-slate-900 text-white px-8 py-4 mt-2 rounded-full font-black text-sm flex items-center justify-center gap-2 shadow-lg hover:bg-black transition w-64 active:scale-95 uppercase tracking-wide"
                                >
                                    <Check size={18} /> Finalizar Encuentro
                                </button>
                            </>
                        )}
                    </div>
                </main>

                {/* VISITA SIDEBAR */}
                <aside className="w-full md:w-64 shrink-0 bg-white rounded-2xl shadow-sm border border-slate-200 flex flex-col overflow-hidden order-3 md:order-3 h-[500px] md:h-auto">
                    <div 
                        className="p-4 flex flex-col items-center gap-2 relative overflow-hidden shrink-0 transition-all duration-300"
                        style={{ backgroundColor: localTeamColors.away[0] }}
                    >
                        {/* Header Logo Visita */}
                        <div className="w-16 h-16 bg-white rounded-full shadow-lg z-10 flex items-center justify-center relative overflow-hidden">
                            {teamsInfo?.away.shield ? (
                                <img
                                    src={teamsInfo.away.shield}
                                    alt={teamsInfo.away.name || 'Visita'}
                                    className="w-full h-full object-cover"
                                    onError={(e) => { e.currentTarget.style.display = 'none'; (e.currentTarget.nextElementSibling as HTMLElement)?.style?.setProperty('display', 'flex'); }}
                                />
                            ) : null}
                            <span
                                className="font-black text-2xl absolute inset-0 flex items-center justify-center"
                                style={{ 
                                    display: teamsInfo?.away.shield ? 'none' : 'flex',
                                    color: localTeamColors.away[0]
                                }}
                            >{teamsInfo?.away.name?.charAt(0) || 'V'}</span>
                        </div>
                        
                        <div className="flex items-center gap-2 z-10 relative">
                            <h2 
                                className="font-black text-center leading-tight transition-colors"
                                style={{ color: getContrastColor(localTeamColors.away[0]) }}
                            >
                                {teamsInfo?.away.name || 'VISITA'}
                            </h2>
                            {!readOnly && (
                                <button 
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); setActiveColorTeam('away'); }}
                                    className="p-1 rounded-full bg-white/20 hover:bg-white/40 transition active:scale-95 cursor-pointer"
                                    title="Personalizar colores"
                                    style={{ color: getContrastColor(localTeamColors.away[0]) }}
                                >
                                    <Palette size={14} />
                                </button>
                            )}
                        </div>

                        {/* Decor */}
                        <div 
                            className="absolute inset-0 opacity-40 mix-blend-multiply transition-colors"
                            style={{ backgroundColor: localTeamColors.away[1] }}
                        ></div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-2 space-y-2">
                        {!readOnly && (
                            <button onClick={() => openAddPlayerModal('away')} className="w-full py-3 border-2 border-dashed border-slate-200 rounded-xl text-slate-400 text-xs font-bold hover:bg-slate-50 hover:text-red-600 transition flex items-center justify-center gap-2"><Search size={16} /> + Agregar</button>
                        )}
                        {benchAway.map((p, idx) => {
                            const isDuplicated = duplicateAwayNumbers.has(p.number);
                            return (
                            <div key={`ba-${p.id || 'ba'}-${idx}`} className={`flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50 border group ${isDuplicated ? 'animate-pulse bg-yellow-50/50 border-yellow-200' : 'border-transparent hover:border-slate-100'}`}>
                                <div onClick={() => !readOnly && !(posAway.filter(p => !!p).length === 0 && sets[currentSetIdx].home === 0 && sets[currentSetIdx].away === 0) && moveToCourt('away', p)} className={`flex items-center gap-3 flex-1 ${!readOnly ? 'cursor-pointer' : ''}`}>
                                    <span className={`font-black w-6 text-right ${isDuplicated ? 'text-yellow-600' : 'text-slate-400'}`}>#{p.number}</span>
                                    <span className="font-bold text-slate-700 flex-1">{p.name}</span>
                                    {isDuplicated && <span className="bg-yellow-400 text-yellow-900 text-[9px] font-black px-1.5 py-0.5 rounded uppercase">N° Repetido</span>}
                                    {p.isLibero && <span className="bg-purple-100 text-purple-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Líbero</span>}
                                    {p.isCaptain && <span className="bg-yellow-100 text-yellow-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Capitán</span>}
                                </div>
                                {!readOnly && (
                                    <div className="flex gap-1 transition">
                                        <button onClick={(e) => { e.stopPropagation(); setSelectedPlayer({ ...p, team: 'away' }); setModalActionOpen(true); }} className="p-1 text-slate-300 hover:text-red-500 rounded-full" title="Editar">
                                            <Edit2 size={14} />
                                        </button>
                                        <button onClick={(e) => { e.stopPropagation(); removePlayerFromMatch('away', p); }} className="p-1 text-slate-300 hover:text-red-500 rounded-full" title="Eliminar de lista">
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                )}
                            </div>
                            );
                        })}
                    </div>

                    {/* DT VISITA INPUTS */}
                    <div className="p-3 bg-red-50/50 border-t border-red-100 flex flex-col gap-2 relative z-10 shrink-0 mt-auto">
                        <div className="flex justify-between items-center px-1">
                            <label className="text-[10px] font-black text-red-600 uppercase tracking-widest">Cuerpo Técnico V</label>
                            {!readOnly && matchStatus === 'live' && staff.coachAway && (
                                <button 
                                    onClick={() => { setSelectedPlayer({ id: 'coach_away', name: staff.coachAway, team: 'away', isCoach: true, number: 'DT' }); setModalActionOpen(true); }}
                                    className="text-[10px] bg-red-100 text-red-600 hover:bg-red-200 px-2 py-0.5 rounded-md font-bold transition"
                                >
                                    Sancionar DT
                                </button>
                            )}
                        </div>
                        <input list="awayCoaches" disabled={readOnly || matchStatus !== 'scheduled'} className="w-full bg-white border border-red-200 rounded-lg px-3 py-2 text-xs font-black text-slate-700 outline-none focus:border-red-400 transition disabled:opacity-75 disabled:bg-slate-50" placeholder="Escribir o seleccionar DT..." value={staff.coachAway || ''} onChange={e => setStaff({ ...staff, coachAway: e.target.value })} />
                        <datalist id="awayCoaches">
                            {clubCoachesAway.map((c, i) => <option key={i} value={c} />)}
                        </datalist>
                        <div className="flex justify-between items-center px-1 mt-1">
                            <label className="text-[10px] font-black text-red-600 uppercase tracking-widest">Ayudante</label>
                            {!readOnly && matchStatus === 'live' && staff.ayTecAway && (
                                <button 
                                    onClick={() => { setSelectedPlayer({ id: 'aytec_away', name: staff.ayTecAway, team: 'away', isCoach: true, number: 'AT' }); setModalActionOpen(true); }}
                                    className="text-[10px] bg-red-100 text-red-600 hover:bg-red-200 px-2 py-0.5 rounded-md font-bold transition"
                                >
                                    Sancionar AT
                                </button>
                            )}
                        </div>
                        <input disabled={readOnly || matchStatus !== 'scheduled'} className="w-full bg-white border border-red-100 rounded-lg px-3 py-2 text-xs font-medium text-slate-500 outline-none focus:border-red-400 transition mb-1 disabled:opacity-75 disabled:bg-slate-50" placeholder="Escribir Ayudante Técnico..." value={staff.ayTecAway || ''} onChange={e => setStaff({ ...staff, ayTecAway: e.target.value })} />
                    </div>
                </aside>
            </div>

            <R5Modal
                team="home"
                isOpen={showR5ModalHome}
                onClose={() => setShowR5ModalHome(false)}
                bench={benchHome}
                teamsInfo={teamsInfo}
                currentSetNumber={sets[currentSetIdx].number}
                confirmR5Lineup={confirmR5Lineup}
                teamColors={localTeamColors}
            />
            <R5Modal
                team="away"
                isOpen={showR5ModalAway}
                onClose={() => setShowR5ModalAway(false)}
                bench={benchAway}
                teamsInfo={teamsInfo}
                currentSetNumber={sets[currentSetIdx].number}
                confirmR5Lineup={confirmR5Lineup}
                teamColors={localTeamColors}
            />

            {/* --- MODALES ANTIGUOS --- */}
            {modalActionOpen && selectedPlayer && (
                <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center z-50 backdrop-blur-sm">
                    <div className="bg-white p-6 rounded-3xl shadow-2xl w-80">
                        {matchStatus === 'scheduled' && !selectedPlayer?.isCoach ? (
                            <>
                                <h3 className="text-center font-black text-xl mb-4 text-slate-800">Editar Jugador</h3>
                                <div className="flex flex-col gap-3 mb-4">
                                    <div className="flex justify-between items-center bg-slate-50 p-3 rounded-xl border border-slate-100">
                                        <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Camiseta</label>
                                        <input type="number"
                                            value={selectedPlayer.number}
                                            onChange={(e) => setSelectedPlayer({ ...selectedPlayer, number: parseInt(e.target.value) || 0 })}
                                            className="w-16 p-1 border-b-2 border-slate-300 bg-transparent text-center font-black text-xl outline-none focus:border-blue-600 transition"
                                        />
                                    </div>
                                    <div className="flex justify-between items-center bg-slate-50 p-3 rounded-xl border border-slate-100 cursor-pointer" onClick={() => setSelectedPlayer({ ...selectedPlayer, isLibero: !selectedPlayer.isLibero })}>
                                        <label className="text-xs font-bold text-slate-500 uppercase tracking-widest cursor-pointer">Líbero</label>
                                        <div className={`w-10 h-6 flex items-center bg-slate-300 rounded-full p-1 duration-300 ease-in-out cursor-pointer ${selectedPlayer.isLibero ? 'bg-purple-500' : ''}`}>
                                            <div className={`bg-white w-4 h-4 rounded-full shadow-md transform duration-300 ease-in-out ${selectedPlayer.isLibero ? 'translate-x-4' : ''}`}></div>
                                        </div>
                                    </div>
                                    <div className="flex justify-between items-center bg-slate-50 p-3 rounded-xl border border-slate-100 cursor-pointer" onClick={() => setSelectedPlayer({ ...selectedPlayer, isCaptain: !selectedPlayer.isCaptain })}>
                                        <label className="text-xs font-bold text-slate-500 uppercase tracking-widest cursor-pointer">Capitán/a</label>
                                        <div className={`w-10 h-6 flex items-center bg-slate-300 rounded-full p-1 duration-300 ease-in-out cursor-pointer ${selectedPlayer.isCaptain ? 'bg-yellow-500' : ''}`}>
                                            <div className={`bg-white w-4 h-4 rounded-full shadow-md transform duration-300 ease-in-out ${selectedPlayer.isCaptain ? 'translate-x-4' : ''}`}></div>
                                        </div>
                                    </div>
                                </div>
                                <div className="flex flex-col gap-2">
                                    <button onClick={() => {
                                        const team = selectedPlayer.team;
                                        // Validar cantidad de capitanes
                                        if (selectedPlayer.isCaptain) {
                                            const currentBench = team === 'home' ? benchHome : benchAway;
                                            const currentPos = team === 'home' ? posHome : posAway;
                                            const allPlayers = [...currentBench, ...currentPos].filter(p => !!p);
                                            const captainsCount = allPlayers.filter(p => p!.isCaptain && p!.id !== selectedPlayer.id).length;
                                            if (captainsCount >= 2) {
                                                alert("¡Atención! Ya hay 2 capitanas marcadas en este equipo. El sistema no permite más de 2 capitanas simultáneas según reglas. Desmarque otra capitana primero.");
                                                return;
                                            }
                                        }

                                        if (team === 'home') {
                                            setBenchHome(prev => prev.map(p => p.id === selectedPlayer.id ? selectedPlayer : p).sort((a, b) => a.number - b.number));
                                            setPosHome(prev => prev.map(p => p?.id === selectedPlayer.id ? selectedPlayer : p));
                                        } else {
                                            setBenchAway(prev => prev.map(p => p.id === selectedPlayer.id ? selectedPlayer : p).sort((a, b) => a.number - b.number));
                                            setPosAway(prev => prev.map(p => p?.id === selectedPlayer.id ? selectedPlayer : p));
                                        }
                                        setModalActionOpen(false);
                                    }} className="w-full bg-blue-600 hover:bg-blue-700 transition text-white font-black py-3 rounded-xl shadow-md">Guardar Cambios</button>

                                    <button onClick={() => { removeFromCourt(selectedPlayer.team, selectedPlayer); setModalActionOpen(false); setSelectedPlayer(null); }} className="w-full bg-slate-50 text-slate-800 py-3 rounded-xl font-black flex items-center justify-center gap-2 hover:bg-red-50 hover:text-red-600 border border-slate-200 transition">Sacar de Cancha</button>
                                </div>
                            </>
                        ) : (
                            <>
                                {selectedPlayer.isCoach ? (
                                    <h3 className="text-center font-black text-2xl mb-6 text-slate-800 text-shadow-sm">{selectedPlayer.name || 'Cuerpo Técnico'}</h3>
                                ) : (
                                    <h3 className="text-center font-black text-4xl mb-6 text-slate-800 text-shadow-sm">#{selectedPlayer.number}</h3>
                                )}
                                <div className="flex flex-col gap-3">
                                    {!selectedPlayer.isCoach && (
                                        <>
                                            <button onClick={() => { setSubMode('regular'); setModalSubOpen(true); }} className="bg-blue-50 text-blue-700 py-4 rounded-2xl font-black flex items-center justify-center gap-2 hover:bg-blue-100 transition shadow-sm border border-blue-200"><RefreshCw size={18} /> Sustitución</button>
                                            
                                            <button onClick={() => { setSubMode('libero'); setModalSubOpen(true); }} className="bg-purple-50 text-purple-700 py-4 rounded-2xl font-black flex items-center justify-center gap-2 hover:bg-purple-100 transition shadow-sm border border-purple-200"><RefreshCw size={18} /> Reemplazo por el Líbero</button>
                                        </>
                                    )}

                                    <div className="grid grid-cols-2 gap-2 mt-2">
                                        <button onClick={() => handleSanction('yellow')} className="bg-yellow-400 text-yellow-900 py-3 rounded-2xl font-black shadow-sm uppercase text-xs tracking-wide active:scale-95 transition">Amarilla<br /><span className="text-[9px] font-bold opacity-75 leading-none block">Advertencia</span></button>
                                        <button onClick={() => handleSanction('red')} className="bg-red-600 text-white py-3 rounded-2xl font-black shadow-sm uppercase text-xs tracking-wide active:scale-95 transition">Roja<br /><span className="text-[9px] font-bold opacity-75 leading-none block">Punto Rival</span></button>
                                        <button onClick={() => handleSanction('expulsion')} className="bg-gradient-to-r from-yellow-400 to-red-600 text-white py-3 rounded-2xl font-black shadow-sm uppercase text-xs tracking-wide active:scale-95 transition flex flex-col items-center justify-center"><span className="leading-tight">A+R Juntas</span><span className="text-[9px] font-bold text-white/90 leading-none">Expulsión Set</span></button>
                                        <button onClick={() => handleSanction('disqualify')} className="bg-slate-800 text-white border-2 border-red-500 py-3 rounded-2xl font-black shadow-sm uppercase text-xs tracking-wide active:scale-95 transition flex flex-col items-center justify-center"><span className="leading-tight text-red-500">A+R Sep.</span><span className="text-[9px] font-bold text-slate-300 leading-none">Descalificado</span></button>
                                    </div>
                                </div>
                            </>
                        )}
                        <button onClick={() => setModalActionOpen(false)} className="mt-6 w-full text-slate-400 font-bold hover:text-slate-600 transition uppercase text-xs tracking-wider">Cancelar y Volver</button>
                    </div>
                </div>
            )}
            {modalSubOpen && (
                <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center z-[60] backdrop-blur-sm">
                    <div className="bg-white p-6 rounded-3xl shadow-2xl w-96 max-h-[90vh] flex flex-col">
                        <h3 className="font-black text-lg mb-4 text-slate-800 flex justify-between items-center">
                            <div className="flex flex-col">
                                <span>Elegir Suplente</span>
                                <span className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">Sustituir a #{selectedPlayer?.number}</span>
                            </div>
                            {selectedPlayer && (
                                <span className="text-xs bg-slate-100 px-3 py-1.5 rounded-xl text-slate-500 font-black border border-slate-100 shadow-sm uppercase tracking-tighter">Cambios: {subsCount[selectedPlayer.team as 'home' | 'away']}/6</span>
                            )}
                        </h3>
                        <div className="flex-1 overflow-y-auto space-y-2 custom-scrollbar pr-1">
                            {(() => {
                                if (!activeBench || activeBench.length === 0) return <p className="text-center text-slate-400 mt-10">No hay suplentes disponibles.</p>;

                                const isStrictCategory = !['minivoley', 'sub-12'].some(cat => teamsInfo?.category.toLowerCase().includes(cat));

                                const getPlayerSubStatus = (player: any) => {
                                    if (subMode === 'libero') return { allowed: true, reason: '' };
                                    if (!selectedPlayer || !isStrictCategory || player.isLibero) return { allowed: true, reason: '' };
                                    const team = selectedPlayer.team;
                                    if (subsCount[team as 'home' | 'away'] >= 6) return { allowed: false, reason: 'Límite 6 cambios' };

                                    const history = subHistory.filter(h => h.team === team && !h.isLiberoAction);
                                    
                                    // Comprobamos el historial del jugador que ENTRA
                                    const playerHistory = history.filter(h => h.playerInId === player.id || h.playerOutId === player.id);
                                    if (playerHistory.length > 0) {
                                        const paired = playerHistory.every(h => 
                                            (h.playerInId === player.id && h.playerOutId === selectedPlayer.id) || 
                                            (h.playerOutId === player.id && h.playerInId === selectedPlayer.id)
                                        );
                                        if (!paired) return { allowed: false, reason: 'Bloqueado (Emparejamiento)' };
                                    }

                                    // Comprobamos el historial del jugador que SALE
                                    const selectedHistory = history.filter(h => h.playerInId === selectedPlayer.id || h.playerOutId === selectedPlayer.id);
                                    if (selectedHistory.length > 0) {
                                        const paired = selectedHistory.every(h => 
                                            (h.playerInId === player.id && h.playerOutId === selectedPlayer.id) || 
                                            (h.playerOutId === player.id && h.playerInId === selectedPlayer.id)
                                        );
                                        if (!paired) return { allowed: false, reason: 'Bloqueado (Emparejamiento)' };
                                    }

                                    return { allowed: true, reason: '' };
                                };

                                let filteredBench = activeBench.filter(p => !blockedPlayers.find(bp => bp.id === p.id));
                                if (subMode === 'libero') {
                                    if (!selectedPlayer?.isLibero) {
                                        filteredBench = filteredBench.filter(p => p.isLibero);
                                    } else {
                                        filteredBench = filteredBench.filter(p => !p.isLibero);
                                    }
                                }

                                return filteredBench.map((p, idx) => {
                                    const status = getPlayerSubStatus(p);
                                    return (
                                        <div key={`fb-${p.id || 'fb'}-${idx}`} className={`p-4 border-2 rounded-[1.25rem] flex flex-col gap-2 transition-all duration-200 ${status.allowed ? 'border-slate-50 bg-white shadow-sm hover:border-blue-300 hover:shadow-md cursor-pointer group' : 'border-red-50 bg-red-50/20'}`}>
                                            <div className="flex gap-4 items-center justify-between" onClick={() => status.allowed && handleSubConfirm(p)}>
                                                <div className="flex items-center gap-3">
                                                    <span className={`w-11 h-11 rounded-xl flex items-center justify-center font-black text-lg transition-colors ${status.allowed ? 'bg-slate-100 text-slate-700 group-hover:bg-blue-600 group-hover:text-white' : 'bg-red-100 text-red-700'}`}>{p.number}</span> 
                                                    <div className="flex flex-col">
                                                        <span className={`font-bold text-base leading-tight ${status.allowed ? 'text-slate-700' : 'text-red-800'}`}>{p.name}</span>
                                                        <div className="flex gap-1.5 mt-1">
                                                            {p.isLibero && <span className="bg-purple-100 text-purple-700 text-[9px] font-black px-2 py-0.5 rounded-md uppercase tracking-wider">Líbero</span>}
                                                            {p.isCaptain && <span className="bg-yellow-100 text-yellow-700 text-[9px] font-black px-2 py-0.5 rounded-md uppercase tracking-wider">Capitán</span>}
                                                        </div>
                                                    </div>
                                                </div>
                                                {status.allowed && (
                                                    <div className="flex items-center gap-1.5 text-[10px] font-black bg-slate-100 text-slate-500 group-hover:bg-blue-500 group-hover:text-white px-3 py-1.5 rounded-full uppercase tracking-wider transition-colors">
                                                        <RefreshCw size={12} />
                                                        Entra por #{selectedPlayer?.number}
                                                    </div>
                                                )}
                                            </div>
                                            {!status.allowed && (
                                                <div className="flex flex-col gap-2 mt-1 pt-2 border-t border-red-100/50">
                                                    <div className="flex justify-between items-center">
                                                        <span className="text-[10px] uppercase font-black text-red-500 bg-red-100/50 px-2.5 py-1 rounded-full shadow-sm tracking-widest">{status.reason}</span>
                                                        <button onClick={() => {
                                                            if(confirm(`¿Desea FORZAR esta sustitución de forma EXCEPCIONAL (Ej: Lesión)?\n\nEsto ignorará la regla y quedará registrado en las observaciones del partido.`)) {
                                                                handleSubConfirm(p, true);
                                                            }
                                                        }} className="text-[10px] bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 rounded-xl font-black shadow-md transition active:scale-95 uppercase tracking-wide">Forzar Excepción</button>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                });
                            })()}
                        </div>
                        <button onClick={() => setModalSubOpen(false)} className="mt-4 text-slate-400 font-bold hover:text-slate-600 py-2">Cancelar Operación</button>
                    </div>
                </div>
            )}
            {/* --- MODAL DESCANSO ENTRE SETS --- */}
            <IntermissionModal
                isOpen={timeoutModal.isOpen && timeoutModal.team === 'set_break'}
                team={timeoutModal.team}
                timeLeft={timeoutModal.timeLeft}
                audioBlockedWarning={audioBlockedWarning}
                isIntermissionMinimized={isIntermissionMinimized}
                setIsIntermissionMinimized={setIsIntermissionMinimized}
                onClose={() => {
                    setTimeoutModal({ isOpen: false, team: null, timeLeft: 0 });
                    setIntermissionStartAt(null);
                    clearAlarm();
                }}
                currentSetNumber={sets[currentSetIdx].number}
            />

            {/* --- MODAL TIEMPO MUERTO SIMPLE --- */}
            {timeoutModal.isOpen && timeoutModal.team !== 'set_break' && (
                <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 pointer-events-auto transition-all duration-300">
                    <div className="bg-white rounded-[2rem] w-full max-w-md overflow-hidden shadow-[0_20px_60px_-15px_rgba(0,0,0,0.5)] border border-white/20 pointer-events-auto flex flex-col animate-in zoom-in duration-300">
                        <div className={`p-6 flex justify-between items-center text-white bg-gradient-to-r ${
                            timeoutModal.team === 'home' ? 'from-blue-500 to-blue-700' : 'from-red-500 to-red-700'
                        }`}>
                            <div className="flex flex-col text-left">
                                <h3 className="font-black uppercase tracking-wider text-xl">TIEMPO MUERTO</h3>
                                <div className="text-xs font-bold text-white/90 uppercase tracking-widest mt-1">
                                    {`Equipo ${timeoutModal.team === 'home' ? teamsInfo?.home.name : teamsInfo?.away.name}`}
                                </div>
                            </div>
                            <button 
                                onClick={() => setTimeoutModal({ isOpen: false, team: null, timeLeft: 0 })} 
                                className="text-white/80 hover:text-white bg-white/10 hover:bg-white/20 rounded-full p-2 transition"
                            >
                                <X size={20} />
                            </button>
                        </div>
                        <div className="text-center bg-slate-50 relative overflow-hidden transition-all duration-300 p-8">
                            <div className="absolute top-0 left-0 w-full h-1 bg-slate-200">
                                <div className={`h-full ${
                                    timeoutModal.team === 'home' ? 'bg-blue-500' : 'bg-red-500'
                                } transition-all duration-500 ease-linear`} style={{ width: `${(timeoutModal.timeLeft / 30) * 100}%` }}></div>
                            </div>
                            
                            {timeoutModal.timeLeft === 0 ? (
                                <div className="animate-pulse flex flex-col items-center justify-center rounded-xl p-3 mt-2 mb-2 text-red-600">
                                    <p className="font-black uppercase tracking-widest text-xl mb-1">¡TIEMPO CUMPLIDO!</p>
                                    <p className="font-bold uppercase text-sm text-slate-500">DEBE REANUDARSE EL PARTIDO</p>
                                </div>
                            ) : (
                                <div className="flex items-center justify-center gap-3">
                                    <div className="font-black tabular-nums tracking-tighter drop-shadow-sm text-8xl md:text-9xl text-slate-800 mb-2">
                                        00:{timeoutModal.timeLeft.toString().padStart(2, '0')}
                                    </div>
                                </div>
                            )}
                            {timeoutModal.timeLeft > 0 && (
                                <p className="text-slate-400 font-bold uppercase tracking-widest text-xs mt-4">Cronómetro en marcha</p>
                            )}
                        </div>
                        <div className="p-4 bg-white border-t border-slate-100 flex gap-2">
                            <button 
                                onClick={() => setTimeoutModal({ isOpen: false, team: null, timeLeft: 0 })} 
                                className={`w-full py-4 rounded-xl font-black text-white text-lg uppercase tracking-wider transition active:scale-[0.98] ${
                                    timeoutModal.timeLeft === 0 ? 'bg-slate-800 hover:bg-slate-900 shadow-lg' : 'bg-slate-200 text-slate-400 hover:bg-slate-300'
                                }`}
                            >
                                {timeoutModal.timeLeft === 0 ? 'Cerrar y Continuar' : 'Cancelar Tiempo'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            
            {/* --- MODAL W.O. (WALK OVER) --- */}
            {woModalOpen && (
                <div className="fixed inset-0 bg-slate-900/70 z-[90] flex items-center justify-center p-4 backdrop-blur-sm">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden">
                        {/* Header */}
                        <div className="bg-purple-700 p-5 text-white text-center">
                            <div className="text-3xl font-black tracking-widest mb-1">W.O.</div>
                            <div className="text-sm font-bold opacity-80 uppercase tracking-wider">Walk Over — Equipo Ausente</div>
                        </div>

                        <div className="p-6 flex flex-col gap-5">
                            {/* Paso 1: seleccionar equipo ausente */}
                            <div>
                                <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-3">¿Qué equipo no se presentó?</p>
                                <div className="grid grid-cols-2 gap-3">
                                    <button
                                        onClick={() => setWoWinner('home')}  // Local no se presentó
                                        className={`p-4 rounded-2xl border-2 font-black text-sm transition flex flex-col items-center gap-1 ${
                                            woWinner === 'home'
                                                ? 'border-blue-600 bg-blue-50 text-blue-700'
                                                : 'border-slate-200 hover:border-blue-300 text-slate-600'
                                        }`}
                                    >
                                        {teamsInfo?.home.shield && (
                                            <img src={teamsInfo.home.shield} className="w-10 h-10 object-contain rounded-full" onError={e => e.currentTarget.style.display='none'} />
                                        )}
                                        <span>Local</span>
                                        <span className="text-[10px] font-bold text-slate-400">{teamsInfo?.home.name || 'LOCAL'}</span>
                                    </button>
                                    <button
                                        onClick={() => setWoWinner('away')}  // Visita no se presentó
                                        className={`p-4 rounded-2xl border-2 font-black text-sm transition flex flex-col items-center gap-1 ${
                                            woWinner === 'away'
                                                ? 'border-red-600 bg-red-50 text-red-700'
                                                : 'border-slate-200 hover:border-red-300 text-slate-600'
                                        }`}
                                    >
                                        {teamsInfo?.away.shield && (
                                            <img src={teamsInfo.away.shield} className="w-10 h-10 object-contain rounded-full" onError={e => e.currentTarget.style.display='none'} />
                                        )}
                                        <span>Visita</span>
                                        <span className="text-[10px] font-bold text-slate-400">{teamsInfo?.away.name || 'VISITA'}</span>
                                    </button>
                                </div>
                                {woWinner && (
                                    <div className="mt-3 text-center text-xs font-black text-purple-700 bg-purple-50 px-4 py-2 rounded-xl border border-purple-200">
                                        ✅ Gana: {woWinner === 'home' ? (teamsInfo?.away.name || 'Visita') : (teamsInfo?.home.name || 'Local')} — Resultado 3-0
                                    </div>
                                )}
                            </div>

                            {/* Paso 2: observaciones obligatorias */}
                            <div>
                                <label className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2 block">
                                    Observaciones del Árbitro <span className="text-red-500">*</span>
                                </label>
                                <textarea
                                    rows={4}
                                    placeholder="Ej: El equipo Local no se hizo presente a los 30 minutos de la hora pactada. Se aguardó el tiempo reglamentario..."
                                    value={woObservations}
                                    onChange={e => setWoObservations(e.target.value)}
                                    className={`w-full border-2 rounded-xl px-3 py-2 text-sm text-slate-700 outline-none resize-none transition ${
                                        woObservations.trim() ? 'border-green-400 focus:border-green-500' : 'border-slate-200 focus:border-purple-400'
                                    }`}
                                />
                                {!woObservations.trim() && (
                                    <p className="text-[10px] text-red-500 font-bold mt-1">Campo obligatorio para proceder.</p>
                                )}
                            </div>

                            {/* Botones de acción */}
                            <div className="flex flex-col gap-2">
                                <button
                                    disabled={!woWinner || !woObservations.trim()}
                                    onClick={() => woWinner && handleWalkover(woWinner)}
                                    className="w-full bg-purple-700 hover:bg-purple-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black py-4 rounded-2xl text-sm shadow-lg transition flex items-center justify-center gap-2"
                                >
                                    <Check size={18} /> Confirmar W.O. y Cerrar Planilla
                                </button>
                                <button
                                    onClick={() => setWoModalOpen(false)}
                                    className="w-full text-slate-400 hover:text-slate-600 font-bold py-2 text-xs uppercase tracking-wider transition"
                                >
                                    Cancelar y Volver
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* --- DT SIGNATURE MODAL --- */}
            {dtSignModalOpen && !readOnly && (
                <div className="fixed inset-0 bg-slate-900/80 z-[100] flex flex-col items-center justify-center p-4 backdrop-blur-sm">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col">
                        <div className="bg-blue-600 p-4 text-white font-black text-center text-xl uppercase tracking-widest">
                            Firma del DT {dtSignStep === 0 ? 'LOCAL' : 'VISITA'}
                        </div>
                        <div className="p-4 bg-slate-100 text-center text-sm font-bold text-slate-500">
                            {dtSignStep === 0 ? teamsInfo?.home.name : teamsInfo?.away.name}
                        </div>

                        <div className="h-64 bg-white relative touch-none cursor-crosshair border-y-2 border-slate-200">
                            <canvas
                                ref={sigPadRef}
                                className="w-full h-full"
                                width={600}
                                height={256}
                                onMouseDown={startDraw}
                                onMouseMove={moveDraw}
                                onTouchStart={startDraw}
                                onTouchMove={moveDraw}
                            />
                            <p className="absolute bottom-4 left-0 right-0 text-center text-slate-200 font-black text-4xl pointer-events-none select-none">FIRMAR AQUÍ</p>
                        </div>

                        <div className="p-4 flex gap-4 justify-between bg-slate-50">
                            <button onClick={clearSig} className="px-6 py-3 border-2 border-slate-200 rounded-xl font-bold text-slate-500 hover:bg-slate-100">Borrar</button>
                            <button onClick={saveDtSig} className="px-8 py-3 bg-green-600 text-white rounded-xl font-bold shadow-lg hover:bg-green-500 transition">
                                {dtSignStep === 0 ? 'Siguiente (Firma Visitante)' : 'Confirmar e Iniciar Partido 🔴'}
                            </button>
                        </div>
                        <button onClick={() => setDtSignModalOpen(false)} className="py-2 text-xs font-bold text-slate-400 hover:text-red-500">Cancelar y Volver</button>
                    </div>
                </div>
            )}

            {modalAddPlayerOpen && (
                <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center z-[80] backdrop-blur-sm p-4">
                    <div className="bg-white p-6 rounded-3xl shadow-2xl w-full max-w-2xl flex flex-col">
                        <div className="flex justify-between items-center mb-4 pb-4 border-b border-slate-100">
                            <h3 className="font-black text-xl text-slate-800 flex items-center gap-2">
                                <Users size={24} className="text-blue-500" /> Convocar Jugadoras
                            </h3>
                            <button onClick={() => setModalAddPlayerOpen(false)} className="bg-slate-100 hover:bg-slate-200 p-2 rounded-full transition">
                                <X size={20} className="text-slate-500" />
                            </button>
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            {/* LEFT COLUMN: SEARCH & LIST */}
                            <div className="md:col-span-2 flex flex-col h-[350px]">
                                <form onSubmit={e => e.preventDefault()} className="mb-3">
                                    <input 
                                        className="w-full border-2 border-slate-200 rounded-xl px-4 py-3 text-sm font-bold outline-none border-blue-500 focus:ring-4 focus:ring-blue-100 transition shadow-sm" 
                                        placeholder="🔍 Buscar por Apellido..." 
                                        value={searchTerm} 
                                        onChange={e => setSearchTerm(e.target.value)} 
                                        autoFocus 
                                    />
                                </form>
                                <div className="flex-1 overflow-y-auto space-y-2 pr-2 custom-scrollbar bg-white rounded-xl">
                                    {isSearching && <p className="text-center text-slate-400 text-sm py-4 font-bold">Buscando en padrón...</p>}
                                    {!isSearching && searchResults.length === 0 && (
                                        <div className="text-center text-slate-400 text-xs py-10 flex flex-col items-center gap-2 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                                            <span className="text-3xl opacity-50">📋</span>
                                            <p className="font-bold">No se encontraron jugadoras libres.</p>
                                        </div>
                                    )}
                                    {searchResults.filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase())).map((player, idx) => {
                                        const isStaged = stagedPlayersForAdd.some(sp => sp.id === player.id);
                                        return (
                                            <div key={`search-${player.id || 'search'}-${idx}`} className={`flex justify-between items-center p-3 rounded-xl transition-all border ${player.isBlocked ? 'bg-red-50 border-red-100 opacity-70' : isStaged ? 'bg-blue-50 border-blue-200' : 'bg-slate-50 hover:bg-white border-slate-100 hover:border-slate-300 hover:shadow-sm cursor-pointer'}`} onClick={() => {
                                                if (player.isBlocked) return;
                                                if (isStaged) {
                                                    setStagedPlayersForAdd(prev => prev.filter(sp => sp.id !== player.id));
                                                } else {
                                                    setStagedPlayersForAdd(prev => [...prev, player]);
                                                }
                                            }}>
                                                <div>
                                                    <span className={`block font-black text-sm ${player.isBlocked ? 'text-red-700' : 'text-slate-800'}`}>#{player.number} {player.name}</span>
                                                    <div className="flex gap-1.5 items-center mt-1">
                                                        <span className={`text-[9px] uppercase font-bold px-2 py-0.5 rounded shadow-sm border inline-block ${player.isBlocked ? 'bg-red-100 text-red-600 border-red-200' : 'bg-white text-slate-500 border-slate-200'}`}>
                                                            {player.isBlocked ? player.blockReason : player.categoryName}
                                                        </span>
                                                        {player.isOtherCategory && (
                                                            <span className="text-[9px] uppercase font-bold px-2 py-0.5 rounded shadow-sm border inline-block bg-orange-100 text-orange-600 border-orange-200">Otra Cat.</span>
                                                        )}
                                                    </div>
                                                </div>
                                                {!player.isBlocked && (
                                                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${isStaged ? 'bg-blue-500 text-white shadow-md' : 'bg-slate-200 text-slate-400'}`}>
                                                        {isStaged ? <Check size={16} strokeWidth={3} /> : <Plus size={16} strokeWidth={3} />}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* RIGHT COLUMN: STAGING AREA */}
                            <div className="md:col-span-1 bg-slate-50 rounded-2xl p-4 border border-slate-100 flex flex-col h-[350px]">
                                <h4 className="font-black text-sm text-slate-500 uppercase tracking-wider mb-3 flex justify-between items-center">
                                    <span>A Convocar</span>
                                    {stagedPlayersForAdd.length > 0 && (
                                        <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-md text-xs">{stagedPlayersForAdd.length}</span>
                                    )}
                                </h4>
                                
                                <div className="flex-1 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                                    {stagedPlayersForAdd.length === 0 ? (
                                        <div className="h-full flex flex-col items-center justify-center text-slate-400 opacity-50 text-center px-4">
                                            <Users size={32} className="mb-2" />
                                            <p className="text-xs font-bold">Toca el botón + para seleccionar jugadoras</p>
                                        </div>
                                    ) : (
                                        stagedPlayersForAdd.map((sp, idx) => (
                                            <div key={`staged-${sp.id || 'staged'}-${idx}`} className="bg-white p-2 rounded-xl border border-slate-200 flex justify-between items-center shadow-sm animate-in slide-in-from-right-2">
                                                <div className="flex items-center gap-2 overflow-hidden">
                                                    <span className="text-xs font-black bg-slate-100 text-slate-600 w-6 h-6 rounded flex items-center justify-center shrink-0">{sp.number}</span>
                                                    <span className="text-xs font-bold text-slate-700 truncate">{sp.name.split(' ')[0]} {sp.name.split(' ').slice(1).map((n: string) => n[0]).join('')}.</span>
                                                </div>
                                                <button onClick={() => setStagedPlayersForAdd(prev => prev.filter(p => p.id !== sp.id))} className="text-slate-300 hover:text-red-500 transition p-1">
                                                    <X size={14} strokeWidth={3} />
                                                </button>
                                            </div>
                                        ))
                                    )}
                                </div>

                                <button 
                                    onClick={confirmAddPlayer} 
                                    disabled={stagedPlayersForAdd.length === 0}
                                    className={`mt-4 w-full py-3 rounded-xl font-black text-sm uppercase tracking-wider transition-all shadow-md flex items-center justify-center gap-2 ${stagedPlayersForAdd.length > 0 ? 'bg-green-500 hover:bg-green-600 text-white active:scale-95' : 'bg-slate-200 text-slate-400 cursor-not-allowed'}`}
                                >
                                    Confirmar {stagedPlayersForAdd.length > 0 && `(${stagedPlayersForAdd.length})`}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* --- ROSTERS MODAL --- */}
            {showRostersModal && (
                <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-[90] backdrop-blur-sm p-4">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[80vh] flex flex-col overflow-hidden">
                        <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                            <h3 className="font-black text-xl text-slate-800 flex items-center gap-2"><Users size={24} /> Planteles Oficiales</h3>
                            <button onClick={() => setShowRostersModal(false)} className="p-2 hover:bg-slate-200 rounded-full transition"><X size={20} /></button>
                        </div>
                        <div className="flex-1 overflow-auto p-6 grid md:grid-cols-2 gap-8">
                            {/* HOME */}
                            <div>
                                <div className="flex items-center gap-3 mb-4 border-b pb-2 border-blue-100">
                                    <div className="w-10 h-10 bg-blue-600 rounded-full flex items-center justify-center text-white font-black text-lg">
                                        {teamsInfo?.home.name?.charAt(0) || 'L'}
                                    </div>
                                    <h4 className="font-black text-blue-900 text-lg">{teamsInfo?.home.name}</h4>
                                </div>
                                <div className="space-y-2">
                                    {fullRosters.home.length === 0 && <p className="text-slate-400 text-sm">No hay jugadores cargados.</p>}
                                    {fullRosters.home.map((p: any, idx: number) => (
                                        <div key={`froster-h-${p.id || 'fh'}-${idx}`} className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50 border border-transparent hover:border-slate-100">
                                            <span className="font-black text-slate-400 w-6 text-right">#{p.number}</span>
                                            <span className="font-bold text-slate-700 flex-1">{p.name}</span>
                                            {p.isLibero && <span className="bg-purple-100 text-purple-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Líbero</span>}
                                            {p.isCaptain && <span className="bg-yellow-100 text-yellow-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Capitán</span>}
                                        </div>
                                    ))}
                                </div>
                            </div>
                            {/* AWAY */}
                            <div>
                                <div className="flex items-center gap-3 mb-4 border-b pb-2 border-red-100">
                                    <div className="w-10 h-10 bg-red-600 rounded-full flex items-center justify-center text-white font-black text-lg">
                                        {teamsInfo?.away.name?.charAt(0) || 'V'}
                                    </div>
                                    <h4 className="font-black text-red-900 text-lg">{teamsInfo?.away.name}</h4>
                                </div>
                                <div className="space-y-2">
                                    {fullRosters.away.length === 0 && <p className="text-slate-400 text-sm">No hay jugadores cargados.</p>}
                                    {fullRosters.away.map((p: any, idx: number) => (
                                        <div key={`froster-a-${p.id || 'fa'}-${idx}`} className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50 border border-transparent hover:border-slate-100">
                                            <span className="font-black text-slate-400 w-6 text-right">#{p.number}</span>
                                            <span className="font-bold text-slate-700 flex-1">{p.name}</span>
                                            {p.isLibero && <span className="bg-purple-100 text-purple-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Líbero</span>}
                                            {p.isCaptain && <span className="bg-yellow-100 text-yellow-700 text-[10px] font-black px-2 py-0.5 rounded uppercase">Capitán</span>}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}


            {/* --- WIZARD DE CIERRE --- */}

            {/* --- LIVE TOAST NOTIFICATION --- */}
            {showLiveToast && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center pointer-events-none animate-in zoom-in-50 duration-300">
                    <div className="bg-red-600 text-white px-12 py-8 rounded-3xl shadow-2xl flex flex-col items-center gap-4 animate-bounce">
                        <div className="bg-white text-red-600 p-4 rounded-full">
                            <span className="w-6 h-6 bg-red-600 rounded-full block animate-ping"></span>
                        </div>
                        <h1 className="text-5xl font-black uppercase tracking-tighter">¡Partido En Vivo!</h1>
                        <p className="text-red-100 font-bold text-xl">El cronómetro ha comenzado</p>
                    </div>
                </div>
            )}

            {closingFlow && (() => {
                const hasRef2 = !!staff.ref2;
                const totalSteps = hasRef2 ? 7 : 6;
                const getDisplayStep = () => {
                    if (closingStep <= 3) return closingStep + 1;
                    if (closingStep === 4) return 5;
                    if (closingStep === 5) return hasRef2 ? 6 : 5;
                    return hasRef2 ? 7 : 6;
                };
                return (
                    <div className="fixed inset-0 bg-slate-100 z-[70] flex flex-col animate-in fade-in overflow-y-auto">
                        <div className="p-4 border-b bg-white flex justify-between items-center shadow-sm sticky top-0 z-50">
                            <h2 className="font-black text-slate-800 text-lg">
                                {readOnly ? 'Visualización de Planilla Oficial' : `Cierre de Encuentro - Paso ${getDisplayStep()}/${totalSteps}`}
                            </h2>
                            {!readOnly && (
                                <button onClick={() => setClosingFlow(false)} className="p-2 bg-slate-100 rounded-full hover:bg-slate-200"><X size={18} /></button>
                            )}
                        </div>

                        {/* 1. OBS */}
                        {closingStep === 0 && !readOnly && (
                            <div className="flex-1 p-8 max-w-3xl mx-auto w-full">
                                <h3 className="font-black text-2xl text-slate-800 mb-4">Observaciones del Árbitro</h3>
                                <textarea className="w-full h-64 bg-white border-2 border-slate-200 rounded-2xl p-6 text-lg outline-none focus:border-blue-500 transition resize-none" placeholder="Escriba aquí cualquier incidencia..." value={observations} onChange={e => setObservations(e.target.value)}></textarea>
                                <button onClick={() => setClosingStep(1)} className="mt-6 bg-slate-900 hover:bg-black text-white px-8 py-4 rounded-2xl font-bold float-right shadow-lg transition active:scale-95">Siguiente: Firmas</button>
                            </div>
                        )}

                        {/* 2-6. FIRMAS */}
                        {(closingStep >= 1 && closingStep <= 5) && !readOnly && (
                            <div className="flex-1 flex flex-col">
                                <div className="bg-blue-50 p-4 text-center flex flex-col gap-1">
                                    <span className="font-black text-xl text-blue-900 uppercase tracking-widest">
                                        {closingStep === 1 ? 'Firma: Capitán Local' :
                                         closingStep === 2 ? 'Firma: Capitán Visitante' :
                                         closingStep === 3 ? 'Firma: 1er Árbitro' :
                                         closingStep === 4 ? 'Firma: 2do Árbitro' :
                                         'Firma: Planillero/a'}
                                    </span>
                                    {closingStep === 3 && (
                                        <span className="text-xs font-bold text-blue-700 bg-blue-100/50 px-3 py-1 rounded-full mx-auto">
                                            Nombre del 1er Árbitro: {(() => {
                                                const ref1Obj = referees.find(r => r.id === staff.ref1) || (loggedReferee?.id === staff.ref1 ? loggedReferee : null);
                                                return ref1Obj ? `${ref1Obj.first_name || ''} ${ref1Obj.last_name || ref1Obj.profile?.full_name || ''}`.trim() : (loggedReferee ? `${loggedReferee.first_name || ''} ${loggedReferee.last_name || loggedReferee.profile?.full_name || ''}`.trim() : 'Sin designar');
                                            })()}
                                        </span>
                                    )}
                                    {closingStep === 4 && (
                                        <span className="text-xs font-bold text-blue-700 bg-blue-100/50 px-3 py-1 rounded-full mx-auto">
                                            Nombre del 2do Árbitro: {(() => {
                                                const ref2Obj = referees.find(r => r.id === staff.ref2);
                                                return ref2Obj ? `${ref2Obj.first_name || ''} ${ref2Obj.last_name || ref2Obj.profile?.full_name || ''}`.trim() : 'Sin designar';
                                            })()}
                                        </span>
                                    )}
                                </div>

                                {closingStep === 5 && (
                                    <div className="bg-white p-6 max-w-xl mx-auto w-full border-b border-slate-100">
                                        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2 ml-1">
                                            Nombre y Apellido del Planillero/a <span className="text-red-500">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            required
                                            placeholder="Ingresar Nombre y Apellido (Solo letras)"
                                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold text-slate-800 focus:border-blue-500 focus:bg-white outline-none transition uppercase text-sm"
                                            value={staff.scorer || ''}
                                            onChange={e => {
                                                const val = e.target.value;
                                                // Bloqueo estricto de números y caracteres no alfabéticos
                                                const cleanVal = val.replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ\s]/g, '');
                                                setStaff(prev => ({ ...prev, scorer: cleanVal }));
                                            }}
                                        />
                                    </div>
                                )}

                                <div className="flex-1 relative bg-white touch-none cursor-crosshair shadow-inner min-h-[300px]">
                                    <canvas ref={sigPadRef} className="w-full h-full" width={typeof window !== 'undefined' ? window.innerWidth : 800} height={typeof window !== 'undefined' ? window.innerHeight * 0.5 : 400} onMouseDown={startDraw} onMouseMove={moveDraw} onTouchStart={startDraw} onTouchMove={moveDraw} />
                                    <p className="absolute bottom-10 left-0 right-0 text-center text-slate-200 font-black text-3xl pointer-events-none select-none uppercase tracking-widest">Firmar aquí</p>
                                </div>
                                <div className="p-6 bg-white border-t border-slate-200 flex gap-4 justify-center">
                                    <button onClick={handleBackStep} className="px-8 py-4 border-2 border-slate-200 rounded-2xl font-bold text-slate-500 hover:bg-slate-50 transition active:scale-95">Atrás</button>
                                    <button onClick={clearSig} className="px-8 py-4 border-2 border-slate-200 rounded-2xl font-bold text-slate-500 hover:bg-slate-50 transition active:scale-95">Borrar</button>
                                    <button 
                                        disabled={uploadingSig || (closingStep === 5 && !staff.scorer?.trim())}
                                        onClick={saveSig} 
                                        className="px-12 py-4 bg-green-600 hover:bg-green-700 text-white rounded-2xl font-bold shadow-lg transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed active:scale-95"
                                    >
                                        {uploadingSig ? 'Subiendo Firma...' : 'Confirmar Firma'}
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* 7. PREVIEW A4 REAL (DEFINITIVO) */}
                        {(closingStep === 6 || readOnly) && (
                            <div className="flex-1 bg-slate-200 py-10 px-4 flex justify-center">
                                {/* HOJA A4 */}
                                <div className="bg-white w-[210mm] min-h-[297mm] shadow-2xl p-10 flex flex-col relative text-slate-900">

                                    {/* HEADER OFICIAL */}
                                    <div className="border-b-4 border-slate-900 pb-6 mb-8 flex items-center justify-between">
                                        <div className="flex items-center gap-4">
                                            <img src="/logo-fvf.png" alt="FVF" className="w-16 h-16 object-contain" />
                                            <div>
                                                <h1 className="text-2xl font-black uppercase tracking-tight leading-none text-blue-900">Federación de Voley Fueguina</h1>
                                            </div>
                                        </div>
                                        <div className="text-right">
                                            <h3 className="text-3xl font-black text-slate-900 uppercase">Planilla Oficial</h3>
                                            <p className="text-xs font-bold text-slate-400 mt-1 uppercase">ID: {Date.now().toString().slice(-8)}</p>
                                        </div>
                                    </div>

                                    {/* DATOS ENCUENTRO COMPACTOS */}
                                    <div className="grid grid-cols-4 gap-2 mb-6 text-[10px] uppercase bg-slate-50 p-2 border border-slate-200 rounded-md">
                                        <div><strong className="block text-slate-400 font-black">Fecha</strong> {teamsInfo?.date || new Date().toLocaleDateString()}</div>
                                        <div><strong className="block text-slate-400 font-black">Hora</strong> {teamsInfo?.time?.slice(0, 5) || 'A CONFIRMAR'}</div>
                                        <div className="col-span-2"><strong className="block text-slate-400 font-black">Gimnasio</strong> {teamsInfo?.gym || 'Polivalente'}</div>

                                        <div><strong className="block text-slate-400 font-black">Competencia</strong> Apertura 2026</div>
                                        <div><strong className="block text-slate-400 font-black">Instancia</strong> {teamsInfo?.phase || 'Fase Regular'}</div>
                                        <div><strong className="block text-slate-400 font-black">Categoría</strong> {teamsInfo?.category || 'Mayores'}</div>
                                        <div><strong className="block text-slate-400 font-black">Género</strong> {teamsInfo?.gender || 'Masculino'}</div>
                                    </div>

                                    {/* MARCADOR GLOBAL */}
                                    <div className="flex items-center justify-between mb-8 px-8">
                                        <div className="text-center w-1/3">
                                            <h2 className="text-2xl font-black text-blue-800 uppercase">{teamsInfo?.home?.name || 'Local'}</h2>
                                            <div className="w-full h-1 bg-blue-800 mt-2 mx-auto"></div>
                                        </div>
                                        <div className="text-6xl font-black text-slate-800 px-8 border-x-2 border-slate-100 flex items-center justify-center gap-4">
                                            <span>{setsWonHome}</span>
                                            <span className="text-slate-300 text-4xl">-</span>
                                            <span>{setsWonAway}</span>
                                        </div>
                                        <div className="text-center w-1/3">
                                            <h2 className="text-2xl font-black text-red-800 uppercase">{teamsInfo?.away?.name || 'Visita'}</h2>
                                            <div className="w-full h-1 bg-red-800 mt-2 mx-auto"></div>
                                        </div>
                                    </div>

                                    {/* TABLA DE SETS */}
                                    <table className="w-full mb-8 text-sm text-center border-collapse border border-slate-200">
                                        <thead className="bg-slate-900 text-white font-bold uppercase">
                                            <tr>
                                                <th className="py-2">Set</th>
                                                <th>Puntos Local</th>
                                                <th>Puntos Visita</th>
                                                <th>Estado</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {sets.map((s, i) => (
                                                <tr key={i} className="border-b border-slate-200 even:bg-slate-50">
                                                    <td className="py-2 font-bold">{s.number}</td>
                                                    <td>{s.home}</td>
                                                    <td>{s.away}</td>
                                                    <td className="text-xs font-bold uppercase text-slate-500">{s.finished ? 'Finalizado' : ''}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>

                                    {/* LISTAS DE JUGADORES */}
                                    <div className="grid grid-cols-2 gap-8 mb-8 flex-1">
                                        {/* Local Roster */}
                                        <div className="border border-slate-200 rounded-lg overflow-hidden">
                                            <div className="bg-blue-100 p-2 text-center font-bold text-blue-900 text-xs uppercase border-b border-blue-200">Plantel Local</div>
                                            <ul className="text-xs p-2 space-y-1">
                                                {fullRosterHome.map((p, idx) => (
                                                    <li key={`fullh-${p.id || 'fh'}-${idx}`} className="flex justify-between border-b border-slate-50 pb-1">
                                                        <span className="font-bold">#{p.number}</span> <span>{p.name}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                        {/* Away Roster */}
                                        <div className="border border-slate-200 rounded-lg overflow-hidden">
                                            <div className="bg-red-100 p-2 text-center font-bold text-red-900 text-xs uppercase border-b border-red-200">Plantel Visita</div>
                                            <ul className="text-xs p-2 space-y-1">
                                                {fullRosterAway.map((p, idx) => (
                                                    <li key={`fulla-${p.id || 'fa'}-${idx}`} className="flex justify-between border-b border-slate-50 pb-1">
                                                        <span className="font-bold">#{p.number}</span> <span>{p.name}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                    </div>

                                    {/* SANCTIONS DIAGRAM / LOG */}
                                    {sanctionsLog && sanctionsLog.length > 0 && (
                                        <div className="mb-8 border border-slate-200 rounded-lg overflow-hidden">
                                            <div className="bg-red-50 text-red-900 font-bold p-2 text-center text-xs uppercase border-b border-red-200">
                                                Registro de Sanciones (Tarjetas)
                                            </div>
                                            <table className="w-full text-[10px] text-center">
                                                <thead className="bg-slate-50 text-slate-500 uppercase">
                                                    <tr>
                                                        <th className="p-1">Jugador/a</th>
                                                        <th className="p-1">Sanción</th>
                                                        <th className="p-1">Set</th>
                                                        <th className="p-1">Puntos</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {sanctionsLog.map((s, idx) => (
                                                        <tr key={`sanc-${s.id || 'sanc'}-${idx}`} className="border-b border-slate-100 uppercase font-medium">
                                                            <td className="p-1 text-slate-700">{s.playerName} ({s.team === 'home' ? 'L' : 'V'})</td>
                                                            <td className="p-1">
                                                                {s.type === 'yellow' ? <span className="text-yellow-600">Amonestación</span> :
                                                                    s.type === 'red' ? <span className="text-red-600">Castigo</span> :
                                                                        s.type === 'expulsion' ? <span className="text-orange-600 tracking-tighter">Expulsión (Set)</span> :
                                                                            <span className="text-rose-800 tracking-tighter">Descalif. (Partido)</span>}
                                                            </td>
                                                            <td className="p-1 font-bold">{s.setNum}</td>
                                                            <td className="p-1 font-bold">{s.homeScore} - {s.awayScore}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}

                                    {/* OBSERVACIONES */}
                                    <div className="bg-yellow-50 border border-yellow-200 p-4 mb-8 text-xs rounded-lg">
                                        <strong className="block text-yellow-700 uppercase mb-2">Observaciones del Árbitro</strong>
                                        <p className="italic text-slate-700">{observations || "Sin observaciones."}</p>
                                    </div>

                                    {/* FIRMAS */}
                                    <div className={`grid gap-4 mb-8 mt-auto ${staff.ref2 ? 'grid-cols-5' : 'grid-cols-4'}`}>
                                        <div className="text-center border-t border-slate-300 pt-2 relative">
                                            <p className="absolute -top-4 w-full text-center text-[9px] font-bold text-slate-500">{staff.coachHome ? `DT: ${staff.coachHome}` : ''} {staff.ayTecHome ? `| Ay: ${staff.ayTecHome}` : ''}</p>
                                            {signatures.capHome && <img src={signatures.capHome} className="h-12 mx-auto mb-1 object-contain" alt="Firma Capitán Local" />}
                                            <p className="text-[10px] font-bold uppercase text-slate-500">Capitán Local</p>
                                        </div>
                                        <div className="text-center border-t border-slate-300 pt-2 relative">
                                            <p className="absolute -top-4 w-full text-center text-[9px] font-bold text-slate-500">{staff.coachAway ? `DT: ${staff.coachAway}` : ''} {staff.ayTecAway ? `| Ay: ${staff.ayTecAway}` : ''}</p>
                                            {signatures.capAway && <img src={signatures.capAway} className="h-12 mx-auto mb-1 object-contain" alt="Firma Capitán Visitante" />}
                                            <p className="text-[10px] font-bold uppercase text-slate-500">Capitán Visita</p>
                                        </div>
                                        <div className="text-center border-t border-slate-300 pt-2">
                                            {signatures.ref1 && <img src={signatures.ref1} className="h-12 mx-auto mb-1 object-contain" alt="Firma 1er Árbitro" />}
                                            <p className="text-[10px] font-bold uppercase text-slate-500">1er Árbitro</p>
                                            <p className="text-[9px] text-slate-500 font-medium">{referees.find(r => r.id === staff.ref1)?.last_name || 'Sin designar'}</p>
                                        </div>
                                        {staff.ref2 && (
                                            <div className="text-center border-t border-slate-300 pt-2">
                                                {signatures.ref2 && <img src={signatures.ref2} className="h-12 mx-auto mb-1 object-contain" alt="Firma 2do Árbitro" />}
                                                <p className="text-[10px] font-bold uppercase text-slate-500">2do Árbitro</p>
                                                <p className="text-[9px] text-slate-500 font-medium">{referees.find(r => r.id === staff.ref2)?.last_name || 'Sin designar'}</p>
                                            </div>
                                        )}
                                        <div className="text-center border-t border-slate-300 pt-2">
                                            {signatures.scorer && <img src={signatures.scorer} className="h-12 mx-auto mb-1 object-contain" alt="Firma Planillero" />}
                                            <p className="text-[10px] font-bold uppercase text-slate-500">Planillero/a</p>
                                            <p className="text-[9px] text-slate-500 font-medium">{staff.scorer || 'Sin Nombre'}</p>
                                        </div>
                                    </div>

                                    {/* FOOTER */}
                                    <div className="flex justify-between items-end text-[10px] text-slate-400 pt-4 border-t border-slate-100">
                                        <div>
                                            {staff.ref1 && <p>1º Árbitro: <span className="font-bold text-slate-600">{referees.find(r => r.id === staff.ref1)?.last_name || 'Sin designar'}</span></p>}
                                            {staff.ref2 && <p>2º Árbitro: <span className="font-bold text-slate-600">{referees.find(r => r.id === staff.ref2)?.last_name || 'Sin designar'}</span></p>}
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <QrCode size={32} className="text-slate-800" />
                                            <div className="text-right">
                                                <p className="font-bold">VALIDACIÓN DIGITAL</p>
                                                <p>Escanee para verificar</p>
                                            </div>
                                        </div>
                                    </div>

                                </div>

                                {/* BOTONES ACCIÓN FLOTANTES */}
                                <div className="fixed bottom-8 right-8 flex gap-4 z-50 print:hidden">
                                    <button onClick={() => window.print()} className="bg-slate-800 text-white px-6 py-3 rounded-full font-bold flex items-center gap-2 shadow-lg hover:bg-black transition active:scale-95"><Download size={16} /> Imprimir</button>
                                    {!readOnly && (
                                        <button onClick={submitMatchSheet} className="bg-green-600 text-white px-6 py-3 rounded-full font-bold flex items-center gap-2 shadow-lg hover:bg-green-700 transition active:scale-95"><Check size={16} /> Finalizar y Enviar</button>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                );
            })()}

            {duplicateNumberWarning && (
                <div className="fixed bottom-4 left-1/2 transform -translate-x-1/2 bg-red-600 text-white px-6 py-3 rounded-full shadow-2xl z-[100] font-bold border-2 border-red-400 flex items-center gap-2 animate-bounce">
                    <AlertTriangle size={20} /> {duplicateNumberWarning}
                </div>
            )}

            {/* Modal de Selección de Color Centrado */}
            {activeColorTeam && (
                <ColorPickerModal 
                    team={activeColorTeam} 
                    onClose={() => setActiveColorTeam(null)} 
                />
            )}

            {/* Modal de Homologación Administrativa Override (v3.0) */}
            {isHomologateModalOpen && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
                    <div className="bg-zinc-900 border border-zinc-800 rounded-3xl max-w-lg w-full p-6 md:p-8 shadow-2xl space-y-6 animate-in fade-in zoom-in-95">
                        
                        {/* Header Resumen */}
                        <div className="flex justify-between items-center border-b border-zinc-800 pb-4">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
                                    <ShieldCheck size={24} />
                                </div>
                                <div>
                                    <h3 className="text-lg font-black text-white uppercase tracking-tight">Homologación y Cierre</h3>
                                    <span className="text-xs font-bold text-amber-400 uppercase tracking-widest block">Modo Secretaría FVF</span>
                                </div>
                            </div>
                            <button
                                onClick={() => setIsHomologateModalOpen(false)}
                                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Resumen de Encuentro */}
                        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 flex items-center justify-between">
                            <div className="text-left max-w-[130px]">
                                <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest block">Local</span>
                                <h4 className="font-black text-white text-sm truncate">{teamsInfo?.home.name || 'Local'}</h4>
                            </div>

                            <div className="text-center bg-zinc-900 px-4 py-2 rounded-xl border border-zinc-800">
                                <span className="text-[9px] font-black text-amber-400 uppercase tracking-widest block">Resultado Sets</span>
                                <span className="text-2xl font-black font-mono text-white tracking-tight">{setsWonHome} - {setsWonAway}</span>
                            </div>

                            <div className="text-right max-w-[130px]">
                                <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest block">Visitante</span>
                                <h4 className="font-black text-white text-sm truncate">{teamsInfo?.away.name || 'Visitante'}</h4>
                            </div>
                        </div>

                        {/* Aviso Legal Destacado */}
                        <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-300 text-xs font-medium flex items-start gap-3">
                            <AlertTriangle size={20} className="shrink-0 text-amber-400 mt-0.5" />
                            <span>Esta acción homologa el resultado y computa los puntos en la tabla de posiciones de forma definitiva.</span>
                        </div>

                        {/* Formulario de Confirmación */}
                        <div className="space-y-4 pt-2">
                            <div className="space-y-2">
                                <label className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
                                    <Lock size={12} className="text-amber-400" /> Contraseña Administrador
                                </label>
                                <input
                                    type="password"
                                    value={adminPasswordInput}
                                    onChange={e => setAdminPasswordInput(e.target.value)}
                                    placeholder="••••••••"
                                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-3 text-white font-bold text-sm focus:border-amber-500 outline-none transition placeholder-zinc-700"
                                    autoFocus
                                />
                            </div>

                            {homologateError && (
                                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-xs font-bold flex items-center gap-2">
                                    <AlertCircle size={14} /> {homologateError}
                                </div>
                            )}

                            <div className="flex gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setIsHomologateModalOpen(false)}
                                    className="flex-1 py-3 bg-zinc-800 hover:bg-zinc-700 text-white rounded-xl font-bold text-sm transition"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    disabled={isHomologating}
                                    onClick={executeHomologation}
                                    className="flex-1 py-3 bg-gradient-to-r from-amber-500 to-yellow-600 hover:from-amber-600 hover:to-yellow-700 text-zinc-950 font-black rounded-xl text-sm transition shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2"
                                >
                                    {isHomologating && <RefreshCw size={16} className="animate-spin" />}
                                    Homologar y Cerrar Acta
                                </button>
                            </div>
                        </div>

                    </div>
                </div>
            )}
        </div>
    );
}
