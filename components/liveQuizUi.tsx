'use client';

// Peças visuais do Modo Ao Vivo, usadas pelo telão do apresentador e pelo celular do participante.

import React, { useCallback, useEffect, useRef, useState } from 'react';

export type LivePhase = 'LOBBY' | 'COUNTDOWN' | 'QUESTION' | 'REVEAL' | 'LEADERBOARD' | 'FINISHED';
export type LiveBoardRow = { id: string; rank: number; name: string; company: string; score: number; correctCount: number; correctTimeMs: number };
export type LiveState = {
  code: string; title: string; version: number; phase: LivePhase; questionIndex: number; totalQuestions: number; questionSeconds: number;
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
 * Relógio do servidor no aparelho. Mede a diferença com uma rota sem cache (/api/ao-vivo/tempo),
 * em várias amostras, e fica com a de menor tempo de ida e volta (a mais precisa).
 * Não usa o horário que vem no estado da sala, porque ele pode vir do cache com até 1 s de atraso.
 */
export function useServerClock() {
  const offset = useRef(0);
  const samples = useRef<{ rtt: number; offset: number; at: number }[]>([]);

  const sample = useCallback(async () => {
    try {
      const sentAt = Date.now();
      const res = await fetch(`/api/ao-vivo/tempo?t=${sentAt}`, { cache: 'no-store' });
      const data = await res.json();
      const receivedAt = Date.now();
      if (typeof data?.now !== 'number') return;
      const rtt = receivedAt - sentAt;
      samples.current = [...samples.current.filter(x => receivedAt - x.at < 120000), { rtt, offset: data.now - (sentAt + receivedAt) / 2, at: receivedAt }].slice(-8);
      offset.current = samples.current.reduce((best, x) => (x.rtt < best.rtt ? x : best)).offset;
    } catch { /* sem rede: mantém a última medida */ }
  }, []);

  const sync = useCallback(async () => {
    for (let i = 0; i < 3; i++) {
      await sample();
      await new Promise(r => setTimeout(r, 250));
    }
  }, [sample]);

  useEffect(() => {
    sync();
    const timer = window.setInterval(sample, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') { samples.current = []; sync(); } };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible); };
  }, [sync, sample]);

  return useCallback(() => Date.now() + offset.current, []);
}

/**
 * Consulta o estado da sala a cada `intervalMs`.
 * - Ignora respostas mais antigas que a última recebida (versão menor): o cache pode devolvê-las fora de ordem.
 * - Volta a consultar na hora quando o app/aba volta do segundo plano ou a rede volta.
 */
export function useLiveState(code: string, { fresh = false, intervalMs = 1000 } = {}) {
  const [state, setState] = useState<LiveState | null>(null);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const lastVersion = useRef(-1);
  const serverNow = useServerClock();

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await fetch(`/api/ao-vivo/${encodeURIComponent(code)}${fresh ? `?t=${Date.now()}` : ''}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) { setError(data.error || 'Sem conexão com a sala.'); return; }
      const next: LiveState = data.state;
      if (next.version < lastVersion.current) return; // resposta atrasada do cache: descarta
      lastVersion.current = next.version;
      setState(next);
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
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible); };
  }, [load, intervalMs]);

  return { state, error, reload: load, serverNow };
}

/**
 * O que mostrar agora, calculado no aparelho pelo relógio do servidor:
 * no fim da contagem a pergunta abre sozinha (sem esperar a próxima consulta), com o mesmo
 * horário de fechamento que o servidor usa para aceitar respostas.
 */
export function useLiveDisplay(state: LiveState | null, serverNow: () => number) {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow()), 100);
    return () => window.clearInterval(timer);
  }, [serverNow]);
  if (!state) return { phase: null as LivePhase | null, endsAt: 0, remaining: 0, totalMs: 0 };
  const ends = state.phaseEndsAt ? new Date(state.phaseEndsAt).getTime() : 0;
  if (state.phase === 'COUNTDOWN' && ends && now >= ends) {
    const qEnds = ends + state.questionSeconds * 1000;
    return { phase: 'QUESTION' as LivePhase, endsAt: qEnds, remaining: Math.max(0, qEnds - now), totalMs: state.questionSeconds * 1000 };
  }
  const totalMs = state.phase === 'QUESTION' ? state.questionSeconds * 1000 : ends ? ends - new Date(state.phaseStartedAt).getTime() : 0;
  return { phase: state.phase, endsAt: ends, remaining: ends ? Math.max(0, ends - now) : 0, totalMs };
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
