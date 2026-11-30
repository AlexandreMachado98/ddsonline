'use client';

// Telão do apresentador no Modo Ao Vivo: sala de espera com QR Code, contagem, pergunta com cronômetro,
// gabarito com respostas por alternativa, placar a cada pergunta e pódio final.

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowLeft, CheckCircle2, ChevronRight, Crown, Loader2, Maximize2, Minimize2, Play, SkipForward, Square, Trophy, Users, X } from 'lucide-react';
import EventPodium, { EVENT_KEYFRAMES } from '@/components/EventPodium';
import { OPTION_STYLES, OptionShape, TimerRing, formatMs, liveJoinUrl, useLiveDisplay, useLiveState, type LiveBoardRow, type LivePhase, type LiveState } from '@/components/liveQuizUi';

export default function LivePresenterPage() {
  return <Suspense fallback={<FullCenter><Loader2 className="animate-spin" size={36}/></FullCenter>}><Presenter/></Suspense>;
}

function FullCenter({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-slate-950 text-white grid place-items-center p-6 text-center">{children}</div>;
}

function Presenter() {
  const code = useSearchParams().get('code') || '';
  const { state, error, reload, serverNow } = useLiveState(code, { fresh: true });
  // Fase mostrada agora: a pergunta abre sozinha no fim da contagem, pelo relógio do servidor.
  const display = useLiveDisplay(state, serverNow);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const [showPodium, setShowPodium] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const ranksMemory = useRef<Map<string, number>>(new Map()); // posições do placar anterior (para mostrar quem subiu)
  const [origin, setOrigin] = useState('');
  useEffect(() => { setOrigin(window.location.origin); }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else (rootRef.current || document.documentElement).requestFullscreen?.().catch(() => undefined);
  };

  const control = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(true); setActionError('');
    try {
      const res = await fetch(`/api/ao-vivo/${code}/controle`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) setActionError(data.error || 'Não foi possível executar o comando.');
      await reload();
    } catch { setActionError('Sem conexão. Tente de novo.'); }
    finally { setBusy(false); }
  };

  if (!/^\d{6}$/.test(code)) return <FullCenter><div><p className="font-bold">Sala não informada.</p><Link href="/admin/evento" className="underline text-sm">Voltar</Link></div></FullCenter>;
  if (!state) return <FullCenter>{error ? <div className="space-y-3"><p className="text-rose-300 font-bold">{error}</p><Link href="/admin/evento" className="underline text-sm">Voltar</Link></div> : <Loader2 className="animate-spin" size={36}/>}</FullCenter>;

  const joinUrl = origin ? liveJoinUrl(origin, code) : '';
  const last = state.questionIndex >= state.totalQuestions - 1;
  const view: LivePhase = display.phase || state.phase;

  return (
    <div ref={rootRef} className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#1e1b4b,_#020617_70%)] text-white overflow-hidden flex flex-col">
      <style>{EVENT_KEYFRAMES}</style>

      <header className="flex flex-wrap items-center gap-3 px-4 sm:px-8 pt-4">
        {!fullscreen && <Link href="/admin/evento" className="rounded-lg bg-white/10 hover:bg-white/20 p-2" title="Voltar"><ArrowLeft size={18}/></Link>}
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-black uppercase tracking-[0.25em] text-amber-300">
            {state.phase === 'LOBBY' ? 'Sala de espera' : state.phase === 'FINISHED' ? 'Partida encerrada' : `Pergunta ${state.questionIndex + 1} de ${state.totalQuestions}`}
          </p>
          <h1 className="text-xl sm:text-3xl font-black truncate">{state.title}</h1>
        </div>
        <span className="rounded-xl bg-white/10 px-3 py-2 font-black tracking-widest" title="Código da sala">{code.slice(0, 3)} {code.slice(3)}</span>
        <span className="rounded-xl bg-white/10 px-3 py-2 font-bold inline-flex items-center gap-2"><Users size={16} className="text-amber-300"/> {state.playerCount}</span>
        <button type="button" onClick={toggleFullscreen} className="rounded-xl bg-white/10 hover:bg-white/20 p-2.5" title="Tela cheia">{fullscreen ? <Minimize2 size={18}/> : <Maximize2 size={18}/>}</button>
        {state.phase !== 'FINISHED' && state.phase !== 'LOBBY' && !fullscreen && (
          <button type="button" disabled={busy} onClick={() => window.confirm('Encerrar a partida agora e ir para o pódio?') && control('finish')} className="rounded-xl bg-white/10 hover:bg-rose-500/40 px-3 py-2.5 text-sm font-bold inline-flex items-center gap-2"><Square size={15}/> Encerrar</button>
        )}
      </header>
      {(actionError || error) && <p className="mx-4 sm:mx-8 mt-2 rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-200">{actionError || error}</p>}

      <main className="flex-1 flex flex-col px-4 sm:px-8 py-5">
        {view === 'LOBBY' && <Lobby state={state} joinUrl={joinUrl} origin={origin} busy={busy} onStart={() => control('start')} onRemove={id => window.confirm('Remover este participante da partida?') && control('remove', { playerId: id })}/>}
        {view === 'COUNTDOWN' && <Countdown state={state} remaining={display.remaining}/>}
        {(view === 'QUESTION' || view === 'REVEAL') && <QuestionView state={state} view={view} remaining={display.remaining}/>}
        {view === 'LEADERBOARD' && <Leaderboard rows={state.leaderboard || []} memory={ranksMemory}/>}
        {view === 'FINISHED' && <Leaderboard rows={state.leaderboard || []} memory={ranksMemory} final/>}
      </main>

      {/* Barra de comandos do apresentador */}
      {view !== 'LOBBY' && view !== 'COUNTDOWN' && (
        <footer className="px-4 sm:px-8 pb-5 flex flex-wrap justify-end gap-3">
          {view === 'QUESTION' && <Btn onClick={() => control('close')} busy={busy} tone="ghost"><SkipForward size={18}/> Encerrar pergunta</Btn>}
          {state.phase === 'REVEAL' && <Btn onClick={() => control('leaderboard')} busy={busy} tone="ghost"><Trophy size={18}/> Ver placar</Btn>}
          {(state.phase === 'REVEAL' || state.phase === 'LEADERBOARD') && (
            <Btn onClick={() => control('next')} busy={busy}>{last ? <><Crown size={18}/> Resultado final</> : <>Próxima pergunta <ChevronRight size={18}/></>}</Btn>
          )}
          {state.phase === 'FINISHED' && <Btn onClick={() => setShowPodium(true)} busy={false}><Crown size={18}/> Mostrar pódio</Btn>}
        </footer>
      )}

      {state.phase === 'FINISHED' && showPodium && (
        <EventPodium
          title={state.title}
          entries={(state.leaderboard || []).map(p => ({ key: p.id, name: p.name, company: p.company, points: p.score, detail: `${p.correctCount}/${state.totalQuestions} acertos` }))}
          onClose={() => setShowPodium(false)}
        />
      )}
    </div>
  );
}

