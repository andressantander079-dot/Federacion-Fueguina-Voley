'use client';

import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
   Trophy, Eye, EyeOff, Plus, Trash2, Edit3,
   ArrowLeft, AlertTriangle, Clock, MapPin, Calendar, FileText
} from 'lucide-react';
import Link from 'next/link';

// Componente para ver planillas (si existe)
import MatchSheetsTable from '@/components/admin/MatchSheetsTable';
import PlayoffGenerator from '@/components/admin/PlayoffGenerator';
import { calculateStandings } from '@/lib/tournamentUtils';
import { isPlayoffMatch, PlayoffMatchNode } from '@/lib/playoffBracket';
import { formatArgentinaDateLiteral, formatArgentinaTimeLiteral } from '@/lib/dateUtils';

export default function DetalleTorneoPage() {
   const params = useParams();
   const id = params?.id as string;

   const [activeTab, setActiveTab] = useState('fixture');
   const [loading, setLoading] = useState(true);

   // Datos
   const [torneo, setTorneo] = useState<any>(null);
   const [partidosPendientes, setPartidosPendientes] = useState<any[]>([]);
   const [partidosOficiales, setPartidosOficiales] = useState<any[]>([]);
   const [partidosPlayoff, setPartidosPlayoff] = useState<PlayoffMatchNode[]>([]);
   const [equiposInscriptos, setEquiposInscriptos] = useState<any[]>([]);

   const [showMetrics, setShowMetrics] = useState(false);
   const [tablaPosiciones, setTablaPosiciones] = useState<any[]>([]);
   const [modalPartido, setModalPartido] = useState(false);

   // ESTADOS SEGURIDAD MÓDULO 1
   const [matchToDelete, setMatchToDelete] = useState<string | null>(null);
   const [securityPin, setSecurityPin] = useState('');
   const [pinError, setPinError] = useState(false);

   // FORMULARIO
   const [isCustomRound, setIsCustomRound] = useState(false);
   const [nuevoPartido, setNuevoPartido] = useState({
      home_team_id: '',
      away_team_id: '',
      scheduled_time: '',
      court_name: 'Gimnasio Petrina',
      round: 'Fecha 1'
   });

   const supabase = createClient();

   useEffect(() => {
      if (id) cargarDatos();
   }, [id]);

   async function cargarDatos() {
      try {
         setLoading(true);
         const { data: tData, error: tError } = await supabase.from('tournaments').select('*, category:categories(name)').eq('id', id).single();
         if (tError) throw tError;
         setTorneo(tData);

         const { data: mData } = await supabase
            .from('matches')
            .select(`*, home_team:teams!home_team_id(id, name, shield_url), away_team:teams!away_team_id(id, name, shield_url), category:categories(name)`)
            .eq('tournament_id', id)
            .order('scheduled_time', { ascending: true });

         // UPDATED: Fetch Squads info
         const { data: equiposRel } = await supabase
            .from('tournament_teams')
            .select('team_id, squad_id, team:teams(*), squad:squads(*)')
            .eq('tournament_id', id);

         let listaEquipos: any[] = [];
         if (equiposRel) {
            // Map to a structure that has a display name for the tournament context
            listaEquipos = equiposRel.map((item: any) => {
               const clubName = item.team?.name || 'Club';
               const squadName = item.squad?.name || '';
               // If squad exists, use "Club - Squad", else just "Club"
               const displayName = item.squad ? `${clubName} (${squadName})` : clubName;

               return {
                  ...item.team,       // Base team data
                  id: item.team_id,   // Keep Team ID for compatibility OR use pivot ID?
                  // Ideally we need a unique ID for the participant. 
                  // If we use team_id, dupes will clash. 
                  // Let's use squad_id if available as the effective ID for matches?
                  // CAUTION: Matches table uses team_id currently. 
                  // If we migrated matches to use squad_id, we should use that.
                  // For now, let's keep id = team_id but Add squad_id property.
                  squad_id: item.squad_id,
                  name: displayName,
                  original_name: item.team?.name
               };
            }).sort((a: any, b: any) => a.name.localeCompare(b.name));

            setEquiposInscriptos(listaEquipos);
         }

         if (mData) {
            // Separación estricta: Fase Regular (Fixture y Posiciones) vs Play-Offs (Árbol exclusivo)
            const regulares = mData.filter((m: any) => !isPlayoffMatch(m));
            const playoffs = mData.filter((m: any) => isPlayoffMatch(m)) as PlayoffMatchNode[];

            setPartidosPlayoff(playoffs);
            setPartidosPendientes(regulares.filter((m: any) => m.status === 'borrador'));
            setPartidosOficiales(regulares.filter((m: any) => m.status !== 'borrador'));
            if (tData) calcularTabla(regulares.filter((m: any) => m.status !== 'borrador'), tData.point_system, listaEquipos);
         }

      } catch (error: any) {
         console.error("Error cargando datos:", error);
      } finally {
         setLoading(false);
      }
   }

   function calcularTabla(matches: any[], sistemaPuntos: string, equiposParticipantes: any[]) {
      const standings = calculateStandings(matches, sistemaPuntos, equiposParticipantes);
      setTablaPosiciones(standings);
   }

   async function validarCruce(homeId: string, awayId: string, round: string, fechaHora: string) {
      if (!homeId || !awayId || !round || !fechaHora) return null;
      if (homeId === awayId) return "¡Un equipo no puede jugar contra sí mismo!";

      try {
         const { data: conflictosRound, error: errorRound } = await supabase
            .from('matches')
            .select('id, home_team_id, away_team_id')
            .eq('tournament_id', id)
            .eq('round', round)
            .or(`home_team_id.eq.${homeId},away_team_id.eq.${homeId},home_team_id.eq.${awayId},away_team_id.eq.${awayId}`);

         if (errorRound) { console.error("Error BD Round:", errorRound); return null; }
         if (conflictosRound && conflictosRound.length > 0) {
             const conflict = conflictosRound[0];
             let ofensorId = '';
             if (conflict.home_team_id === homeId || conflict.away_team_id === homeId) ofensorId = homeId;
             else if (conflict.home_team_id === awayId || conflict.away_team_id === awayId) ofensorId = awayId;
             
             const nombreEquipo = equiposInscriptos.find(e => e.id === ofensorId)?.name || 'El equipo';
             return `El ${nombreEquipo}, ya jugó la ${round}.`;
         }

         const isoDate = new Date(fechaHora).toISOString();
         const { data: conflictosHora, error: errorHora } = await supabase
            .from('matches')
            .select('id')
            .neq('tournament_id', id) // Check global conflicts? Or just this tournament? Usually global.
            .eq('scheduled_time', isoDate)
            .or(`home_team_id.eq.${homeId},away_team_id.eq.${homeId},home_team_id.eq.${awayId},away_team_id.eq.${awayId}`);

         if (errorHora) { console.error("Error BD Hora:", errorHora); return null; }
         if (conflictosHora && conflictosHora.length > 0) return "⚠️ ERROR: Conflicto de horario. Uno de los equipos ya juega a esa hora exacta en otro torneo.";

      } catch (err) {
         console.error("Error en validación:", err);
         return null;
      }
      return null;
   }

   async function agregarPartido(e: React.FormEvent) {
      e.preventDefault();
      if (!nuevoPartido.round) return alert("Debes indicar la fecha/jornada (Ej: Fecha 1)");
      if (!nuevoPartido.home_team_id || !nuevoPartido.away_team_id) return alert("Selecciona ambos equipos");
      if (!nuevoPartido.scheduled_time) return alert("Falta la fecha y hora");

      const errorValidacion = await validarCruce(nuevoPartido.home_team_id, nuevoPartido.away_team_id, nuevoPartido.round, nuevoPartido.scheduled_time);
      if (errorValidacion) { alert(errorValidacion); return; }

      const { error } = await supabase.from('matches').insert([{
         ...nuevoPartido,
         tournament_id: id,
         category_id: torneo.category_id,
         status: 'programado'
      }]);

      if (!error) {
         setModalPartido(false);
         setNuevoPartido(prev => ({ ...prev, home_team_id: '', away_team_id: '', scheduled_time: '' }));
         cargarDatos();
      } else {
         alert("Error de BD: " + error.message);
      }
   }

   async function eliminarPartido(e: React.MouseEvent, matchId: string) {
      e.preventDefault(); e.stopPropagation();
      // Módulo 1: En lugar de usar 'confirm()', abrimos el modal de seguridad.
      setMatchToDelete(matchId);
      setSecurityPin('');
      setPinError(false);
   }

   async function confirmarEliminacion() {
      if (securityPin !== '1004') {
         setPinError(true);
         return;
      }
      
      if (!matchToDelete) return;

      const { error } = await supabase.from('matches').delete().eq('id', matchToDelete);

      if (!error) {
         setPartidosPendientes(current => current.filter((p: any) => p.id !== matchToDelete));
         setPartidosOficiales(current => current.filter((p: any) => p.id !== matchToDelete));
         setMatchToDelete(null);
      } else {
         alert("❌ Error al eliminar: " + error.message);
      }
   }

   if (loading) return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center">
         <div className="animate-pulse flex flex-col items-center">
            <Trophy className="w-12 h-12 text-zinc-700 mb-4" />
            <div className="h-4 w-48 bg-zinc-800 rounded"></div>
         </div>
      </div>
   );

   if (!torneo) return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center">
         <div className="text-center">
            <Trophy className="w-12 h-12 text-zinc-700 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-zinc-400">Torneo no encontrado</h2>
            <Link href="/admin/competencias" className="text-tdf-blue hover:underline mt-2 inline-block">Volver al listado</Link>
         </div>
      </div>
   );

   const existentesRondas = Array.from(new Set([...partidosOficiales, ...partidosPendientes].map(m => m.round).filter(Boolean))).sort((a: any, b: any) => {
       const numA = parseInt(a.match(/\d+/) || '0');
       const numB = parseInt(b.match(/\d+/) || '0');
       return numA - numB;
   });
   if (existentesRondas.length === 0) existentesRondas.push('Fecha 1');

   return (
      <div className="min-h-screen bg-zinc-950 p-6 md:p-10 text-white">
         <div className="max-w-7xl mx-auto">

            {/* HEADER */}
            <div className="flex items-center gap-4 mb-6">
               <Link href="/admin/competencias" className="p-2 bg-zinc-900 border border-zinc-800 rounded-lg hover:bg-zinc-800 transition text-zinc-500 hover:text-white"><ArrowLeft size={20} /></Link>
               <div>
                  <div className="flex items-center gap-2 mb-1">
                     <span className="text-[10px] font-bold text-tdf-blue uppercase tracking-widest bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20">
                        {torneo.category?.name || 'General'}
                     </span>
                     <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest bg-zinc-900 px-2 py-0.5 rounded border border-zinc-800">
                        Temp. {torneo.season}
                     </span>
                  </div>
                  <h1 className="text-3xl font-black text-white leading-none">{torneo.name}</h1>
               </div>
            </div>

            {/* TABS */}
            <div className="flex gap-1 border-b border-zinc-800 mb-8 overflow-x-auto">
               {['fixture', 'tabla', 'playoffs', 'planillas'].map(tab => (
                  <button key={tab} onClick={() => setActiveTab(tab)} className={`pb-3 px-4 font-bold capitalize transition border-b-2 flex items-center gap-2 whitespace-nowrap ${activeTab === tab ? 'border-tdf-blue text-tdf-blue' : 'border-transparent text-zinc-500 hover:text-zinc-300 hover:border-zinc-700'}`}>
                     {tab === 'tabla' ? 'Posiciones' : tab === 'planillas' ? <><FileText size={16} /> Planillas</> : tab}
                  </button>
               ))}
            </div>

            {/* === TABLA DE POSICIONES === */}
            {activeTab === 'tabla' && (
               <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">
                  <div className="flex justify-between items-center mb-4">
                     <h2 className="text-xl font-bold text-white">Tabla General</h2>
                     <button onClick={() => setShowMetrics(!showMetrics)} className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold border transition ${showMetrics ? 'bg-blue-500/10 text-tdf-blue border-blue-500/20' : 'bg-zinc-900 text-zinc-500 border-zinc-800 hover:text-white'}`}>
                        {showMetrics ? <Eye size={16} /> : <EyeOff size={16} />} {showMetrics ? 'Ocultar Métricas' : 'Ver Métricas Admin'}
                     </button>
                  </div>
                  <div className="bg-zinc-900 rounded-xl shadow-sm border border-zinc-800 overflow-hidden">
                     <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                           <thead className="bg-zinc-950 text-zinc-500 font-bold uppercase text-xs border-b border-zinc-800">
                              <tr>
                                 <th className="px-2 py-3 md:p-4 w-8 md:w-12 text-center text-xs">#</th>
                                 <th className="px-2 py-3 md:p-4 min-w-[140px] md:min-w-[200px] text-xs">Equipo</th>
                                 <th className="px-2 py-3 md:p-4 text-center text-xs">PTS</th>
                                 <th className="px-2 py-3 md:p-4 text-center text-xs">PG</th>
                                 <th className="px-2 py-3 md:p-4 text-center text-xs">PP</th>
                                 <th className="px-2 py-3 md:p-4 text-center text-xs">DIF</th>
                                  {showMetrics && (
                                     <>
                                        <th className="px-2 py-3 md:p-4 text-center bg-blue-900/10 text-tdf-blue text-xs" title="Sets Ganados">Sets G</th>
                                        <th className="px-2 py-3 md:p-4 text-center bg-blue-900/10 text-tdf-blue text-xs" title="Sets Perdidos">Sets P</th>
                                        <th className="px-2 py-3 md:p-4 text-center bg-purple-900/20 text-purple-400 text-xs font-bold cursor-help" title="Coeficiente de Sets = Sets Ganados ÷ Sets Perdidos">Coef S</th>
                                        <th className="px-2 py-3 md:p-4 text-center bg-blue-900/10 text-tdf-blue text-xs" title="Tantos a Favor">Tantos G</th>
                                        <th className="px-2 py-3 md:p-4 text-center bg-blue-900/10 text-tdf-blue text-xs" title="Tantos en Contra">Tantos P</th>
                                        <th className="px-2 py-3 md:p-4 text-center bg-emerald-900/20 text-emerald-400 text-xs font-bold cursor-help" title="Coeficiente de Tantos = Tantos a Favor ÷ Tantos en Contra">Coef T</th>
                                     </>
                                  )}
                              </tr>
                           </thead>
                           <tbody className="divide-y divide-zinc-800">
                              {tablaPosiciones.map((fila: any, i: number) => (
                                 <tr key={fila.id} className="hover:bg-zinc-800/50 transition">
                                    <td className={`px-2 py-3 md:p-4 text-center font-bold text-xs md:text-sm ${i < 4 ? 'text-tdf-blue' : 'text-zinc-600'}`}>{i + 1}</td>
                                    <td className="px-2 py-3 md:p-4 font-bold text-white text-xs md:text-sm leading-tight">{fila.name}</td>
                                    <td className="px-2 py-3 md:p-4 text-center font-black text-sm md:text-lg bg-zinc-950/30 text-white">{fila.pts}</td>
                                    <td className="px-2 py-3 md:p-4 text-center text-green-500 font-bold text-xs md:text-sm">{fila.pg}</td>
                                    <td className="px-2 py-3 md:p-4 text-center text-red-500 font-bold text-xs md:text-sm">{fila.pp}</td>
                                     <td className="px-2 py-3 md:p-4 text-center font-mono text-[10px] md:text-xs">
                                        {(() => {
                                           const dif = fila.pW - fila.pL;
                                           return (
                                              <span className={dif > 0 ? 'text-amber-400 font-bold' : dif < 0 ? 'text-red-400 font-bold' : 'text-zinc-500'}>
                                                 {dif > 0 ? `+${dif}` : dif}
                                              </span>
                                           );
                                        })()}
                                     </td>
                                    {showMetrics && (() => {
                                       const coefSets = fila.setsL === 0 ? (fila.setsW > 0 ? 'MAX' : '0.000') : (fila.setsW / fila.setsL).toFixed(3);
                                       const coefTantos = fila.pL === 0 ? (fila.pW > 0 ? 'MAX' : '0.000') : (fila.pW / fila.pL).toFixed(3);
                                       const detalleSets = fila.setsL === 0
                                          ? (fila.setsW > 0 ? `${fila.setsW} Sets G ÷ 0 Sets P = MAX (Invicto en sets)` : '0 Sets G ÷ 0 Sets P = 0.000')
                                          : `${fila.setsW} Sets G ÷ ${fila.setsL} Sets P = ${coefSets}`;
                                       const detalleTantos = fila.pL === 0
                                          ? (fila.pW > 0 ? `${fila.pW} Tantos G ÷ 0 Tantos P = MAX` : '0 Tantos G ÷ 0 Tantos P = 0.000')
                                          : `${fila.pW} Tantos G ÷ ${fila.pL} Tantos P = ${coefTantos}`;

                                       const isTopRows = i < 2;

                                       return (
                                          <>
                                             <td className="px-2 py-3 md:p-4 text-center bg-blue-900/5 font-mono text-[10px] md:text-xs text-zinc-400">{fila.setsW}</td>
                                             <td className="px-2 py-3 md:p-4 text-center bg-blue-900/5 font-mono text-[10px] md:text-xs text-zinc-400">{fila.setsL}</td>
                                             <td 
                                                className="px-2 py-3 md:p-4 text-center bg-purple-950/20 font-mono text-[10px] md:text-xs text-purple-300 relative group cursor-help select-none"
                                                title={`Cálculo Coeficiente de Sets: ${detalleSets}`}
                                             >
                                                <span className="font-bold underline decoration-dotted decoration-purple-500/50 underline-offset-4">{coefSets}</span>
                                                {/* Tooltip flotante */}
                                                <div className={`absolute ${isTopRows ? 'top-full mt-2' : 'bottom-full mb-2'} left-1/2 -translate-x-1/2 hidden group-hover:flex flex-col items-center z-50 pointer-events-none drop-shadow-2xl`}>
                                                   {isTopRows && <div className="w-2 h-2 bg-zinc-950 border-l border-t border-purple-500/40 rotate-45 -mb-1 z-10"></div>}
                                                   <div className="bg-zinc-950 text-white text-[11px] font-sans px-3 py-2 rounded-xl border border-purple-500/40 shadow-2xl whitespace-nowrap text-center">
                                                      <span className="font-bold text-purple-400 block text-[10px] uppercase tracking-wider mb-0.5">Coeficiente de Sets</span>
                                                      <span className="text-zinc-300 font-mono">{detalleSets}</span>
                                                   </div>
                                                   {!isTopRows && <div className="w-2 h-2 bg-zinc-950 border-r border-b border-purple-500/40 rotate-45 -mt-1"></div>}
                                                </div>
                                             </td>
                                             <td className="px-2 py-3 md:p-4 text-center bg-blue-900/5 font-mono text-[10px] md:text-xs text-zinc-400">{fila.pW}</td>
                                             <td className="px-2 py-3 md:p-4 text-center bg-blue-900/5 font-mono text-[10px] md:text-xs text-zinc-400">{fila.pL}</td>
                                             <td 
                                                className="px-2 py-3 md:p-4 text-center bg-emerald-950/20 font-mono text-[10px] md:text-xs text-emerald-300 relative group cursor-help select-none"
                                                title={`Cálculo Coeficiente de Tantos: ${detalleTantos}`}
                                             >
                                                <span className="font-bold underline decoration-dotted decoration-emerald-500/50 underline-offset-4">{coefTantos}</span>
                                                {/* Tooltip flotante */}
                                                <div className={`absolute ${isTopRows ? 'top-full mt-2' : 'bottom-full mb-2'} left-1/2 -translate-x-1/2 hidden group-hover:flex flex-col items-center z-50 pointer-events-none drop-shadow-2xl`}>
                                                   {isTopRows && <div className="w-2 h-2 bg-zinc-950 border-l border-t border-emerald-500/40 rotate-45 -mb-1 z-10"></div>}
                                                   <div className="bg-zinc-950 text-white text-[11px] font-sans px-3 py-2 rounded-xl border border-emerald-500/40 shadow-2xl whitespace-nowrap text-center">
                                                      <span className="font-bold text-emerald-400 block text-[10px] uppercase tracking-wider mb-0.5">Coeficiente de Tantos</span>
                                                      <span className="text-zinc-300 font-mono">{detalleTantos}</span>
                                                   </div>
                                                   {!isTopRows && <div className="w-2 h-2 bg-zinc-950 border-r border-b border-emerald-500/40 rotate-45 -mt-1"></div>}
                                                </div>
                                             </td>
                                          </>
                                       );
                                    })()}
                                 </tr>
                              ))}
                              {tablaPosiciones.length === 0 && <tr><td colSpan={showMetrics ? 12 : 6} className="p-12 text-center text-zinc-600">Aún no hay partidos jugados.</td></tr>}
                           </tbody>
                        </table>
                     </div>
                  </div>
               </div>
            )}

            {/* === FIXTURE === */}
            {activeTab === 'fixture' && (
               <div className="animate-in fade-in slide-in-from-bottom-2 duration-300 space-y-8">
                  <div className="flex justify-between items-center">
                     <h2 className="text-xl font-bold text-white">Fixture y Resultados</h2>
                     <button onClick={() => setModalPartido(true)} className="bg-tdf-orange text-white px-5 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-orange-600 shadow-lg shadow-orange-900/20 transition">
                        <Plus size={20} /> Agregar Partido
                     </button>
                  </div>

                  {/* LISTA PENDIENTES */}
                  {partidosPendientes.length > 0 && (
                     <div className="bg-orange-500/10 rounded-xl p-6 border border-orange-500/20">
                        <div className="flex items-center gap-2 text-orange-500 font-bold mb-4 uppercase tracking-wider text-xs">
                           <AlertTriangle size={16} /> Matches en Borrador / Pendientes
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                           {partidosPendientes.map((p: any) => (
                              <div key={p.id} className="bg-zinc-900 p-4 rounded-xl border border-orange-500/20 shadow-sm flex flex-col gap-3">
                                 <div className="flex justify-between items-center">
                                    <span className="text-[10px] font-bold bg-zinc-800 text-zinc-400 px-2 py-0.5 rounded">{p.round}</span>
                                    <button onClick={(e) => eliminarPartido(e, p.id)} className="text-zinc-600 hover:text-red-500 transition"><Trash2 size={14} /></button>
                                 </div>
                                 <div className="flex items-center justify-between text-sm md:text-base font-bold text-white leading-tight">
                                    <span className="flex-1 truncate">{p.home_team?.name}</span>
                                    <span className="text-zinc-600 text-[10px] md:text-xs px-2 shrink-0">VS</span>
                                    <span className="flex-1 text-right truncate">{p.away_team?.name}</span>
                                 </div>
                                 <div className="text-xs text-zinc-500 flex items-center gap-1">
                                    <Clock size={12} /> {formatArgentinaDateLiteral(p.scheduled_time)} {formatArgentinaTimeLiteral(p.scheduled_time)}
                                 </div>
                              </div>
                           ))}
                        </div>
                     </div>
                  )}

                  {/* LISTA OFICIALES AGRUPADA POR RONDA */}
                  <div className="space-y-8">
                     {partidosOficiales.length > 0 && (
                        Object.entries(
                           partidosOficiales.reduce((acc: any, match) => {
                              const round = match.round || 'Sin Jornada';
                              if (!acc[round]) acc[round] = [];
                              acc[round].push(match);
                              return acc;
                           }, {})
                        ).sort((a: any, b: any) => {
                           const getNum = (s: string) => { const m = s.match(/\d+/); return m ? parseInt(m[0]) : 999; };
                           return getNum(a[0]) - getNum(b[0]);
                        }).map(([round, matches]: [string, any]) => (
                           <div key={round} className="bg-zinc-900 rounded-xl border border-zinc-800 overflow-hidden shadow-sm">
                              <div className="bg-zinc-950 px-6 py-3 border-b border-zinc-800 flex justify-between items-center">
                                 <h3 className="font-black text-zinc-300 uppercase tracking-wider text-sm">{round}</h3>
                                 <span className="text-xs font-bold text-zinc-600 bg-zinc-900 px-2 py-1 rounded border border-zinc-800">{matches.length} Partidos</span>
                              </div>
                              <div className="divide-y divide-zinc-800">
                                 {matches.map((p: any) => (
                                    <div key={p.id} className="p-4 hover:bg-zinc-800/50 transition group relative flex flex-col md:flex-row items-center justify-between gap-4">

                                       {/* Info Fecha/Hora */}
                                       <div className="flex items-center gap-4 w-full md:w-auto">
                                          <div className="flex flex-col items-center min-w-[60px] text-zinc-500">
                                             <span className="text-xs font-bold uppercase">{formatArgentinaDateLiteral(p.scheduled_time).split(',')[1]}</span>
                                             <span className="text-[10px] bg-zinc-900 px-1.5 py-0.5 rounded border border-zinc-800">{formatArgentinaTimeLiteral(p.scheduled_time)}</span>
                                          </div>
                                          <div className="h-8 w-px bg-zinc-800 hidden md:block"></div>
                                          <div className="text-xs font-medium text-zinc-500 flex items-center gap-1">
                                             <MapPin size={12} className="text-zinc-600" /> {p.court_name}
                                          </div>
                                       </div>

                                       {/* Equipos y Resultado */}
                                       <div className="flex flex-1 items-center justify-center gap-2 md:gap-4 w-full md:w-auto">
                                          <span className={`flex-1 text-right font-bold truncate text-sm md:text-base ${p.home_score > p.away_score ? 'text-white' : 'text-zinc-500'}`}>{p.home_team?.name}</span>

                                          <div className={`px-2 py-1 md:px-3 rounded text-xs md:text-sm font-mono font-bold whitespace-nowrap shrink-0 ${p.status === 'finalizado' ? 'bg-zinc-800 text-white' : 'bg-blue-500/10 text-tdf-blue border border-blue-500/20'}`}>
                                             {p.status === 'finalizado' ? `${p.home_score} - ${p.away_score}` : 'VS'}
                                          </div>

                                          <span className={`flex-1 text-left font-bold truncate ${p.away_score > p.home_score ? 'text-white' : 'text-zinc-500'}`}>{p.away_team?.name}</span>
                                       </div>

                                       {/* Acciones */}
                                       <div className="flex gap-2 w-full md:w-auto justify-end opacity-100 md:opacity-0 md:group-hover:opacity-100 transition mt-2 md:mt-0 pt-3 md:pt-0 border-t border-zinc-800/50 md:border-t-0">
                                          <button onClick={(e) => eliminarPartido(e, p.id)} className="px-4 py-2 text-zinc-500 bg-zinc-900 border border-zinc-800 hover:text-red-500 hover:border-red-500/50 transition hover:bg-red-500/10 rounded-lg flex items-center justify-center flex-1 md:flex-none" title="Eliminar"><Trash2 size={16} /><span className="ml-2 font-bold text-xs md:hidden">Eliminar</span></button>
                                       </div>

                                    </div>
                                 ))}
                              </div>
                           </div>
                        ))
                     )}

                     {partidosOficiales.length === 0 && partidosPendientes.length === 0 && (
                        <div className="text-center py-16 bg-zinc-900 border border-dashed border-zinc-800 rounded-xl">
                           <Calendar className="w-12 h-12 text-zinc-700 mx-auto mb-3" />
                           <p className="text-zinc-500 font-medium">No hay partidos creados en el fixture.</p>
                        </div>
                     )}
                  </div>
               </div>
            )}

            {/* === PLANILLAS === */}
            {activeTab === 'planillas' && (
               <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">
                  <div className="mb-6">
                     <h2 className="text-xl font-black text-white">Control de Planillas</h2>
                     <p className="text-sm text-zinc-500">Visualiza y descarga las planillas oficiales de los encuentros.</p>
                  </div>
                  <MatchSheetsTable tournamentId={id} categoryId={torneo?.category_id} gender={torneo?.gender} />
               </div>
            )}

            {/* === PLAYOFFS === */}
            {activeTab === 'playoffs' && (
               <PlayoffGenerator 
                  tournamentId={id} 
                  categoryId={torneo.category_id}
                  defaultBestOfSets={torneo.best_of_sets || 3}
                  tablaGeneral={tablaPosiciones} 
                  onMatchesGenerated={cargarDatos}
                  matches={partidosOficiales.concat(partidosPendientes)}
                  playoffMatches={partidosPlayoff}
               />
            )}

         </div>

         {/* MODAL: NUEVO PARTIDO */}
         {modalPartido && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
               <div className="bg-zinc-900 rounded-2xl p-5 md:p-6 w-full max-w-lg shadow-2xl scale-100 border border-zinc-800 max-h-[90vh] overflow-y-auto">
                  <h3 className="text-xl font-black text-white mb-6">Programar Encuentro</h3>
                  <form onSubmit={agregarPartido} className="space-y-4">
                     <div>
                        <label className="text-xs font-bold text-zinc-500 uppercase block mb-1.5 ml-1">Jornada / Fecha</label>
                        <div className="relative">
                           <Calendar size={18} className="absolute left-3 top-3.5 text-zinc-500 z-10" />
                           {!isCustomRound ? (
                              <select className="w-full bg-zinc-950 border border-zinc-800 p-3 pl-10 rounded-xl font-bold text-white outline-none focus:border-tdf-blue focus:ring-1 focus:ring-tdf-blue appearance-none cursor-pointer"
                                 value={nuevoPartido.round} 
                                 onChange={e => {
                                     if (e.target.value === 'ADD_NEW') {
                                         setIsCustomRound(true);
                                         setNuevoPartido({ ...nuevoPartido, round: '' });
                                     } else {
                                         setNuevoPartido({ ...nuevoPartido, round: e.target.value });
                                     }
                                 }} 
                                 required
                              >
                                 {existentesRondas.map((r: string) => <option key={r} value={r}>{r}</option>)}
                                 <option value="ADD_NEW">+ Agregar Fecha Faltante...</option>
                              </select>
                           ) : (
                              <div className="flex">
                                 <input className="w-full bg-zinc-950 border border-zinc-800 p-3 pl-10 rounded-l-xl font-bold text-white outline-none focus:border-tdf-blue focus:ring-1 focus:ring-tdf-blue placeholder-zinc-700" placeholder="Ej: Fecha 3" value={nuevoPartido.round} onChange={e => setNuevoPartido({ ...nuevoPartido, round: e.target.value })} required autoFocus />
                                 <button type="button" onClick={() => { setIsCustomRound(false); setNuevoPartido({ ...nuevoPartido, round: existentesRondas[0] || 'Fecha 1' }); }} className="bg-zinc-800 px-4 rounded-r-xl text-zinc-400 hover:text-white font-bold transition">✕</button>
                              </div>
                           )}
                        </div>
                     </div>
                     <div className="grid grid-cols-2 gap-4">
                        <div>
                           <label className="text-xs font-bold text-zinc-500 uppercase block mb-1.5 ml-1">Local</label>
                           <select className="w-full bg-zinc-950 border border-zinc-800 p-3 rounded-xl outline-none focus:border-tdf-blue cursor-pointer text-white" required onChange={e => setNuevoPartido({ ...nuevoPartido, home_team_id: e.target.value })} value={nuevoPartido.home_team_id}>
                              <option value="">Seleccionar...</option>
                              {equiposInscriptos.map((e: any) => <option key={e.id} value={e.id}>{e.name}</option>)}
                           </select>
                        </div>
                        <div>
                           <label className="text-xs font-bold text-zinc-500 uppercase block mb-1.5 ml-1">Visita</label>
                           <select className="w-full bg-zinc-950 border border-zinc-800 p-3 rounded-xl outline-none focus:border-tdf-blue cursor-pointer text-white" required onChange={e => setNuevoPartido({ ...nuevoPartido, away_team_id: e.target.value })} value={nuevoPartido.away_team_id}>
                              <option value="">Seleccionar...</option>
                              {equiposInscriptos.map((e: any) => <option key={e.id} value={e.id}>{e.name}</option>)}
                           </select>
                        </div>
                     </div>
                     <div>
                        <label className="text-xs font-bold text-zinc-500 uppercase block mb-1.5 ml-1">Cancha</label>
                        <div className="relative">
                           <MapPin size={18} className="absolute left-3 top-3.5 text-zinc-500" />
                           <input className="w-full bg-zinc-950 border border-zinc-800 p-3 pl-10 rounded-xl outline-none focus:border-tdf-blue text-white placeholder-zinc-700" value={nuevoPartido.court_name} onChange={e => setNuevoPartido({ ...nuevoPartido, court_name: e.target.value })} />
                        </div>
                     </div>
                     <div>
                        <label className="text-xs font-bold text-zinc-500 uppercase block mb-1.5 ml-1">Fecha y Hora</label>
                        <input type="datetime-local" className="w-full bg-zinc-950 border border-zinc-800 p-3 rounded-xl outline-none focus:border-tdf-blue text-white [color-scheme:dark]" required onChange={e => setNuevoPartido({ ...nuevoPartido, scheduled_time: e.target.value })} value={nuevoPartido.scheduled_time} />
                     </div>
                     <div className="flex gap-3 pt-6">
                        <button type="button" onClick={() => setModalPartido(false)} className="flex-1 py-3 border-2 border-zinc-800 hover:bg-zinc-800 rounded-xl font-bold text-zinc-500 transition">Cancelar</button>
                        <button type="submit" className="flex-1 py-3 bg-tdf-orange text-white rounded-xl font-bold hover:bg-orange-600 transition shadow-lg shadow-orange-900/20">Guardar Partido</button>
                     </div>
                  </form>
               </div>
            </div>
         )}

         {/* MODAL: MÓDULO 1 SEGURIDAD ELIMINACIÓN */}
         {matchToDelete && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
               <div className="bg-zinc-900 rounded-2xl p-6 md:p-8 w-full max-w-sm shadow-2xl border border-zinc-800 text-center">
                  <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-500/20">
                     <AlertTriangle size={32} className="text-red-500" />
                  </div>
                  <h3 className="text-xl font-black text-white mb-2">Eliminar Partido</h3>
                  <p className="text-sm text-zinc-400 mb-6">Para confirmar la eliminación, ingrese el PIN de Administrador Oficial.</p>
                  
                  <input 
                     type="password" 
                     maxLength={4}
                     autoFocus
                     placeholder="****"
                     className={`w-full bg-zinc-950 border ${pinError ? 'border-red-500 focus:border-red-500 focus:ring-red-500' : 'border-zinc-800 focus:border-tdf-blue focus:ring-tdf-blue'} p-4 text-center text-3xl tracking-[1em] rounded-xl outline-none text-white font-mono mb-2 transition-colors`}
                     value={securityPin} 
                     onChange={e => {
                        setSecurityPin(e.target.value);
                        setPinError(false);
                     }} 
                  />
                  {pinError && <p className="text-xs text-red-500 font-bold mb-4">PIN INCORRECTO</p>}
                  
                  <div className="flex gap-3 mt-6">
                     <button type="button" onClick={() => setMatchToDelete(null)} className="flex-1 py-3 border border-zinc-800 hover:bg-zinc-800 rounded-xl font-bold text-zinc-400 transition">Cancelar</button>
                     <button type="button" onClick={confirmarEliminacion} className="flex-1 py-3 bg-red-600 text-white rounded-xl font-bold hover:bg-red-700 transition">Eliminar</button>
                  </div>
               </div>
            </div>
         )}
      </div>
   );
}