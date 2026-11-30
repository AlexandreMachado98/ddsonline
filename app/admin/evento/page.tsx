'use client';

// Modo Evento: cria um questionário a partir de um CSV, exibe QR Code para o público
// participar (apenas nome + empresa) e acompanha o placar ao vivo até revelar o grande vencedor.

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft, CheckCircle2, Copy, Crown, Download, FileUp, Loader2, Maximize2, Minimize2,
  PartyPopper, Play, QrCode, RotateCcw, Timer, Trash2, Trophy, Users, X
} from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import { decodeCsvBytes, parseEventCsv, type EventCsvQuestion } from '@/lib/eventCsv';

type Standing = {
  key: string; name: string; company: string | null; totalPoints: number; quizParticipations: number;
  league: { correctAnswers: number; totalQuestions: number; totalTimeSeconds: number; missingTime: number; lastSubmittedAt: string | null };
  tiebreak: string | null; submittedAt: string | null;
};
type EventInfo = { id: string; title: string; status: string; shareToken: string; questionCount: number; createdAt: string; closedAt: string | null; pointsPerCorrect: number };
type EventListItem = { id: string; title: string; status: string; shareToken: string; createdAt: string; _count: { questions: number; attempts: number } };

const CSV_MODEL = 'Pergunta;Alternativa A;Alternativa B;Alternativa C;Alternativa D;Gabarito;Explicacao\n' +
  '"O que significa APR?";"Análise Preliminar de Risco";"Autorização de Produção Rotineira";"Avaliação de Ponto de Reunião";"Análise de Prazo de Retorno";A;"Ferramenta para identificar perigos antes da atividade."\n' +
  '"Qual é a primeira atitude diante de uma condição insegura?";"Ignorar";"Interromper a atividade e comunicar o responsável";"Continuar para cumprir o prazo";"Pedir a outro colega que assuma";B;"Pare e comunique."\n';

const TIEBREAK: Record<string, string> = {
  acertos: 'mais acertos', tempo: 'menor tempo', 'questionários': 'mais respostas', envio: 'terminou antes', 'empate total': 'empate'
};

function formatDuration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60), r = s % 60;
  return m ? `${m}min${String(r).padStart(2, '0')}s` : `${r}s`;
}

async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error || 'Falha na comunicação com o servidor.');
  return data;
}

export default function EventoPage() {
  return <Suspense fallback={<div className="min-h-screen grid place-items-center"><Loader2 className="animate-spin"/></div>}><EventoRouter/></Suspense>;
}

function EventoRouter() {
  const id = useSearchParams().get('id');
  return id ? <LiveScreen id={id}/> : <EventSetup/>;
}

// ---------------------------------------------------------------------------
// 1. Criação do evento e lista dos eventos já criados

