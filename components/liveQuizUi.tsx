'use client';

// Peças visuais do Modo Ao Vivo, usadas pelo telão do apresentador e pelo celular do participante.

import React, { useCallback, useEffect, useRef, useState } from 'react';

export type LivePhase = 'LOBBY' | 'COUNTDOWN' | 'QUESTION' | 'REVEAL' | 'LEADERBOARD' | 'FINISHED';
export type LiveBoardRow = { id: string; rank: number; name: string; company: string; score: number; correctCount: number; correctTimeMs: number };
export type LiveState = {
  code: string; title: string; phase: LivePhase; questionIndex: number; totalQuestions: number; questionSeconds: number;
  phaseStartedAt: string; phaseEndsAt: string | null; serverTime: string; playerCount: number; answeredCount: number;
  question: { id: string; text: string; options: { id: string; text: string }[] } | null;
  reveal: { correctOptionId: string | null; counts: Record<string, number>; explanation: string | null } | null;
  lobby: { id: string; name: string; company: string }[] | null;
  leaderboard: LiveBoardRow[] | null;
};

/** Cor + forma de cada alternativa (a forma ajuda quem não distingue cores). */
export const OPTION_STYLES = [
  { name: 'triângulo', bg: 'bg-rose-600', ring: 'ring-rose-300', bar: 'bg-rose-500', shape: 'M12 3 L22 20 L2 20 Z' },
  { name: 'losango', bg: 'bg-sky-600', ring: 'ring-sky-300', bar: 'bg-sky-500', shape: 'M12 2 L22 12 L12 22 L2 12 Z' },
  { name: 'círculo', bg: 'bg-amber-500', ring: 'ring-amber-200', bar: 'bg-amber-400', shape: 'M12 2 A10 10 0 1 1 11.99 2 Z' },
  { name: 'quadrado', bg: 'bg-emerald-600', ring: 'ring-emerald-300', bar: 'bg-emerald-500', shape: 'M3 3 H21 V21 H3 Z' },
  { name: 'hexágono', bg: 'bg-violet-600', ring: 'ring-violet-300', bar: 'bg-violet-500', shape: 'M7 3 H17 L22 12 L17 21 H7 L2 12 Z' },
  { name: 'estrela', bg: 'bg-orange-600', ring: 'ring-orange-300', bar: 'bg-orange-500', shape: 'M12 2 L15 9 L22 9.5 L16.5 14 L18.5 21 L12 17 L5.5 21 L7.5 14 L2 9.5 L9 9 Z' }
] as const;

export function OptionShape({ index, size = 28 }: { index: number; size?: number }) {
  const style = OPTION_STYLES[index % OPTION_STYLES.length];
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0"><path d={style.shape} fill="white"/></svg>;
}

/**
 * Consulta o estado da sala a cada `intervalMs` e mede a diferença entre o relógio do aparelho e o do servidor,
 * para o cronômetro ficar certo mesmo com o relógio do celular errado.
 */
export function useLiveState(code: string, { fresh = false, intervalMs = 1000 } = {}) {
  const [state, setState] = useState<LiveState | null>(null);
  const [error, setError] = useState('');
  const offset = useRef(0);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const sentAt = Date.now();
      const res = await fetch(`/api/ao-vivo/${encodeURIComponent(code)}${fresh ? `?t=${sentAt}` : ''}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) { setError(data.error || 'Sem conexão com a sala.'); return; }
      const receivedAt = Date.now();
      offset.current = new Date(data.state.serverTime).getTime() - (sentAt + receivedAt) / 2;
      setState(data.state);
      setError('');
    } catch {
      setError('Sem conexão. Tentando de novo…');
    } finally {
      inFlight.current = false;
    }
  }, [code, fresh]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, intervalMs);
    return () => window.clearInterval(timer);
  }, [load, intervalMs]);

  const serverNow = useCallback(() => Date.now() + offset.current, []);
  return { state, error, reload: load, serverNow };
}

/** Milissegundos restantes até `endsAt`, atualizado várias vezes por segundo. */
export function useRemaining(endsAt: string | null | undefined, serverNow: () => number) {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!endsAt) { setRemaining(0); return; }
    const end = new Date(endsAt).getTime();
    const tick = () => setRemaining(Math.max(0, end - serverNow()));
    tick();
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [endsAt, serverNow]);
  return remaining;
}

export function TimerRing({ remainingMs, totalMs, size = 120 }: { remainingMs: number; totalMs: number; size?: number }) {
  const r = 52, c = 2 * Math.PI * r;
  const frac = totalMs > 0 ? Math.min(1, remainingMs / totalMs) : 0;
  const secs = Math.ceil(remainingMs / 1000);
  const color = frac > 0.5 ? '#34d399' : frac > 0.2 ? '#fbbf24' : '#f43f5e';
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="timer" aria-label={`${secs} segundos restantes`}>
      <svg viewBox="0 0 120 120" width={size} height={size} className="-rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(255,255,255,.15)" strokeWidth="10"/>
        <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} style={{ transition: 'stroke-dashoffset .1s linear, stroke .3s' }}/>
      </svg>
      <span className="absolute inset-0 grid place-items-center font-black tabular-nums" style={{ fontSize: size * 0.36, color }}>{secs}</span>
    </div>
  );
}

export function formatMs(ms: number) {
  const s = Math.round(ms / 100) / 10;
  return s < 60 ? `${s.toFixed(1).replace('.', ',')} s` : `${Math.floor(s / 60)}min${String(Math.round(s % 60)).padStart(2, '0')}s`;
}

export const liveJoinUrl = (origin: string, code: string) => `${origin}/ao-vivo/${code}`;
