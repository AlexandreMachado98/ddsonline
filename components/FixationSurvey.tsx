'use client';

// Pesquisa de fixação, exibida logo depois da assinatura do DDS.
// As perguntas são sobre o último DDS que o colaborador assinou antes deste.

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, MessageSquareText, XCircle } from 'lucide-react';
import { MIN_DESCRIPTION_CHARS, MAX_DESCRIPTION_CHARS } from '@/lib/ddsFeedback';

type Phase =
  | { kind: 'loading' }
  | { kind: 'form'; options: string[]; positives: string[] }
  | { kind: 'done'; recallCorrect: boolean; previousTopic: string }
  | { kind: 'hidden' };

async function post(body: unknown) {
  const res = await fetch('/api/pesquisa', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error || 'Não foi possível enviar. Tente de novo.');
  return data;
}

export default function FixationSurvey({ attendanceId, proof, onFinished }: {
  attendanceId: string; proof: string;
  /** Chamado quando não há pesquisa, quando ela foi respondida ou se não carregar. */
  onFinished: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [recallChoice, setRecallChoice] = useState('');
  const [description, setDescription] = useState('');
  const [positives, setPositives] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    post({ action: 'start', attendanceId, proof })
      .then(d => {
        if (!alive) return;
        if (d.needed) setPhase({ kind: 'form', options: d.options || [], positives: d.positives || [] });
        else { setPhase({ kind: 'hidden' }); onFinished(); }
      })
      .catch(() => { if (alive) { setPhase({ kind: 'hidden' }); onFinished(); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attendanceId, proof]);

  if (phase.kind === 'hidden') return null;
  if (phase.kind === 'loading') {
    return <p className="text-xs text-slate-400 inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin"/> Carregando a pesquisa...</p>;
  }
  if (phase.kind === 'done') {
    return (
      <div className={`rounded-2xl border p-4 text-left space-y-1 ${phase.recallCorrect ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-amber-500/30 bg-amber-500/10'}`}>
        <p className={`text-sm font-black inline-flex items-center gap-1.5 ${phase.recallCorrect ? 'text-emerald-300' : 'text-amber-300'}`}>
          {phase.recallCorrect ? <CheckCircle2 size={16}/> : <XCircle size={16}/>}
          {phase.recallCorrect ? 'Você lembrou do tema anterior!' : 'Pesquisa enviada.'}
        </p>
        <p className="text-xs text-slate-300">O tema do seu DDS anterior foi: <strong className="text-white">{phase.previousTopic}</strong>. Obrigado por responder.</p>
      </div>
    );
  }

  const descLen = description.replace(/\s+/g, ' ').trim().length;
  const canSend = recallChoice && descLen >= MIN_DESCRIPTION_CHARS && positives.length > 0 && !sending;
  const togglePositive = (p: string) => setPositives(cur => cur.includes(p) ? cur.filter(x => x !== p) : [...cur, p]);

  const send = async () => {
    setSending(true); setError('');
    try {
      const d = await post({ action: 'answer', attendanceId, proof, recallChoice, description, positives });
      setPhase({ kind: 'done', recallCorrect: Boolean(d.recallCorrect), previousTopic: String(d.previousTopic || '') });
      onFinished();
    } catch (e: any) {
      setError(e.message);
    } finally { setSending(false); }
  };

  return (
    <div className="rounded-2xl border border-sky-500/30 bg-slate-950/80 p-4 text-left space-y-4">
      <div>
        <p className="text-[10px] font-black uppercase tracking-widest text-sky-300 inline-flex items-center gap-1.5"><MessageSquareText size={13}/> Pesquisa de fixação · 3 perguntas</p>
        <p className="text-xs text-slate-400 mt-1">Sobre o <b className="text-slate-200">último DDS que você assinou</b> antes deste.</p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-extrabold text-white mb-2">1. Qual foi o tema do DDS anterior?</legend>
        {phase.options.map(option => (
          <label key={option} className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm cursor-pointer min-h-[44px] ${recallChoice === option ? 'border-sky-400 bg-sky-500/15 text-white' : 'border-slate-700 bg-slate-900 text-slate-200'}`}>
            <input type="radio" name="recall" value={option} checked={recallChoice === option} onChange={() => setRecallChoice(option)} className="mt-0.5 accent-sky-400"/>
            <span className="break-words">{option}</span>
          </label>
        ))}
      </fieldset>

      <label className="block">
        <span className="block text-sm font-extrabold text-white mb-2">2. Descreva com suas palavras o assunto abordado no tema <span className="text-red-400">*</span></span>
        <textarea value={description} maxLength={MAX_DESCRIPTION_CHARS} rows={4} onChange={e => setDescription(e.target.value)}
          placeholder="Ex.: falamos sobre como travar a máquina antes da manutenção e por que usar o cadeado."
          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400"/>
        <span className={`block text-[11px] mt-1 ${descLen >= MIN_DESCRIPTION_CHARS ? 'text-slate-500' : 'text-amber-300'}`}>
          {descLen >= MIN_DESCRIPTION_CHARS ? 'Obrigado!' : `Obrigatório: escreva pelo menos ${MIN_DESCRIPTION_CHARS} letras (${descLen}/${MIN_DESCRIPTION_CHARS}).`}
        </span>
      </label>

      <fieldset>
        <legend className="text-sm font-extrabold text-white mb-2">3. O que esse tema trouxe de positivo para o seu dia a dia?</legend>
        <div className="flex flex-wrap gap-2">
          {phase.positives.map(p => (
            <button key={p} type="button" aria-pressed={positives.includes(p)} onClick={() => togglePositive(p)}
              className={`rounded-full border px-3 py-2 text-xs font-bold min-h-[40px] ${positives.includes(p) ? 'border-sky-400 bg-sky-500 text-slate-950' : 'border-slate-700 bg-slate-900 text-slate-200'}`}>
              {p}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Marque uma ou mais.</p>
      </fieldset>

      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300">{error}</p>}
      <button type="button" disabled={!canSend} onClick={send}
        className="w-full py-3.5 rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-sm min-h-[44px] inline-flex items-center justify-center gap-2 disabled:opacity-40">
        {sending ? <Loader2 size={16} className="animate-spin"/> : <CheckCircle2 size={16}/>} Enviar respostas
      </button>
    </div>
  );
}
