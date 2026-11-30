'use client';

// Pódio final dos eventos (Modo Evento e Modo Ao Vivo): revela 3º, 2º, suspense e o campeão com confete.

import React, { useEffect, useMemo, useState } from 'react';
import { Crown, X } from 'lucide-react';

export type PodiumEntry = { key: string; name: string; company?: string | null; points: number; detail?: string };

/** Animações compartilhadas pelas telas de evento (inserir uma vez com <style>{EVENT_KEYFRAMES}</style>). */
export const EVENT_KEYFRAMES = `
  @keyframes ev-flash { 0% { box-shadow: 0 0 0 0 rgba(250,204,21,.9); background: rgba(250,204,21,.35); } 100% { box-shadow: 0 0 0 14px rgba(250,204,21,0); } }
  @keyframes ev-toast { from { transform: translateY(20px); opacity: 0 } to { transform: none; opacity: 1 } }
  @keyframes ev-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
  @keyframes ev-rise { from { transform: translateY(120%); opacity: 0 } to { transform: none; opacity: 1 } }
  @keyframes ev-pop { 0% { transform: scale(.3); opacity: 0 } 70% { transform: scale(1.08) } 100% { transform: scale(1); opacity: 1 } }
  @keyframes ev-confetti { 0% { transform: translateY(-10vh) rotate(0); opacity: 1 } 100% { transform: translateY(110vh) rotate(720deg); opacity: .9 } }
  @keyframes ev-glow { 0%,100% { filter: drop-shadow(0 0 12px rgba(250,204,21,.5)) } 50% { filter: drop-shadow(0 0 32px rgba(250,204,21,.95)) } }
  @keyframes ev-zoom { 0% { transform: scale(2.2); opacity: 0 } 25% { transform: scale(1); opacity: 1 } 85% { opacity: 1 } 100% { transform: scale(.8); opacity: 0 } }
  .ev-row { transition: top .8s cubic-bezier(.22,1,.36,1); }
`;

function Pedestal({ p, place, height, show, color }: { p?: PodiumEntry; place: number; height: string; show: boolean; color: string }) {
  return (
    <div className="flex flex-col items-center justify-end w-full">
      <div className="text-center mb-3 min-h-[96px] flex flex-col justify-end" style={show ? { animation: 'ev-pop .7s ease-out both' } : { opacity: 0 }}>
        {p ? <>
          <p className={`font-black leading-tight ${place === 1 ? 'text-2xl sm:text-4xl text-amber-300' : 'text-lg sm:text-2xl'}`}>{p.name}</p>
          <p className="text-xs sm:text-sm text-slate-300">{p.company || '—'}</p>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">{p.points} pts{p.detail ? ` · ${p.detail}` : ''}</p>
        </> : <p className="text-slate-500">—</p>}
      </div>
      <div className={`w-full rounded-t-2xl ${color} grid place-items-start justify-center pt-3 text-4xl sm:text-6xl font-black text-slate-900/80 shadow-2xl`} style={{ height, ...(show ? { animation: 'ev-rise .8s ease-out both' } : { opacity: 0 }) }}>{place}º</div>
    </div>
  );
}

export default function EventPodium({ title, entries, onClose, closeLabel = 'Ver classificação' }: { title: string; entries: PodiumEntry[]; onClose?: () => void; closeLabel?: string }) {
  // 0: suspense · 1: 3º lugar · 2: 2º lugar · 3: "e o grande vencedor é..." · 4: campeão
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const timers = [1200, 3200, 5200, 8200].map((ms, i) => window.setTimeout(() => setStage(i + 1), ms));
    return () => timers.forEach(t => window.clearTimeout(t));
  }, []);
  const [first, second, third] = entries;
  const confetti = useMemo(() => Array.from({ length: 90 }, (_, i) => ({
    left: Math.random() * 100, delay: Math.random() * 3, duration: 3 + Math.random() * 3,
    color: ['#facc15', '#f97316', '#22c55e', '#38bdf8', '#e879f9', '#ffffff'][i % 6], size: 6 + Math.random() * 8
  })), []);

  return (
    <div className="fixed inset-0 z-50 bg-[radial-gradient(ellipse_at_center,_#312e81,_#020617_75%)] text-white overflow-hidden flex flex-col">
      <style>{EVENT_KEYFRAMES}</style>
      {stage >= 4 && confetti.map((c, i) => <span key={i} className="absolute top-0 rounded-sm pointer-events-none" style={{ left: c.left + '%', width: c.size, height: c.size * 0.5, background: c.color, animation: `ev-confetti ${c.duration}s linear ${c.delay}s infinite` }}/>)}
      <div className="flex justify-end p-4 relative z-10 min-h-[56px]">
        {onClose && <button type="button" onClick={onClose} className="rounded-xl bg-white/10 hover:bg-white/20 px-3 py-2 text-sm font-bold inline-flex items-center gap-2"><X size={16}/> {closeLabel}</button>}
      </div>
      <div className="text-center px-4 relative z-10">
        <p className="text-sm font-black uppercase tracking-[0.3em] text-amber-300">Resultado final</p>
        <h2 className="text-2xl sm:text-4xl font-black mt-1">{title}</h2>
        <p className="mt-4 h-12 text-xl sm:text-3xl font-black text-slate-200">
          {stage === 0 && 'Preparando o pódio…'}
          {stage === 3 && <span style={{ animation: 'ev-pulse 1s infinite' }}>🥁 E o grande vencedor é…</span>}
          {stage >= 4 && first && <span className="text-amber-300 inline-flex items-center gap-2" style={{ animation: 'ev-pop .6s ease-out both' }}><Crown/> Parabéns, {first.name.split(' ')[0]}!</span>}
        </p>
      </div>
      {entries.length === 0 ? <p className="flex-1 grid place-items-center text-slate-400 text-xl">Nenhum participante pontuou.</p> :
        <div className="flex-1 flex items-end justify-center gap-2 sm:gap-5 px-4 pb-0 relative z-10">
          <div className="w-1/3 max-w-[260px]"><Pedestal p={second} place={2} height="34vh" show={stage >= 2} color="bg-gradient-to-b from-slate-100 to-slate-400"/></div>
          <div className="w-1/3 max-w-[300px] flex flex-col items-center justify-end">
            {stage >= 4 && first && <Crown size={64} className="text-amber-300 mb-1" style={{ animation: 'ev-pop .6s ease-out both, ev-glow 2s ease-in-out .6s infinite' }}/>}
            <Pedestal p={first} place={1} height="46vh" show={stage >= 4} color="bg-gradient-to-b from-yellow-300 to-amber-500"/>
          </div>
          <div className="w-1/3 max-w-[260px]"><Pedestal p={third} place={3} height="24vh" show={stage >= 1} color="bg-gradient-to-b from-orange-300 to-orange-600"/></div>
        </div>}
    </div>
  );
}
