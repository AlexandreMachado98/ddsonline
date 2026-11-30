'use client';

// Celular do participante no Modo Ao Vivo: entra com nome e empresa, responde tocando nas cores
// e vê o resultado de cada pergunta e a própria posição.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, Hourglass, Loader2, LogIn, Trophy, XCircle } from 'lucide-react';
import { OPTION_STYLES, OptionShape, TimerRing, useLiveDisplay, useLiveState } from '@/components/liveQuizUi';

type Me = {
  name: string; company: string; score: number; correctCount: number; streak: number; rank: number; players: number; totalQuestions: number;
  ahead: { name: string; gap: number } | null; currentQuestionId: string | null; answered: boolean;
  lastAnswer: { correct: boolean; points: number; elapsedMs: number } | null;
};
type Stored = { secret: string; name: string };

const storageKey = (code: string) => `ddson-ao-vivo-${code}`;
function readStored(code: string): Stored | null {
  try { const raw = window.localStorage.getItem(storageKey(code)); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function writeStored(code: string, value: Stored | null) {
  try {
    if (value) window.localStorage.setItem(storageKey(code), JSON.stringify(value));
    else window.localStorage.removeItem(storageKey(code));
  } catch { /* navegação privada: segue sem reconexão automática */ }
}

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok && data.success, status: res.status, data };
}

export default function LivePlayerPage({ params }: { params: { code: string } }) {
  const code = params.code;
  const [stored, setStored] = useState<Stored | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => { setStored(readStored(code)); setChecked(true); }, [code]);
  const join = useCallback((s: Stored) => { writeStored(code, s); setStored(s); }, [code]);
  const leave = useCallback(() => { writeStored(code, null); setStored(null); }, [code]);

  if (!/^\d{6}$/.test(code)) return <Shell><p className="font-bold">Código inválido.</p><Link href="/ao-vivo" className="underline">Digitar outro código</Link></Shell>;
  if (!checked) return <Shell><Loader2 className="animate-spin"/></Shell>;
  if (!stored) return <JoinForm code={code} onJoined={join}/>;
  return <Game code={code} stored={stored} onLeave={leave}/>;
}

function Shell({ children, tone = 'bg-gradient-to-b from-indigo-950 to-slate-950' }: { children: React.ReactNode; tone?: string }) {
  return <main className={`min-h-[100dvh] ${tone} text-white flex flex-col items-center justify-center p-5 text-center gap-3 transition-colors`}>{children}</main>;
}

function JoinForm({ code, onJoined }: { code: string; onJoined: (s: Stored) => void }) {
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().split(/\s+/).length < 2) { setError('Informe seu nome completo (nome e sobrenome).'); return; }
    if (!company.trim()) { setError('Informe a empresa em que você trabalha.'); return; }
    setBusy(true); setError('');
    const r = await post(`/api/ao-vivo/${code}/entrar`, { name, company }).catch(() => null);
    setBusy(false);
    if (!r) { setError('Sem conexão. Tente de novo.'); return; }
    if (!r.ok) { setError(r.data.error || 'Não foi possível entrar.'); return; }
    onJoined({ secret: r.data.player.secret, name: r.data.player.name });
  };
  return (
    <Shell>
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 text-left">
        <div className="text-center">
          <p className="text-xs font-black uppercase tracking-[0.3em] text-amber-300">Sala {code.slice(0, 3)} {code.slice(3)}</p>
          <h1 className="mt-2 text-3xl font-black">Entrar na partida</h1>
          <p className="text-sm text-slate-300 mt-1">Sem matrícula, foto ou assinatura.</p>
        </div>
        <label className="block text-sm font-bold">Nome completo
          <input value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={160} placeholder="Nome e sobrenome" className="mt-1 w-full rounded-xl bg-white text-slate-900 px-4 py-3.5 text-base outline-none focus:ring-4 focus:ring-amber-400"/>
        </label>
        <label className="block text-sm font-bold">Empresa em que trabalha
          <input value={company} onChange={e => setCompany(e.target.value)} autoComplete="organization" maxLength={160} placeholder="Ex.: AM TST" className="mt-1 w-full rounded-xl bg-white text-slate-900 px-4 py-3.5 text-base outline-none focus:ring-4 focus:ring-amber-400"/>
        </label>
        {error && <p role="alert" className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{error}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-2xl bg-amber-400 text-slate-900 py-4 text-lg font-black inline-flex items-center justify-center gap-2 disabled:opacity-60">
          {busy ? <Loader2 className="animate-spin" size={20}/> : <LogIn size={20}/>} Entrar
        </button>
      </form>
    </Shell>
  );
}

