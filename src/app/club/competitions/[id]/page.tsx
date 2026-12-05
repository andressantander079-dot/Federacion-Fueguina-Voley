'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import { useClubAuth } from '@/hooks/useClubAuth';
import MatchSheetModal from '@/components/Club/MatchSheetModal';
import { calculateStandings, StandingRow } from '@/lib/tournamentUtils';
import { ArrowLeft, Trophy, Calendar, FileText, Download, MapPin, Clock, AlertTriangle, ChevronDown, Check, Users, Eye } from 'lucide-react';
import MatchSheetViewer from '@/components/admin/MatchSheetViewer';
import BracketTree from '@/components/playoffs/BracketTree';
import { normalizePublicBracketRow, PlayoffMatchNode } from '@/lib/playoffBracket';
import { formatArgentinaDateNumerical, formatArgentinaTimeLiteral } from '@/lib/dateUtils';

// Helper for logos
function TeamLogo({ url, name, className = "w-10 h-10" }: { url?: string, name: string, className?: string }) {
    const [error, setError] = useState(false);

    if (error || !url || url.includes('placeholder')) {
        return (
            <div className={`${className} bg-slate-100 rounded-full flex items-center justify-center border border-slate-200 text-slate-500 font-bold text-xs shrink-0 overflow-hidden`}>
                {name.substring(0, 2).toUpperCase()}
            </div>
        );
    }
    return (
        <img
            src={url}
            alt={name}
            className={`${className} object-contain`}
            onError={() => setError(true)}
        />
    );
}