function Btn({ children, onClick, busy, tone = 'main' }: { children: React.ReactNode; onClick: () => void; busy: boolean; tone?: 'main' | 'ghost' }) {
  return <button type="button" disabled={busy} onClick={onClick}
    className={`rounded-2xl px-6 py-4 text-lg font-black inline-flex items-center gap-2 disabled:opacity-60 ${tone === 'main' ? 'bg-amber-400 hover:bg-amber-300 text-slate-900' : 'bg-white/10 hover:bg-white/20 text-white'}`}>
    {busy ? <Loader2 size={18} className="animate-spin"/> : null}{children}
  </button>;
}

function Lobby({ state, joinUrl, origin, busy, onStart, onRemove }: { state: LiveState; joinUrl: string; origin: string; busy: boolean; onStart: () => void; onRemove: (id: string) => void }) {
  const players = state.lobby || [];
  return (
    <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(300px,420px)_1fr] gap-6">
      <section className="rounded-3xl bg-white text-slate-900 p-6 flex flex-col items-center text-center shadow-2xl self-start">
        <p className="text-sm font-black uppercase tracking-widest text-indigo-700">Participe agora!</p>
        <div className="mt-3 rounded-2xl border-4 border-indigo-600 p-3 bg-white">
          {joinUrl ? <QRCodeSVG value={joinUrl} size={260} level="M"/> : <div style={{ width: 260, height: 260 }}/>}
        </div>
        <p className="mt-4 text-sm text-slate-600">ou acesse <b className="text-slate-900">{origin.replace(/^https?:\/\//, '')}/ao-vivo</b> e digite</p>
        <p className="mt-1 text-5xl font-black tracking-[0.2em] text-indigo-700 tabular-nums">{state.code.slice(0, 3)} {state.code.slice(3)}</p>
        <p className="mt-3 text-xs text-slate-500">Informe só nome completo e empresa · {state.totalQuestions} perguntas · {state.questionSeconds} s cada</p>
      </section>
      <section className="rounded-3xl bg-white/5 border border-white/10 p-5 sm:p-6 flex flex-col min-h-[360px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl sm:text-3xl font-black flex items-center gap-3"><Users className="text-amber-300"/> {players.length === 0 ? 'Aguardando participantes…' : `${state.playerCount} na sala`}</h2>
          <Btn onClick={onStart} busy={busy}><Play size={20}/> Começar</Btn>
        </div>
        <p className="text-xs text-slate-400 mt-1">Clique em um nome para remover (ex.: nome ofensivo ou repetido).</p>
        <div className="mt-4 flex flex-wrap content-start gap-2 overflow-y-auto">
          {players.map(p => (
            <button key={p.id} type="button" onClick={() => onRemove(p.id)} title={`${p.company} — clique para remover`}
              className="group rounded-full bg-white/10 hover:bg-rose-500/30 px-4 py-2 text-base font-bold inline-flex items-center gap-2" style={{ animation: 'ev-pop .4s ease-out both' }}>
              {p.name.split(' ')[0]} <span className="text-xs font-semibold text-slate-400">{p.company}</span>
              <X size={14} className="opacity-0 group-hover:opacity-100"/>
            </button>
          ))}
        </div>
        {state.playerCount > players.length && <p className="mt-3 text-sm text-slate-400">+ {state.playerCount - players.length} participante(s)</p>}
      </section>
    </div>
  );
}

function Countdown({ state, remaining }: { state: LiveState; remaining: number }) {
  const n = Math.min(3, Math.ceil(Math.max(0, remaining - 600) / 1000));
  return (
    <div className="flex-1 grid place-items-center text-center">
      <div>
        <p className="text-2xl sm:text-4xl font-black text-amber-300">Pergunta {state.questionIndex + 1} de {state.totalQuestions}</p>
        <p key={n} className="mt-6 text-[9rem] sm:text-[14rem] leading-none font-black tabular-nums" style={{ animation: 'ev-zoom 1s ease-out both' }}>{n > 0 ? n : 'Já!'}</p>
      </div>
    </div>
  );
}

function QuestionView({ state, view, remaining }: { state: LiveState; view: LivePhase; remaining: number }) {
  const q = state.question;
  if (!q) return <div className="flex-1 grid place-items-center"><Loader2 className="animate-spin"/></div>;
  const reveal = view === 'REVEAL' ? state.reveal : null;
  const maxCount = Math.max(1, ...Object.values((reveal?.counts ?? {}) as Record<string, number>));
  return (
    <div className="flex-1 flex flex-col gap-5">
      <div className="flex items-center gap-5">
        <h2 className="flex-1 text-2xl sm:text-4xl lg:text-5xl font-black leading-tight">{q.text}</h2>
        {view === 'QUESTION'
          ? <TimerRing remainingMs={remaining} totalMs={state.questionSeconds * 1000} size={130}/>
          : <span className="rounded-2xl bg-emerald-500/20 text-emerald-200 px-4 py-3 font-black text-lg inline-flex items-center gap-2"><CheckCircle2/> Gabarito</span>}
      </div>
      <p className="text-lg font-bold text-slate-300"><b className="text-white text-2xl tabular-nums">{state.answeredCount}</b> de {state.playerCount} responderam</p>
      <div className={`grid gap-4 flex-1 content-start ${q.options.length > 4 ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 md:grid-cols-2'}`}>
        {q.options.map((o, i) => {
          const style = OPTION_STYLES[i % OPTION_STYLES.length];
          const isCorrect = reveal?.correctOptionId === o.id;
          const count = reveal?.counts[o.id] || 0;
          return (
            <div key={o.id} className={`relative rounded-2xl ${style.bg} px-5 py-5 sm:py-7 flex items-center gap-4 shadow-xl transition ${reveal && !isCorrect ? 'opacity-35' : ''} ${isCorrect ? 'ring-8 ' + style.ring : ''}`}>
              <OptionShape index={i} size={36}/>
              <span className="flex-1 text-xl sm:text-3xl font-black leading-tight">{o.text}</span>
              {reveal && <span className="flex items-center gap-2 text-2xl font-black tabular-nums">{isCorrect && <CheckCircle2 size={30}/>}{count}</span>}
              {reveal && <span className="absolute left-0 bottom-0 h-1.5 rounded-b-2xl bg-white/70" style={{ width: `${(count / maxCount) * 100}%`, transition: 'width .8s ease-out' }}/>}
            </div>
          );
        })}
      </div>
      {reveal?.explanation && <p className="rounded-2xl bg-white/10 px-5 py-4 text-lg text-slate-100"><b className="text-amber-300">Por quê?</b> {reveal.explanation}</p>}
    </div>
  );
}

const ROW_H = 68;

function Leaderboard({ rows, memory, final = false }: { rows: LiveBoardRow[]; memory: React.MutableRefObject<Map<string, number>>; final?: boolean }) {
  // `memory` guarda a posição de cada um no placar anterior, para mostrar quem subiu.
  const previous = memory;
  const [moves, setMoves] = useState<Record<string, number>>({});
  const signature = rows.map(r => r.id + ':' + r.rank).join(',');
  useEffect(() => {
    const next: Record<string, number> = {};
    for (const r of rows) { const before = previous.current.get(r.id); if (before && before !== r.rank) next[r.id] = before - r.rank; }
    setMoves(next);
    previous.current = new Map(rows.map(r => [r.id, r.rank]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  const top = rows.slice(0, 10);
  return (
    <div className="flex-1 max-w-4xl w-full mx-auto">
      <h2 className="text-3xl sm:text-4xl font-black flex items-center gap-3 mb-5"><Trophy className="text-amber-300" size={36}/> {final ? 'Classificação final' : 'Placar'}</h2>
      {top.length === 0 ? <p className="text-slate-400 text-xl">Ninguém pontuou ainda.</p> :
        <div className="relative" style={{ height: top.length * ROW_H }}>
          {top.map((p, i) => {
            const medal = i === 0 ? 'bg-gradient-to-br from-yellow-300 to-amber-500 text-slate-900' : i === 1 ? 'bg-gradient-to-br from-slate-100 to-slate-400 text-slate-900' : i === 2 ? 'bg-gradient-to-br from-orange-300 to-orange-600 text-slate-900' : 'bg-white/10 text-slate-200';
            const moved = moves[p.id];
            return (
              <div key={p.id} className="ev-row absolute left-0 right-0" style={{ top: i * ROW_H, height: ROW_H - 10 }}>
                <div className={`h-full rounded-2xl flex items-center gap-4 px-4 ${i < 3 ? 'bg-white/10 border border-white/15' : 'bg-white/[0.05]'}`} style={moved && moved > 0 ? { animation: 'ev-flash 1.6s ease-out' } : undefined}>
                  <span className={`shrink-0 h-11 w-11 rounded-full grid place-items-center font-black text-lg ${medal}`}>{p.rank}º</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-black text-lg sm:text-2xl truncate">{p.name}{moved && moved > 0 ? <span className="ml-2 text-sm font-black text-emerald-300">▲ {moved}</span> : null}</p>
                    <p className="text-xs sm:text-sm text-slate-400 truncate">{p.company} · {p.correctCount} acerto{p.correctCount === 1 ? '' : 's'}{p.correctCount ? ` · ${formatMs(p.correctTimeMs)}` : ''}</p>
                  </div>
                  <p className="text-2xl sm:text-4xl font-black text-amber-300 tabular-nums">{p.score}</p>
                </div>
              </div>
            );
          })}
        </div>}
    </div>
  );
}