function Game({ code, stored, onLeave }: { code: string; stored: Stored; onLeave: () => void }) {
  const { state, error, serverNow } = useLiveState(code);
  const [me, setMe] = useState<Me | null>(null);
  // Resultado local do envio de cada pergunta: 'sent' (aceita) ou 'late' (chegou depois do fim do tempo).
  const [sent, setSent] = useState<Record<string, 'sent' | 'late'>>({});
  const [sending, setSending] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState('');
  // A pergunta abre no fim da contagem pelo relógio do servidor, sem esperar a próxima consulta.
  const display = useLiveDisplay(state, serverNow);
  const remaining = display.remaining;
  const view = display.phase;

  const loadMe = useCallback(async () => {
    const r = await post(`/api/ao-vivo/${code}/eu`, { secret: stored.secret }).catch(() => null);
    if (!r) return;
    if (r.status === 401 || r.status === 403) { if (r.status === 403) window.alert(r.data.error); onLeave(); return; }
    if (r.ok) setMe(r.data.me);
  }, [code, stored.secret, onLeave]);

  // Busca a própria situação quando a fase muda (não a cada segundo).
  const phaseKey = state ? `${state.phase}:${state.questionIndex}` : '';
  useEffect(() => { if (phaseKey) loadMe(); }, [phaseKey, loadMe]);

  const answer = async (questionId: string, optionId: string) => {
    if (sending || sent[questionId]) return;
    setSending(optionId); setAnswerError('');
    const r = await post(`/api/ao-vivo/${code}/responder`, { secret: stored.secret, questionId, optionId }).catch(() => null);
    setSending(null);
    if (!r) { setAnswerError('Sem conexão. Toque de novo.'); return; }
    if (r.status === 401) { onLeave(); return; }
    if (r.ok || /já respondeu/i.test(r.data.error || '')) { setSent(a => ({ ...a, [questionId]: 'sent' })); return; }
    if (r.status === 409) { setSent(a => ({ ...a, [questionId]: 'late' })); return; } // tempo acabou / pergunta encerrada
    setAnswerError(r.data.error || 'Não foi possível enviar. Toque de novo.');
  };

  // Se a resposta foi aceita mas o resultado ainda não veio (envio no último instante), busca de novo.
  const qid = state?.question?.id;
  const needsRetry = Boolean(view && (view === 'REVEAL' || view === 'LEADERBOARD') && qid && sent[qid] === 'sent' && me?.currentQuestionId === qid && !me.lastAnswer);
  useEffect(() => {
    if (!needsRetry) return;
    const t = window.setTimeout(loadMe, 1200);
    return () => window.clearTimeout(t);
  }, [needsRetry, loadMe]);

  if (!state) return <Shell>{error ? <p className="text-rose-200 font-bold">{error}</p> : <Loader2 className="animate-spin" size={32}/>}</Shell>;
  const first = (me?.name || stored.name).split(' ')[0];
  const footer = me && <p className="text-sm text-white/80 mt-2">{me.name} · <b className="text-white">{me.score} pts</b>{me.rank ? ` · ${me.rank}º de ${me.players}` : ''}</p>;

  if (view === 'LOBBY') return (
    <Shell>
      <CheckCircle2 size={56} className="text-emerald-400"/>
      <h1 className="text-3xl font-black">Você está dentro, {first}!</h1>
      <p className="text-slate-300">Procure seu nome no telão. A partida começa quando o apresentador iniciar.</p>
      <p className="text-sm text-slate-400">{state.playerCount} na sala · {state.totalQuestions} perguntas · {state.questionSeconds} s cada</p>
      <p className="mt-4 text-xs text-slate-500">Deixe esta tela aberta.</p>
    </Shell>
  );

  if (view === 'COUNTDOWN') return (
    <Shell>
      <p className="text-xl font-black text-amber-300">Pergunta {state.questionIndex + 1} de {state.totalQuestions}</p>
      <p className="text-8xl font-black tabular-nums">{Math.max(1, Math.ceil(Math.max(0, remaining - 600) / 1000))}</p>
      <p className="text-slate-300">Prepare-se!</p>
      {footer}
    </Shell>
  );

  if (view === 'QUESTION' && state.question) {
    const q = state.question;
    const chosen = sent[q.id] || (me?.currentQuestionId === q.id && me.answered ? 'sent' : '');
    if (chosen === 'late') return (
      <Shell>
        <Clock size={52} className="text-rose-300"/>
        <h1 className="text-2xl font-black">Sua resposta chegou depois do fim do tempo</h1>
        <p className="text-slate-300">Ela não foi contada. Fique atento à próxima pergunta!</p>
        {footer}
      </Shell>
    );
    if (chosen) return (
      <Shell>
        <Hourglass size={52} className="text-amber-300"/>
        <h1 className="text-2xl font-black">Resposta enviada!</h1>
        <p className="text-slate-300">Aguarde o tempo acabar para ver se acertou.</p>
        {footer}
      </Shell>
    );
    if (remaining <= 0) return (
      <Shell>
        <Clock size={52} className="text-amber-300"/>
        <h1 className="text-2xl font-black">Tempo esgotado!</h1>
        <p className="text-slate-300">Aguarde o gabarito no telão.</p>
        {footer}
      </Shell>
    );
    return (
      <main className="min-h-[100dvh] bg-slate-950 text-white flex flex-col p-3 gap-3">
        <div className="flex items-center gap-3">
          <TimerRing remainingMs={remaining} totalMs={state.questionSeconds * 1000} size={64}/>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-black uppercase tracking-widest text-amber-300">Pergunta {state.questionIndex + 1} de {state.totalQuestions}</p>
            <p className="text-base font-bold leading-snug">{q.text}</p>
          </div>
        </div>
        {answerError && <p role="alert" className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{answerError}</p>}
        <div className={`flex-1 grid gap-3 ${q.options.length > 4 ? 'grid-cols-2 grid-rows-3' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {q.options.map((o, i) => {
            const style = OPTION_STYLES[i % OPTION_STYLES.length];
            return (
              <button key={o.id} type="button" disabled={Boolean(sending) || remaining <= 0} onClick={() => answer(q.id, o.id)}
                className={`${style.bg} rounded-2xl px-4 py-4 flex items-center gap-3 text-left shadow-lg active:scale-95 transition disabled:opacity-60 min-h-[72px]`}
                aria-label={`${style.name}: ${o.text}`}>
                {sending === o.id ? <Loader2 className="animate-spin shrink-0" size={28}/> : <OptionShape index={i} size={30}/>}
                <span className="text-lg font-black leading-tight">{o.text}</span>
              </button>
            );
          })}
        </div>
      </main>
    );
  }

  if (view === 'REVEAL' || view === 'LEADERBOARD') {
    const last = me?.lastAnswer;
    const questionMatches = me?.currentQuestionId === state.question?.id;
    if (!me || !questionMatches || needsRetry) return <Shell><Loader2 className="animate-spin" size={32}/><p className="text-slate-300">Conferindo sua resposta…</p></Shell>;
    const wasLate = state.question && sent[state.question.id] === 'late';
    const tone = last?.correct ? 'bg-emerald-600' : last ? 'bg-rose-600' : 'bg-slate-700';
    return (
      <Shell tone={tone}>
        {last?.correct ? <CheckCircle2 size={64}/> : <XCircle size={64}/>}
        <h1 className="text-4xl font-black">{last?.correct ? 'Correto!' : last ? 'Incorreto' : wasLate ? 'Resposta fora do tempo' : 'Sem resposta'}</h1>
        {last?.correct && <p className="text-3xl font-black tabular-nums">+{last.points}</p>}
        {me.streak >= 2 && last?.correct && <p className="rounded-full bg-white/20 px-3 py-1 text-sm font-black">🔥 {me.streak} acertos seguidos</p>}
        <div className="mt-3 rounded-2xl bg-black/20 px-5 py-4 w-full max-w-xs">
          <p className="text-sm text-white/80">Sua posição</p>
          <p className="text-4xl font-black">{me.rank}º <span className="text-base font-bold text-white/70">de {me.players}</span></p>
          <p className="text-lg font-black">{me.score} pts</p>
          {me.ahead && <p className="text-sm text-white/85 mt-1">Faltam {me.ahead.gap} pts para alcançar {me.ahead.name.split(' ')[0]}</p>}
          {me.rank === 1 && <p className="text-sm font-bold mt-1">Você está na liderança! 🏆</p>}
        </div>
      </Shell>
    );
  }

  if (view === 'FINISHED') return (
    <Shell>
      <Trophy size={64} className="text-amber-300"/>
      <h1 className="text-3xl font-black">Fim de jogo!</h1>
      {me ? <>
        <p className="text-5xl font-black">{me.rank}º <span className="text-xl text-slate-300">de {me.players}</span></p>
        <p className="text-xl font-black text-amber-300">{me.score} pts · {me.correctCount}/{me.totalQuestions} acertos</p>
        {me.rank <= 3 && <p className="font-bold">Você está no pódio! Confira no telão 🎉</p>}
      </> : <Loader2 className="animate-spin"/>}
      <p className="mt-4 text-sm text-slate-400">Obrigado por participar, {first}.</p>
    </Shell>
  );

  return <Shell><Loader2 className="animate-spin" size={32}/>{footer}</Shell>;
}