export default function CompetitionDetail() {
    const router = useRouter();
    const params = useParams();
    const tournamentId = params.id as string;

    const { clubId, loading: authLoading } = useClubAuth();

    const [loading, setLoading] = useState(true);
    const [tournament, setTournament] = useState<any>(null);
    const [matches, setMatches] = useState<any[]>([]);
    const [playoffMatches, setPlayoffMatches] = useState<PlayoffMatchNode[]>([]);
    const [categories, setCategories] = useState<any[]>([]); // For modal logic
    const [standings, setStandings] = useState<StandingRow[]>([]);
    const [activeTab, setActiveTab] = useState<'standings' | 'fixture' | 'playoffs' | 'sheets'>('standings');
    const [clubSheets, setClubSheets] = useState<any[]>([]);
    const [loadingSheets, setLoadingSheets] = useState(true);

    // Modal State
    const [isSheetModalOpen, setIsSheetModalOpen] = useState(false);
    const [selectedMatchForSheet, setSelectedMatchForSheet] = useState<any>(null);
    const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);

    useEffect(() => {
        if (clubId) fetchData(clubId);
    }, [tournamentId, clubId]);

    async function fetchData(currentTeamId: string) {
        try {
            // 2. Tournament Details
            const { data: t, error: tError } = await supabase.from('tournaments')
                .select('*, category:categories(name)')
                .eq('id', tournamentId)
                .single();

            if (tError) throw tError;
            setTournament(t);

            // 3. Matches (Fase Regular para Fixture & Standings) + Vista Pública de Playoffs
            const [{ data: m, error: mError }, { data: pData }] = await Promise.all([
                supabase
                    .from('matches')
                    .select(`
                        id,
                        tournament_id,
                        category_id,
                        home_team_id,
                        away_team_id,
                        round,
                        es_playoff,
                        scheduled_time,
                        court_name,
                        status,
                        home_score,
                        away_score,
                        set_scores,
                        sheet_status,
                        home_team:teams!home_team_id(id, name, shield_url),
                        away_team:teams!away_team_id(id, name, shield_url)
                    `)
                    .eq('tournament_id', tournamentId)
                    .eq('es_playoff', false)
                    .neq('status', 'borrador')
                    .neq('status', 'sugerido')
                    .neq('status', 'cancelado')
                    .order('scheduled_time', { ascending: true }),
                supabase
                    .from('public_playoff_bracket_view')
                    .select('*')
                    .eq('tournament_id', tournamentId)
                    .order('ronda_playoff_numero', { ascending: true })
                    .order('orden_llave', { ascending: true })
            ]);

            if (mError) throw mError;
            setMatches(m || []);
            setPlayoffMatches((pData || []).map((row: any) => normalizePublicBracketRow(row)));

            // 4. Fetch All Categories (for Modal Logic)
            const { data: cats } = await supabase.from('categories').select('*');
            setCategories(cats || []);

            // 5. Calculate Standings
            // We need unique participants first
            const uniqueTeamsMap = new Map();
            m?.forEach((match: any) => {
                if (match.home_team) uniqueTeamsMap.set(match.home_team.id, match.home_team);
                if (match.away_team) uniqueTeamsMap.set(match.away_team.id, match.away_team);
            });
            const participants = Array.from(uniqueTeamsMap.values()).map((t: any) => ({ id: t.id, name: t.name }));

            const calculatedStandings = calculateStandings(
                m.map((x: any) => ({ ...x, date_time: x.scheduled_time })) || [],
                t.point_system || 'fivb',
                participants
            );
            setStandings(calculatedStandings);

            // 6. Fetch Club specific finished sheets (strictly filtered in DB, omitting sheet_data)
            setLoadingSheets(true);
            const { data: cSheets, error: cSheetsError } = await supabase
                .from('matches')
                .select(`
                    id,
                    scheduled_time,
                    home_score,
                    away_score,
                    status,
                    sheet_status,
                    round,
                    home_team:teams!home_team_id(id, name, shield_url),
                    away_team:teams!away_team_id(id, name, shield_url)
                `)
                .eq('tournament_id', tournamentId)
                .in('status', ['finalizado', 'finished'])
                .or(`home_team_id.eq.${currentTeamId},away_team_id.eq.${currentTeamId}`)
                .order('scheduled_time', { ascending: false });

            if (cSheetsError) {
                console.error("Error fetching club sheets:", cSheetsError);
            } else {
                setClubSheets(cSheets || []);
            }
            setLoadingSheets(false);

        } catch (error: any) {
            console.error("Fetch Data Error:", JSON.stringify(error, null, 2));
            if (error?.message) console.error("Error Message:", error.message);
            setLoadingSheets(false);
        } finally {
            setLoading(false);
        }
    }

    // --- RENDER HELPERS ---

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'programado': return <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-600 text-[10px] font-bold uppercase border border-blue-100">Programado</span>
            case 'finalizado': return <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-bold uppercase border border-slate-200">Finalizado</span>
            case 'en_curso': return <span className="px-2 py-0.5 rounded bg-green-50 text-green-600 text-[10px] font-bold uppercase border border-green-100 animate-pulse">En Juego</span>
            default: return <span className="px-2 py-0.5 rounded bg-gray-50 text-gray-400 text-[10px] font-bold uppercase">{status}</span>
        }
    };

    const isMyMatch = (m: any) => {
        return m.home_team_id === clubId || m.away_team_id === clubId;
    };

    if (authLoading || loading) return (
        <div className="min-h-screen flex items-center justify-center bg-zinc-950">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
    );

    return (
        <div className="min-h-screen bg-slate-50 font-sans pb-20">

            {/* HEADER */}
            <div className="bg-white border-b px-6 py-4 sticky top-0 z-20 shadow-sm">
                <div className="flex items-center gap-3 mb-4">
                    <Link href="/club/competitions" className="p-2 hover:bg-slate-100 rounded-full transition"><ArrowLeft size={20} className="text-slate-600" /></Link>
                    <div>
                        <h1 className="font-black text-xl text-slate-800 leading-none">{tournament?.name}</h1>
                        <p className="text-xs text-slate-500 font-medium mt-1">{tournament?.category?.name} {tournament?.gender} • {tournament?.season}</p>
                    </div>
                </div>

                {/* TABS */}
                <div className="flex gap-2">
                    <button
                        onClick={() => setActiveTab('standings')}
                        className={`flex-1 py-2 rounded-lg text-sm font-bold transition flex items-center justify-center gap-2 ${activeTab === 'standings' ? 'bg-slate-800 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'}`}
                    >
                        <Trophy size={16} /> <span className="hidden md:inline">Posiciones</span>
                    </button>
                    <button
                        onClick={() => setActiveTab('fixture')}
                        className={`flex-1 py-2 rounded-lg text-sm font-bold transition flex items-center justify-center gap-2 ${activeTab === 'fixture' ? 'bg-slate-800 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'}`}
                    >
                        <Calendar size={16} /> <span className="hidden md:inline">Fixture</span>
                    </button>
                    <button
                        onClick={() => setActiveTab('playoffs')}
                        className={`flex-1 py-2 rounded-lg text-sm font-bold transition flex items-center justify-center gap-2 ${activeTab === 'playoffs' ? 'bg-tdf-orange text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'}`}
                    >
                        <Trophy size={16} /> <span className="hidden md:inline">Playoffs</span>
                    </button>
                    <button
                        onClick={() => setActiveTab('sheets')}
                        className={`flex-1 py-2 rounded-lg text-sm font-bold transition flex items-center justify-center gap-2 ${activeTab === 'sheets' ? 'bg-slate-800 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'}`}
                    >
                        <FileText size={16} /> <span className="hidden md:inline">Planillas</span>
                    </button>
                </div>
            </div>

            <div className="p-4 md:p-8 max-w-5xl mx-auto">

                {/* --- TAB: POSICIONES --- */}
                {activeTab === 'standings' && (
                    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm text-left">
                                <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-100">
                                    <tr>
                                        <th className="px-4 py-3 text-center">#</th>
                                        <th className="px-4 py-3">Equipo</th>
                                        <th className="px-4 py-3 text-center">PTS</th>
                                        <th className="px-4 py-3 text-center hidden md:table-cell">PJ</th>
                                        <th className="px-4 py-3 text-center hidden md:table-cell">PG</th>
                                        <th className="px-4 py-3 text-center hidden md:table-cell">PP</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {standings.map((row, index) => (
                                        <tr key={row.id} className={`hover:bg-slate-50 transition ${row.id === clubId ? 'bg-blue-50/50' : ''}`}>
                                            <td className="px-4 py-3 text-center font-bold text-slate-400">{index + 1}</td>
                                            <td className="px-4 py-3 font-bold text-slate-700 flex items-center gap-2">
                                                {row.id === clubId && <div className="w-1.5 h-1.5 rounded-full bg-blue-500"></div>}
                                                {row.name}
                                            </td>
                                            <td className="px-4 py-3 text-center font-black text-slate-800">{row.pts}</td>
                                            <td className="px-4 py-3 text-center text-slate-500 hidden md:table-cell">{row.pg + row.pp}</td>
                                            <td className="px-4 py-3 text-center text-green-600 font-medium hidden md:table-cell">{row.pg}</td>
                                            <td className="px-4 py-3 text-center text-red-500 font-medium hidden md:table-cell">{row.pp}</td>
                                        </tr>
                                    ))}
                                    {standings.length === 0 && (
                                        <tr>
                                            <td colSpan={6} className="text-center py-8 text-slate-400 font-medium">
                                                Aún no hay datos registrados en la tabla.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* --- TAB: FIXTURE --- */}
                {activeTab === 'fixture' && (
                    <div className="space-y-4">
                        {matches.length === 0 ? (
                            <div className="text-center py-10 text-slate-400">No hay partidos programados aún.</div>
                        ) : (
                            matches.map(m => (
                                <div key={m.id} className={`bg-white rounded-xl border p-4 shadow-sm transition hover:shadow-md ${isMyMatch(m) ? 'border-blue-200 ring-1 ring-blue-100' : 'border-slate-100'}`}>
                                    <div className="flex justify-between items-center mb-4">
                                        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">{m.round || 'Fecha General'}</span>
                                        {getStatusBadge(m.status)}
                                    </div>

                                    <div className="flex items-center justify-between gap-4">
                                        {/* Local */}
                                        <div className={`flex-1 flex flex-col items-center gap-2 ${m.home_team_id === clubId ? 'font-black text-slate-900' : 'font-medium text-slate-600'}`}>
                                            <TeamLogo url={m.home_team?.shield_url} name={m.home_team?.name} />
                                            <span className="text-center text-sm leading-tight">{m.home_team?.name}</span>
                                        </div>

                                        {/* VS / Score */}
                                        <div className="flex flex-col items-center shrink-0 w-20">
                                            {m.status === 'finalizado' ? (
                                                <div className="text-2xl font-black text-slate-800 tracking-tighter">
                                                    {m.home_score} - {m.away_score}
                                                </div>
                                            ) : (
                                                <div className="text-sm font-bold text-slate-300 bg-slate-100 px-2 py-1 rounded">VS</div>
                                            )}
                                            {m.status === 'finalizado' && <span className="text-[10px] text-slate-400 mt-1">{m.set_scores?.join(', ')}</span>}
                                        </div>

                                        {/* Visita */}
                                        <div className={`flex-1 flex flex-col items-center gap-2 ${m.away_team_id === clubId ? 'font-black text-slate-900' : 'font-medium text-slate-600'}`}>
                                            <TeamLogo url={m.away_team?.shield_url} name={m.away_team?.name} />
                                            <span className="text-center text-sm leading-tight">{m.away_team?.name}</span>
                                        </div>
                                    </div>

                                    <div className="mt-4 pt-4 border-t border-slate-50 flex items-center justify-between gap-6 text-xs text-slate-400 font-medium">
                                        <div className="flex items-center gap-4">
                                            {m.scheduled_time && (
                                                <div className="flex items-center gap-1.5">
                                                    <Calendar size={14} className="text-slate-300" />
                                                    {formatArgentinaDateNumerical(m.scheduled_time)}
                                                </div>
                                            )}
                                            {m.scheduled_time && (
                                                <div className="flex items-center gap-1.5">
                                                    <Clock size={14} className="text-slate-300" />
                                                    {formatArgentinaTimeLiteral(m.scheduled_time)} hs
                                                </div>
                                            )}
                                            {m.court_name && (
                                                <div className="flex items-center gap-1.5">
                                                    <MapPin size={14} className="text-slate-300" />
                                                    {m.court_name}
                                                </div>
                                            )}
                                        </div>

                                        {/* Manage Sheet Button */}
                                        {isMyMatch(m) && m.status === 'programado' && (
                                            <button
                                                onClick={() => {
                                                    setSelectedMatchForSheet(m);
                                                    setIsSheetModalOpen(true);
                                                }}
                                                className="px-3 py-1.5 bg-zinc-900 text-white rounded-lg flex items-center gap-2 hover:bg-zinc-800 transition shadow-lg shadow-zinc-200"
                                            >
                                                <Users size={12} /> Gestionar Plantel
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                )}

                {/* --- TAB: PLAYOFFS --- */}
                {activeTab === 'playoffs' && (
                    <div className="space-y-6">
                        {playoffMatches.length === 0 ? (
                            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
                                <Trophy className="mx-auto text-slate-300 w-12 h-12 mb-3" />
                                <p className="text-slate-600 font-bold">Play-Offs aún no publicados</p>
                                <p className="text-slate-400 text-xs mt-1">
                                    Las llaves aparecerán aquí en cuanto la Federación confirme la etapa final.
                                </p>
                            </div>
                        ) : (
                            <>
                                {/* Acceso rápido para cargar plantel en partidos confirmados del club */}
                                {playoffMatches.some((pm) => isMyMatch(pm) && pm.status === 'programado') && (
                                    <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 space-y-3">
                                        <h3 className="text-xs font-black uppercase tracking-wider text-blue-800">
                                            Tus Próximos Partidos de Play-Off
                                        </h3>
                                        <div className="space-y-2">
                                            {playoffMatches
                                                .filter((pm) => isMyMatch(pm) && pm.status === 'programado')
                                                .map((pm) => (
                                                    <div key={pm.id} className="bg-white rounded-xl p-3 border border-blue-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                                        <div>
                                                            <span className="text-[10px] font-bold uppercase text-tdf-orange block">{pm.round}</span>
                                                            <span className="text-sm font-black text-slate-800">
                                                                {pm.home_team?.name} vs {pm.away_team?.name}
                                                            </span>
                                                        </div>
                                                        <button
                                                            onClick={() => {
                                                                setSelectedMatchForSheet(pm);
                                                                setIsSheetModalOpen(true);
                                                            }}
                                                            className="px-3.5 py-2 bg-zinc-900 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-2 hover:bg-zinc-800 transition shrink-0"
                                                        >
                                                            <Users size={13} /> Gestionar Plantel
                                                        </button>
                                                    </div>
                                                ))}
                                        </div>
                                    </div>
                                )}

                                <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6">
                                    <BracketTree
                                        matches={playoffMatches}
                                        mode="public"
                                        onOpenMatchDetails={(matchId) => setSelectedSheetId(matchId)}
                                    />
                                </div>
                            </>
                        )}
                    </div>
                )}

                {/* --- TAB: PLANILLAS --- */}
                {activeTab === 'sheets' && (
                    <div className="grid gap-3">
                        {loadingSheets ? (
                            <div className="text-center py-10 text-slate-400">Cargando planillas...</div>
                        ) : clubSheets.length === 0 ? (
                            <div className="text-center py-10 text-slate-400">No hay partidos finalizados con planilla disponible para su club.</div>
                        ) : (
                            clubSheets.map(m => (
                                <div key={m.id} className="bg-white rounded-xl border border-slate-200 p-4 flex items-center justify-between hover:border-blue-300 transition group">
                                    <div className="flex items-center gap-4">
                                        <div className="w-10 h-10 bg-purple-50 text-purple-600 rounded-lg flex items-center justify-center shrink-0">
                                            <FileText size={20} />
                                        </div>
                                        <div>
                                            <p className="font-bold text-slate-700 text-sm">
                                                {m.home_team?.name} vs {m.away_team?.name}
                                            </p>
                                            <p className="text-xs text-slate-400 mt-0.5">
                                                {formatArgentinaDateNumerical(m.scheduled_time)} • {m.home_score}-{m.away_score}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        {m.sheet_status === 'submitted' ? (
                                            <>
                                                <button
                                                    onClick={() => setSelectedSheetId(m.id)}
                                                    className="px-4 py-2 bg-slate-900 text-white text-xs font-bold rounded-lg flex items-center gap-2 hover:bg-black transition shadow-lg shadow-slate-200"
                                                >
                                                    <Eye size={14} /> Ver Planilla
                                                </button>
                                                {m.sheet_url && (
                                                    <a
                                                        href={m.sheet_url}
                                                        target="_blank"
                                                        className="px-3 py-2 bg-white text-slate-700 border border-slate-200 text-xs font-bold rounded-lg flex items-center gap-2 hover:bg-slate-50 transition"
                                                    >
                                                        <Download size={14} /> PDF
                                                    </a>
                                                )}
                                            </>
                                        ) : (
                                            <span className="text-xs font-bold text-yellow-600 bg-yellow-50 px-3 py-1 rounded-full border border-yellow-200">
                                                En curso
                                            </span>
                                        )}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                )}

            </div>

            {/* Match Sheet Modal */}
            <MatchSheetModal
                isOpen={isSheetModalOpen}
                onClose={() => setIsSheetModalOpen(false)}
                match={{ ...selectedMatchForSheet, category: tournament?.category }} // Pass category rich obj mostly
                clubId={clubId || ''}
                categories={categories}
            />

            {/* MODAL VISOR */}
            {selectedSheetId && (
                <MatchSheetViewer
                    matchId={selectedSheetId}
                    onClose={() => setSelectedSheetId(null)}
                />
            )}
        </div>
    );
}
