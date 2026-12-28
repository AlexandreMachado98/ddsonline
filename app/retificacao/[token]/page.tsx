'use client';

// Link enviado aos participantes de uma lista retificada: mostra o que mudou e colhe a nova assinatura.

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { CheckCircle2, FileText, Loader2 } from 'lucide-react';
import SignaturePad from '@/components/SignaturePad';

type Change = { field: string; label: string; before: string | null; after: string | null };
type Data = {
  meeting: {
    topic: string; farm: string; classification: string | null; instructorName: string | null; objective: string | null;
    programmaticContent: string | null; createdAt: string; endedAt: string | null; organizer: { name: string } | null;
    attachments: { id: string; fileName: string; displayName: string | null; description: string | null; mimeType: string; fileData: string }[];
  };
  edit: { createdAt: string; userName: string; reason: string; changes: Change[] };
  total: number; confirmed: number;
  pending: { id: string; name: string; role: string; needsRegistration: boolean }[];
};

const fmt = (v: string) => new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const value = (field: string, v: string | null) => (!v ? '(vazio)' : field === 'createdAt' || field === 'endedAt' ? fmt(v) : v);
const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const input = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';

export default function RectificationPage() {
  const token = String(useParams().token || '');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [who, setWho] = useState('');
  const [registration, setRegistration] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [accept, setAccept] = useState(false);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState('');
  const [done, setDone] = useState(false);
  const url = `/api/retificacao/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await fetch(url, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || 'Não foi possível carregar a lista.');
      setData(d);
    } catch (e: any) { setError(e.message); }
  }, [url]);
  useEffect(() => { load(); }, [load]);

  const person = data?.pending.find(p => p.id === who);
  const ready = Boolean(person && accept && signature && (!person.needsRegistration || registration.trim()));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true); setFormError('');
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendanceId: who, registration: registration.trim(), signature, accept })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || 'Não foi possível salvar.');
      setDone(true);
    } catch (e: any) { setFormError(e.message); }
    finally { setSending(false); }
  };

  return (
    <main className="min-h-screen bg-[#F5F7FB] px-4 py-6 text-slate-900">
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-2xl font-black">Lista de presença retificada</h1>

        {error && <div className={card} role="alert"><p className="font-semibold text-rose-800">{error}</p><button type="button" onClick={load} className="mt-3 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold">Tentar de novo</button></div>}
        {!data && !error && <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><Loader2 size={16} className="animate-spin"/> Carregando...</p>}

        {done && (
          <div className={card} role="status">
            <p className="flex items-center gap-2 text-lg font-black text-emerald-800"><CheckCircle2 size={22}/> Assinatura registrada</p>
            <p className="mt-1 text-sm text-slate-700">Você confirmou a nova versão desta lista.</p>
            <button type="button" onClick={() => { setDone(false); setWho(''); setRegistration(''); setSignature(null); setAccept(false); load(); }} className="mt-3 rounded-xl border border-slate-300 px-4 py-3 text-sm font-bold">Outra pessoa vai assinar</button>
          </div>
        )}

        {data && !done && !error && (
          <>
            <section className={card}>
              <p className="text-sm text-slate-700">{data.edit.userName} mudou esta lista em {fmt(data.edit.createdAt)}, depois das assinaturas.</p>
              <p className="mt-2 text-sm"><strong>Motivo:</strong> {data.edit.reason}</p>
              <h2 className="mt-4 font-black">O que mudou</h2>
              <ul className="mt-2 space-y-3">
                {data.edit.changes.map((c, i) => (
                  <li key={i} className="text-sm">
                    <p className="font-bold">{c.label}</p>
                    <p className="whitespace-pre-wrap break-words text-slate-600"><span className="font-semibold">Antes:</span> {value(c.field, c.before)}</p>
                    <p className="whitespace-pre-wrap break-words"><span className="font-semibold">Agora:</span> {value(c.field, c.after)}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className={card}>
              <h2 className="text-lg font-black break-words">{data.meeting.topic}</h2>
              <p className="text-sm text-slate-600">{fmt(data.meeting.createdAt)}{data.meeting.endedAt ? ` até ${fmt(data.meeting.endedAt)}` : ''} · {data.meeting.farm}</p>
              <p className="text-sm text-slate-600">Responsável: {data.meeting.instructorName || data.meeting.organizer?.name || 'Não informado'}</p>
              {data.meeting.objective && <><h3 className="mt-3 text-sm font-bold">Objetivo</h3><p className="whitespace-pre-wrap break-words text-sm">{data.meeting.objective}</p></>}
              {data.meeting.programmaticContent && <><h3 className="mt-3 text-sm font-bold">Conteúdo da apresentação</h3><p className="whitespace-pre-wrap break-words text-sm">{data.meeting.programmaticContent}</p></>}
              {data.meeting.attachments.length > 0 && (
                <>
                  <h3 className="mt-3 text-sm font-bold">Anexos</h3>
                  <ul className="mt-1 space-y-2">
                    {data.meeting.attachments.map(a => (
                      <li key={a.id} className="text-sm">
                        {a.fileData && a.mimeType.startsWith('image/')
                          ? <img src={a.fileData} alt={a.displayName || a.fileName} className="max-h-96 w-full rounded-xl border border-slate-200 object-contain"/>
                          : a.fileData
                          ? <a href={a.fileData} download={a.fileName} className="inline-flex items-center gap-2 font-bold text-blue-700 underline"><FileText size={16}/> {a.displayName || a.fileName}</a>
                          : <span>{a.displayName || a.fileName} (arquivo não está mais disponível)</span>}
                        {a.description && <p className="text-slate-600">{a.description}</p>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            {data.pending.length === 0 ? (
              <p className={`${card} font-bold text-emerald-800`}>Todos os participantes já confirmaram esta versão.</p>
            ) : (
              <form onSubmit={submit} className={`${card} space-y-4`}>
                <h2 className="font-black">Confirmar e assinar <span className="font-normal text-sm text-slate-600">({data.confirmed} de {data.total} já confirmaram)</span></h2>
                <div>
                  <label htmlFor="rt-who" className="mb-1 block text-sm font-bold">Seu nome</label>
                  <select id="rt-who" value={who} onChange={e => { setWho(e.target.value); setRegistration(''); }} required className={input}>
                    <option value="">Escolha seu nome</option>
                    {data.pending.map(p => <option key={p.id} value={p.id}>{p.name} ({p.role})</option>)}
                  </select>
                </div>
                {person?.needsRegistration && (
                  <div>
                    <label htmlFor="rt-reg" className="mb-1 block text-sm font-bold">Sua matrícula</label>
                    <input id="rt-reg" value={registration} onChange={e => setRegistration(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={10} required className={input}/>
                  </div>
                )}
                <div>
                  <p className="mb-1 text-sm font-bold">Sua assinatura</p>
                  <SignaturePad onSave={setSignature}/>
                </div>
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" checked={accept} onChange={e => setAccept(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0"/>
                  <span>Li a nova versão e confirmo que participei desta apresentação, com este tema e conteúdo.</span>
                </label>
                <p className="text-xs text-slate-600">Se a nova versão não corresponde ao que você participou, não assine e avise o organizador.</p>
                {formError && <p role="alert" className="text-sm font-semibold text-rose-700">{formError}</p>}
                <button type="submit" disabled={!ready || sending} className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-black text-white hover:bg-blue-500 disabled:opacity-40">{sending ? 'Salvando...' : 'Assinar nova versão'}</button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  );
}