function EventSetup() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState<EventCsvQuestion[]>([]);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<EventListItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(true);

  useEffect(() => {
    api('/api/eventos').then(d => setEvents(d.events || [])).catch(e => setError(e.message)).finally(() => setLoadingEvents(false));
  }, []);

  const readFile = async (file: File) => {
    setError(''); setQuestions([]); setFileName(file.name);
    const ext = file.name.split('.').pop()?.toLowerCase();
    try {
      if (ext === 'csv' || ext === 'txt') {
        const parsed = parseEventCsv(decodeCsvBytes(await file.arrayBuffer()));
        setQuestions(parsed);
      } else if (['xlsx', 'docx', 'pdf'].includes(ext || '')) {
        // Reaproveita o importador existente de questionários.
        const form = new FormData(); form.append('file', file);
        const res = await fetch('/api/questionarios/importar', { method: 'POST', body: form });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Não foi possível ler o arquivo.');
        setQuestions((data.questions || []).map((q: any) => ({
          text: q.text, explanation: q.explanation,
          type: q.options.filter((o: any) => o.correct).length > 1 ? 'MULTIPLE_CHOICE' : 'SINGLE_CHOICE',
          options: q.options.map((o: any) => ({ text: o.text, correct: Boolean(o.correct) }))
        })));
      } else throw new Error('Envie um arquivo .csv (ou .xlsx, .docx, .pdf).');
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    } catch (e: any) { setError(e.message || 'Arquivo inválido.'); }
  };

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const removeEvent = async (ev: EventListItem) => {
    if (!window.confirm(`Excluir o evento "${ev.title}"?\n\nAs ${ev._count.questions} perguntas e as ${ev._count.attempts} respostas serão apagadas definitivamente. Essa ação não pode ser desfeita.`)) return;
    setDeletingId(ev.id); setError('');
    try {
      await api('/api/eventos', { method: 'DELETE', body: JSON.stringify({ id: ev.id }) });
      setEvents(list => list.filter(e => e.id !== ev.id));
    } catch (e: any) { setError(e.message); }
    finally { setDeletingId(null); }
  };

  const downloadModel = () => {
    const blob = new Blob(['﻿' + CSV_MODEL], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'modelo-evento-ddson.csv'; a.click();
    URL.revokeObjectURL(a.href);
  };

  const create = async () => {
    if (!title.trim()) { setError('Dê um nome ao evento.'); return; }
    if (!questions.length) { setError('Envie o arquivo com as perguntas.'); return; }
    setBusy(true); setError('');
    try {
      const data = await api('/api/eventos', { method: 'POST', body: JSON.stringify({ title: title.trim(), questions }) });
      router.push('/admin/evento?id=' + data.event.id);
    } catch (e: any) { setError(e.message); setBusy(false); }
  };

  return (
    <AppShell breadcrumbs={[{ label: 'Avaliações', href: '/admin/questionarios' }, { label: 'Modo Evento' }]}>
      <div className="space-y-6 max-w-5xl">
        <header className="rounded-2xl bg-gradient-to-br from-[#0F1F38] to-indigo-900 text-white px-5 py-6 sm:px-7">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-black uppercase tracking-wider"><PartyPopper size={16}/> Modo Evento</div>
          <h1 className="mt-2 text-2xl font-black">Competição ao vivo por questionário</h1>
          <p className="mt-1 text-sm text-slate-300 max-w-2xl">Envie o CSV com as perguntas, projete o QR Code e acompanhe o placar em tempo real. O público responde informando só <b>nome</b> e <b>empresa</b> — sem matrícula, foto ou assinatura.</p>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="rounded-xl bg-white/10 px-3 py-2"><b className="text-amber-300">{10} pontos</b> por resposta certa</div>
            <div className="rounded-xl bg-white/10 px-3 py-2">Empate: <b className="text-amber-300">menor tempo</b> vence</div>
            <div className="rounded-xl bg-white/10 px-3 py-2">Vale a <b className="text-amber-300">1ª tentativa</b> de cada pessoa</div>
          </div>
        </header>

        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <h2 className="font-black text-slate-900 text-lg">Criar evento</h2>
          <label className="block text-xs font-bold text-slate-700">Nome do evento
            <input value={title} maxLength={150} onChange={e => setTitle(e.target.value)} placeholder="Ex.: Quiz SIPAT 2026 — Segurança em Primeiro Lugar" className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3 text-sm font-medium outline-none focus:border-indigo-500"/>
          </label>
          <div>
            <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-400 px-4 py-8 cursor-pointer text-center transition">
              <FileUp className="text-indigo-600" size={30}/>
              <span className="font-extrabold text-slate-800 text-sm">{fileName ? fileName : 'Clique para enviar o CSV das perguntas'}</span>
              <span className="text-xs text-slate-500">Colunas: Pergunta, Alternativa A, Alternativa B, (C, D…), Gabarito, Explicação (opcional). Também aceita .xlsx</span>
              <input type="file" accept=".csv,.txt,.xlsx,.docx,.pdf" className="sr-only" onChange={e => { const f = e.target.files?.[0]; if (f) readFile(f); e.target.value = ''; }}/>
            </label>
            <button type="button" onClick={downloadModel} className="mt-2 text-xs font-bold text-indigo-700 inline-flex items-center gap-1.5 hover:underline"><Download size={13}/> Baixar modelo de CSV</button>
          </div>

          {questions.length > 0 && <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <p className="text-sm font-extrabold text-emerald-800 flex items-center gap-2"><CheckCircle2 size={16}/> {questions.length} pergunta(s) prontas · até {questions.length * 10} pontos por pessoa</p>
            <ol className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
              {questions.map((q, i) => <li key={i} className="rounded-lg bg-white border border-slate-200 px-3 py-2 text-sm">
                <p className="font-bold text-slate-800">{i + 1}. {q.text}</p>
                <p className="mt-1 flex flex-wrap gap-1.5 text-xs">{q.options.map((o, j) => <span key={j} className={`rounded-md px-2 py-0.5 ${o.correct ? 'bg-emerald-100 text-emerald-800 font-bold' : 'bg-slate-100 text-slate-600'}`}>{'ABCDEFGH'[j]}) {o.text}</span>)}</p>
              </li>)}
            </ol>
          </div>}

          <div className="flex justify-end">
            <button type="button" disabled={busy || !questions.length} onClick={create} className="rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-5 py-3 text-sm font-black text-white inline-flex items-center gap-2">
              {busy ? <Loader2 size={16} className="animate-spin"/> : <Play size={16}/>} Criar evento e abrir telão
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
          <h2 className="font-black text-slate-900 text-lg mb-3">Eventos criados</h2>
          {loadingEvents ? <Loader2 className="animate-spin text-slate-400"/> : events.length === 0 ? <p className="text-sm text-slate-500">Nenhum evento ainda.</p> :
            <ul className="divide-y divide-slate-100">{events.map(ev => <li key={ev.id} className="py-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[200px]">
                <p className="font-bold text-slate-800">{ev.title}</p>
                <p className="text-xs text-slate-500">{new Date(ev.createdAt).toLocaleString('pt-BR')} · {ev._count.questions} perguntas · {ev._count.attempts} respostas</p>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase ${ev.status === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>{ev.status === 'PUBLISHED' ? 'Ao vivo' : 'Encerrado'}</span>
              <Link href={'/admin/evento?id=' + ev.id} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-extrabold text-white">{ev.status === 'PUBLISHED' ? 'Abrir telão' : 'Ver resultado'}</Link>
              {ev.status !== 'PUBLISHED' && <button type="button" disabled={deletingId === ev.id} onClick={() => removeEvent(ev)} className="rounded-lg border border-red-200 px-2.5 py-2 text-xs font-bold text-red-600 hover:bg-red-50 inline-flex items-center gap-1.5 disabled:opacity-50" title="Excluir evento encerrado">{deletingId === ev.id ? <Loader2 size={13} className="animate-spin"/> : <Trash2 size={13}/>} Excluir</button>}
            </li>)}</ul>}
        </section>
      </div>
    </AppShell>
  );
}

// ---------------------------------------------------------------------------
// 2. Telão ao vivo

const ROW_H = 64;
const MAX_ROWS = 10;

function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now(), initial = from.current, diff = value - initial;
    if (!diff) return;
    let frame = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 900);
      setShown(Math.round(initial + diff * (1 - Math.pow(1 - k, 3))));
      if (k < 1) frame = requestAnimationFrame(step); else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); from.current = value; };
  }, [value]);
  return <>{shown}</>;
}

function LiveScreen({ id }: { id: string }) {
  const [event, setEvent] = useState<EventInfo | null>(null);
  const [board, setBoard] = useState<Standing[]>([]);
  const [error, setError] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const [bigQr, setBigQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [showFinal, setShowFinal] = useState(false);
  const known = useRef<Map<string, number> | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const link = typeof window !== 'undefined' && event ? `${window.location.origin}/questionario/${event.shareToken}` : '';

  const load = useCallback(async () => {
    try {
      const data = await api('/api/eventos?id=' + encodeURIComponent(id));
      const next: Standing[] = data.leaderboard || [];
      // Detecta novos participantes / mudanças de pontuação para animar.
      if (known.current) {
        const fresh: { id: number; text: string }[] = [];
        const flashes: Record<string, number> = {};
        for (const p of next) {
          const before = known.current.get(p.key);
          if (before === undefined) { fresh.push({ id: Date.now() + Math.random(), text: `${p.name.split(' ')[0]}${p.company ? ' (' + p.company + ')' : ''} entrou com ${p.totalPoints} pts!` }); flashes[p.key] = Date.now(); }
          else if (before !== p.totalPoints) flashes[p.key] = Date.now();
        }
        if (fresh.length) {
          setToasts(t => [...t, ...fresh].slice(-4));
          fresh.forEach(f => setTimeout(() => setToasts(t => t.filter(x => x.id !== f.id)), 5000));
        }
        if (Object.keys(flashes).length) setFlash(f => ({ ...f, ...flashes }));
      }
      known.current = new Map(next.map(p => [p.key, p.totalPoints]));
      setEvent(data.event);
      setBoard(next);
      setError('');
    } catch (e: any) { setError(e.message); }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (event?.status === 'CLOSED') return;
    const t = window.setInterval(load, 4000);
    return () => window.clearInterval(t);
  }, [load, event?.status]);
  useEffect(() => { if (event?.status === 'CLOSED') setShowFinal(true); }, [event?.status]);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else (rootRef.current || document.documentElement).requestFullscreen?.().catch(() => undefined);
  };

  const finish = async () => {
    if (!window.confirm('Encerrar o evento agora? Ninguém mais poderá responder e o grande vencedor será revelado.')) return;
    setBusy(true);
    try { await api('/api/eventos', { method: 'PATCH', body: JSON.stringify({ id, action: 'finish' }) }); await load(); setShowFinal(true); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const reopen = async () => {
    if (!window.confirm('Reabrir o evento para novas respostas?')) return;
    setBusy(true);
    try { await api('/api/eventos', { method: 'PATCH', body: JSON.stringify({ id, action: 'reopen' }) }); setShowFinal(false); await load(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const router = useRouter();
  const removeEvent = async () => {
    if (!event || !window.confirm(`Excluir o evento "${event.title}"?\n\nTodas as perguntas e as ${board.length} respostas serão apagadas definitivamente. Essa ação não pode ser desfeita.`)) return;
    setBusy(true);
    try { await api('/api/eventos', { method: 'DELETE', body: JSON.stringify({ id }) }); router.push('/admin/evento'); }
    catch (e: any) { setError(e.message); setBusy(false); }
  };
  const copy = () => { navigator.clipboard?.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); };

  const visible = board.slice(0, MAX_ROWS);
  const maxPoints = (event?.questionCount || 0) * (event?.pointsPerCorrect || 10);

  if (!event) return <div className="min-h-screen bg-slate-950 text-white grid place-items-center">{error ? <div className="text-center space-y-3"><p className="text-rose-300 font-bold">{error}</p><Link href="/admin/evento" className="text-sm underline">Voltar</Link></div> : <Loader2 className="animate-spin" size={36}/>}</div>;

  return (
    <div ref={rootRef} className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#1e1b4b,_#020617_70%)] text-white overflow-hidden relative">
      <style>{`
        @keyframes ev-flash { 0% { box-shadow: 0 0 0 0 rgba(250,204,21,.9); background: rgba(250,204,21,.35); } 100% { box-shadow: 0 0 0 14px rgba(250,204,21,0); } }
        @keyframes ev-toast { from { transform: translateY(20px); opacity: 0 } to { transform: none; opacity: 1 } }
        @keyframes ev-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
        @keyframes ev-rise { from { transform: translateY(120%); opacity: 0 } to { transform: none; opacity: 1 } }
        @keyframes ev-pop { 0% { transform: scale(.3); opacity: 0 } 70% { transform: scale(1.08) } 100% { transform: scale(1); opacity: 1 } }
        @keyframes ev-confetti { 0% { transform: translateY(-10vh) rotate(0); opacity: 1 } 100% { transform: translateY(110vh) rotate(720deg); opacity: .9 } }
        @keyframes ev-glow { 0%,100% { filter: drop-shadow(0 0 12px rgba(250,204,21,.5)) } 50% { filter: drop-shadow(0 0 32px rgba(250,204,21,.95)) } }
        .ev-row { transition: top .8s cubic-bezier(.22,1,.36,1); }
      `}</style>

      {/* Barra superior */}
      <header className="flex flex-wrap items-center gap-3 px-4 sm:px-8 pt-4">
        {!fullscreen && <Link href="/admin/evento" className="rounded-lg bg-white/10 hover:bg-white/20 p-2" title="Voltar"><ArrowLeft size={18}/></Link>}
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-black uppercase tracking-[0.25em] text-amber-300 flex items-center gap-2">
            {event.status === 'PUBLISHED' ? <><span className="h-2.5 w-2.5 rounded-full bg-red-500" style={{ animation: 'ev-pulse 1.2s infinite' }}/> Ao vivo</> : 'Evento encerrado'}
          </p>
          <h1 className="text-2xl sm:text-4xl font-black truncate">{event.title}</h1>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-xl bg-white/10 px-3 py-2 font-bold inline-flex items-center gap-2"><Users size={16} className="text-amber-300"/> {board.length} participante{board.length === 1 ? '' : 's'}</span>
          <span className="hidden md:inline-flex rounded-xl bg-white/10 px-3 py-2 font-bold">{event.questionCount} perguntas · {event.pointsPerCorrect} pts/acerto</span>
          <button type="button" onClick={toggleFullscreen} className="rounded-xl bg-white/10 hover:bg-white/20 p-2.5" title="Tela cheia">{fullscreen ? <Minimize2 size={18}/> : <Maximize2 size={18}/>}</button>
          {event.status === 'PUBLISHED'
            ? <button type="button" disabled={busy} onClick={finish} className="rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 px-4 py-2.5 font-black inline-flex items-center gap-2 disabled:opacity-60"><Crown size={17}/> Encerrar e revelar vencedor</button>
            : <>
              <button type="button" onClick={() => setShowFinal(true)} className="rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 px-4 py-2.5 font-black inline-flex items-center gap-2"><Trophy size={17}/> Resultado final</button>
              {!fullscreen && <button type="button" disabled={busy} onClick={reopen} className="rounded-xl bg-white/10 hover:bg-white/20 px-3 py-2.5 font-bold inline-flex items-center gap-2"><RotateCcw size={16}/> Reabrir</button>}
              {!fullscreen && <button type="button" disabled={busy} onClick={removeEvent} className="rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-200 px-3 py-2.5 font-bold inline-flex items-center gap-2" title="Excluir evento encerrado"><Trash2 size={16}/> Excluir</button>}
            </>}
        </div>
      </header>
      {error && <p className="mx-8 mt-2 rounded-lg bg-rose-500/20 px-3 py-2 text-sm text-rose-200">{error}</p>}

      <main className="grid grid-cols-1 lg:grid-cols-[minmax(280px,380px)_1fr] gap-6 px-4 sm:px-8 py-6">
        {/* QR Code */}
        <section className="rounded-3xl bg-white text-slate-900 p-5 flex flex-col items-center text-center shadow-2xl self-start">
          <p className="text-xs font-black uppercase tracking-widest text-indigo-700">{event.status === 'PUBLISHED' ? 'Participe agora!' : 'Inscrições encerradas'}</p>
          <p className="text-sm text-slate-600 mt-1">Aponte a câmera do celular para o código</p>
          <button type="button" onClick={() => setBigQr(true)} className={`mt-3 rounded-2xl border-4 border-indigo-600 p-3 bg-white ${event.status !== 'PUBLISHED' ? 'opacity-30' : ''}`} title="Ampliar QR Code">
            <QRCodeSVG value={link || 'https://'} size={240} level="M"/>
          </button>
          <p className="mt-3 text-[11px] text-slate-500 break-all">{link}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={copy} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5">{copied ? <CheckCircle2 size={13} className="text-emerald-600"/> : <Copy size={13}/>} {copied ? 'Copiado' : 'Copiar link'}</button>
            <button type="button" onClick={() => setBigQr(true)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5"><QrCode size={13}/> Ampliar</button>
          </div>
          <ul className="mt-4 w-full text-left text-xs text-slate-600 space-y-1.5 border-t border-slate-100 pt-3">
            <li>✅ Informe só <b>nome completo</b> e <b>empresa</b></li>
            <li>⭐ Cada acerto vale <b>{event.pointsPerCorrect} pontos</b></li>
            <li>⏱️ Empate? Vence quem terminou em <b>menos tempo</b></li>
            <li>☝️ Cada pessoa responde <b>uma vez</b></li>
          </ul>
        </section>

        {/* Placar */}
        <section className="rounded-3xl bg-white/5 border border-white/10 p-4 sm:p-6 backdrop-blur">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg sm:text-2xl font-black flex items-center gap-2"><Trophy className="text-amber-300"/> Classificação</h2>
            <span className="text-xs text-slate-400">atualiza sozinho a cada 4 s</span>
          </div>
          {board.length === 0 ? <div className="py-20 text-center text-slate-400">
            <QrCode size={48} className="mx-auto mb-3 opacity-50"/>
            <p className="text-xl font-bold text-slate-200">Aguardando os primeiros participantes…</p>
            <p className="text-sm mt-1">Escaneie o QR Code e seja o primeiro no placar!</p>
          </div> : <>
            <div className="relative" style={{ height: visible.length * ROW_H }}>
              {visible.map((p, i) => {
                const flashed = flash[p.key] && Date.now() - flash[p.key] < 3000;
                const medal = i === 0 ? 'bg-gradient-to-br from-yellow-300 to-amber-500 text-slate-900' : i === 1 ? 'bg-gradient-to-br from-slate-100 to-slate-400 text-slate-900' : i === 2 ? 'bg-gradient-to-br from-orange-300 to-orange-600 text-slate-900' : 'bg-white/10 text-slate-200';
                return <div key={p.key} className="ev-row absolute left-0 right-0 px-1" style={{ top: i * ROW_H, height: ROW_H - 8 }}>
                  <div key={flash[p.key] || 0} className={`h-full rounded-2xl flex items-center gap-3 px-3 sm:px-4 ${i < 3 ? 'bg-white/10 border border-white/15' : 'bg-white/[0.04]'}`} style={flashed ? { animation: 'ev-flash 1.6s ease-out' } : undefined}>
                    <span className={`shrink-0 h-10 w-10 rounded-full grid place-items-center font-black ${medal}`}>{i + 1}º</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-black text-base sm:text-lg truncate">{p.name}</p>
                      <p className="text-xs text-slate-400 truncate">{p.company || '—'}{p.tiebreak && <span className="ml-2 rounded bg-indigo-500/30 px-1.5 py-0.5 text-[10px] font-bold text-indigo-200">desempate: {TIEBREAK[p.tiebreak] || p.tiebreak}</span>}</p>
                    </div>
                    <div className="hidden sm:block text-right text-xs text-slate-300 w-24">
                      <p><b className="text-white">{p.league.correctAnswers}</b>/{p.league.totalQuestions} acertos</p>
                      <p className="inline-flex items-center gap-1"><Timer size={11}/>{formatDuration(p.league.totalTimeSeconds)}</p>
                    </div>
                    <div className="text-right w-20 sm:w-24">
                      <p className="text-2xl sm:text-3xl font-black text-amber-300 tabular-nums"><CountUp value={p.totalPoints}/></p>
                      <p className="text-[10px] text-slate-400 -mt-1">{maxPoints ? `de ${maxPoints}` : 'pts'}</p>
                    </div>
                  </div>
                </div>;
              })}
            </div>
            {board.length > MAX_ROWS && <p className="mt-2 text-center text-sm text-slate-400">+ {board.length - MAX_ROWS} participante(s) na disputa</p>}
          </>}
        </section>
      </main>

      {/* Avisos de novos participantes */}
      <div className="fixed bottom-5 left-5 space-y-2 z-30">
        {toasts.map(t => <div key={t.id} className="rounded-xl bg-emerald-500 text-slate-950 px-4 py-2.5 font-bold shadow-xl flex items-center gap-2" style={{ animation: 'ev-toast .4s ease-out' }}><PartyPopper size={16}/> {t.text}</div>)}
      </div>

      {/* QR Code ampliado */}
      {bigQr && <div className="fixed inset-0 z-40 bg-slate-950/95 grid place-items-center p-6" onClick={() => setBigQr(false)}>
        <div className="text-center" onClick={e => e.stopPropagation()}>
          <p className="text-3xl sm:text-5xl font-black mb-6">Escaneie e participe!</p>
          <div className="inline-block rounded-3xl bg-white p-6"><QRCodeSVG value={link || 'https://'} size={Math.min(560, typeof window !== 'undefined' ? window.innerHeight - 260 : 480)} level="M"/></div>
          <p className="mt-4 text-slate-300 break-all">{link}</p>
          <button type="button" onClick={() => setBigQr(false)} className="mt-6 rounded-xl bg-white/10 px-4 py-2 font-bold inline-flex items-center gap-2"><X size={16}/> Fechar</button>
        </div>
      </div>}

      {showFinal && <FinalReveal event={event} board={board} onClose={() => setShowFinal(false)}/>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Revelação do grande vencedor

function FinalReveal({ event, board, onClose }: { event: EventInfo; board: Standing[]; onClose: () => void }) {
  // 0: suspense · 1: 3º lugar · 2: 2º lugar · 3: "e o grande vencedor é..." · 4: campeão
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const times = [1200, 3200, 5200, 8200];
    const timers = times.map((ms, i) => window.setTimeout(() => setStage(i + 1), ms));
    return () => timers.forEach(t => window.clearTimeout(t));
  }, []);
  const [first, second, third] = board;
  const confetti = useMemo(() => Array.from({ length: 90 }, (_, i) => ({
    left: Math.random() * 100, delay: Math.random() * 3, duration: 3 + Math.random() * 3,
    color: ['#facc15', '#f97316', '#22c55e', '#38bdf8', '#e879f9', '#ffffff'][i % 6], size: 6 + Math.random() * 8
  })), []);

  const Pedestal = ({ p, place, height, show, color }: { p?: Standing; place: number; height: string; show: boolean; color: string }) => (
    <div className="flex flex-col items-center justify-end w-full">
      <div className="text-center mb-3 min-h-[96px] flex flex-col justify-end" style={show ? { animation: 'ev-pop .7s ease-out both' } : { opacity: 0 }}>
        {p ? <>
          <p className={`font-black leading-tight ${place === 1 ? 'text-2xl sm:text-4xl text-amber-300' : 'text-lg sm:text-2xl'}`}>{p.name}</p>
          <p className="text-xs sm:text-sm text-slate-300">{p.company || '—'}</p>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">{p.totalPoints} pts · {p.league.correctAnswers}/{p.league.totalQuestions} · {formatDuration(p.league.totalTimeSeconds)}</p>
        </> : <p className="text-slate-500">—</p>}
      </div>
      <div className={`w-full rounded-t-2xl ${color} grid place-items-start justify-center pt-3 text-4xl sm:text-6xl font-black text-slate-900/80 shadow-2xl`} style={{ height, ...(show ? { animation: 'ev-rise .8s ease-out both' } : { opacity: 0 }) }}>{place}º</div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 bg-[radial-gradient(ellipse_at_center,_#312e81,_#020617_75%)] text-white overflow-hidden flex flex-col">
      {stage >= 4 && confetti.map((c, i) => <span key={i} className="absolute top-0 rounded-sm pointer-events-none" style={{ left: c.left + '%', width: c.size, height: c.size * 0.5, background: c.color, animation: `ev-confetti ${c.duration}s linear ${c.delay}s infinite` }}/>)}
      <div className="flex justify-end p-4 relative z-10">
        <button type="button" onClick={onClose} className="rounded-xl bg-white/10 hover:bg-white/20 px-3 py-2 text-sm font-bold inline-flex items-center gap-2"><X size={16}/> Ver classificação</button>
      </div>
      <div className="text-center px-4 relative z-10">
        <p className="text-sm font-black uppercase tracking-[0.3em] text-amber-300">Resultado final</p>
        <h2 className="text-2xl sm:text-4xl font-black mt-1">{event.title}</h2>
        <p className="mt-4 h-12 text-xl sm:text-3xl font-black text-slate-200">
          {stage === 0 && 'Preparando o pódio…'}
          {stage === 3 && <span style={{ animation: 'ev-pulse 1s infinite' }}>🥁 E o grande vencedor é…</span>}
          {stage >= 4 && first && <span className="text-amber-300 inline-flex items-center gap-2" style={{ animation: 'ev-pop .6s ease-out both' }}><Crown/> Parabéns, {first.name.split(' ')[0]}!</span>}
        </p>
      </div>
      {board.length === 0 ? <p className="flex-1 grid place-items-center text-slate-400 text-xl">Nenhum participante respondeu.</p> :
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
