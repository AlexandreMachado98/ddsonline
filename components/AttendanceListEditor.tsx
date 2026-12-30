'use client';

// Retificação de listas de presença (Configurações → Retificar lista de presença).
// Escolhe uma lista que já tem assinaturas e edita tema, local, classificação, instrutor,
// datas, objetivo, conteúdo programático e anexos. Exige motivo, guarda a versão anterior
// e gera um link para os participantes assinarem a versão nova.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Archive, CalendarDays, Check, Copy, ChevronDown, ChevronRight, FileDown, History, Loader2,
  MapPin, PenLine, RotateCcw, Search, Users, X
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { LEGACY_REASON, MAX_REASON, MIN_REASON, type RectificationInfo, type SignatureStatus } from '@/lib/rectification';
import AttachmentManager, { DdsAttachment } from '@/components/AttachmentManager';

type ListItem = {
  id: string; topic: string; farm: string; classification: string | null; status: string;
  createdAt: string; endedAt: string | null; collectionOpen: boolean; signatures: number;
  origin: 'weekly' | 'notice' | 'room';
};
type Detail = {
  id: string; topic: string; farm: string; classification: string | null; status: string;
  createdAt: string; endedAt: string | null; instructorName: string | null; objective: string | null;
  programmaticContent: string | null; attendanceCollectionOpen: boolean; documentHash: string | null;
  organizer: { name: string } | null; origin: ListItem['origin'];
  attendees: { id: string; name: string; cpf: string; createdAt: string; signatureStatus?: SignatureStatus; confirmedAt?: string }[];
  rectification: (RectificationInfo & { confirmToken: string | null }) | null;
  attachments: DdsAttachment[];
};
type HistoryEntry = { id: string; userName: string; reason: string | null; createdAt: string; hasSnapshot?: boolean; changes: { field: string; label: string; before: string | null; after: string | null }[] };
type Form = {
  topic: string; farm: string; classification: string; instructorName: string;
  createdAt: string; endedAt: string; objective: string; programmaticContent: string;
};

const API = '/api/reuniao/editor';
const CLASSIFICATIONS = ['DDS', 'Treinamento', 'Campanha', 'Comunicado'];
const inputCls = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none';
const labelCls = 'block text-xs font-bold text-slate-700 mb-1';

const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
const fmtDateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const fmtValue = (field: string, v: string | null) => {
  if (!v) return '(vazio)';
  if (field === 'createdAt' || field === 'endedAt') return fmtDateTime(v);
  return v.length > 140 ? v.slice(0, 140) + '…' : v;
};
const originLabel: Record<ListItem['origin'], string> = { weekly: 'DDS Semanal', notice: 'Comunicado', room: 'Sala de DDS' };
const formFrom = (m: Detail): Form => ({
  topic: m.topic || '', farm: m.farm || '', classification: m.classification || 'DDS',
  instructorName: m.instructorName || '', createdAt: toLocalInput(m.createdAt), endedAt: toLocalInput(m.endedAt),
  objective: m.objective || '', programmaticContent: m.programmaticContent || ''
});
const attKey = (list: DdsAttachment[]) => JSON.stringify(list.map(a => [a.id || a.fileName, a.displayName || '', a.description || '']));

/**
 * PDF de uma versão guardada: tema, conteúdo, datas, anexos e código de integridade
 * daquela versão, só com as assinaturas feitas para ela.
 */
async function downloadVersionPdf(meetingId: string, versionId: string) {
  const [full, version] = await Promise.all([
    api(`/api/reuniao?id=${encodeURIComponent(meetingId)}&full=true`),
    api(`${API}?id=${encodeURIComponent(meetingId)}&version=${encodeURIComponent(versionId)}`)
  ]);
  const m = full.meeting; const v = version.snapshot;
  if (!version.attendees?.length) throw new Error('Esta lista não tem assinaturas.');
  const { generateDdsPdf } = await import('@/lib/pdfGenerator');
  await generateDdsPdf({
    id: m.id, type: m.type, organizer: m.organizer, groupPhoto: m.groupPhoto, attendees: version.attendees, rectification: version.rectification, feedbackSummary: m.feedbackSummary,
    topic: v.topic, farm: v.farm, classification: v.classification, instructorName: v.instructorName,
    objective: v.objective, programmaticContent: v.programmaticContent, createdAt: v.createdAt, endedAt: v.endedAt,
    attachments: v.attachments || [], documentHash: v.documentHash
  });
}

async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error || 'Não foi possível concluir.');
  return data;
}

export default function AttendanceListEditor() {
  const [q, setQ] = useState('');
  const [lists, setLists] = useState<ListItem[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [attachments, setAttachments] = useState<DdsAttachment[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [showSigners, setShowSigners] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [versionBusy, setVersionBusy] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [copied, setCopied] = useState(false);
  const linkedId = useSearchParams().get('id');
  const editorRef = useRef<HTMLDivElement>(null);

  const loadLists = useCallback(async (query: string, pageNo: number) => {
    setLoadingList(true); setListError('');
    try {
      const d = await api(`${API}?q=${encodeURIComponent(query)}&page=${pageNo}`);
      setLists(prev => (pageNo === 0 ? d.lists : [...prev, ...d.lists]));
      setHasMore(d.hasMore); setPage(pageNo);
    } catch (e: any) { setListError(e.message); }
    finally { setLoadingList(false); }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => loadLists(q, 0), q ? 350 : 0);
    return () => clearTimeout(t);
  }, [q, loadLists]);

  const dirty = useMemo(() => {
    if (!detail || !form) return false;
    return JSON.stringify(form) !== JSON.stringify(formFrom(detail)) || attKey(attachments) !== attKey(detail.attachments);
  }, [detail, form, attachments]);

  const open = async (id: string) => {
    if (dirty && !window.confirm('Há alterações não salvas nesta lista. Descartar e abrir outra?')) return;
    setSelectedId(id); setLoadingDetail(true); setMessage(null); setShowSigners(false); setReason(''); setCopied(false);
    try {
      const d = await api(`${API}?id=${encodeURIComponent(id)}`);
      setDetail(d.meeting); setHistory(d.history || []); setForm(formFrom(d.meeting)); setAttachments(d.meeting.attachments || []);
      setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    } catch (e: any) { setDetail(null); setForm(null); setMessage({ ok: false, text: e.message }); }
    finally { setLoadingDetail(false); }
  };

  // Aberta pelo aviso do Histórico (?id=).
  useEffect(() => { if (linkedId) open(linkedId); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [linkedId]);

  const closed = Boolean(detail && detail.status === 'ENDED' && !detail.attendanceCollectionOpen);
  const reasonOk = reason.trim().length >= MIN_REASON;
  const confirmUrl = detail?.rectification?.confirmToken && typeof window !== 'undefined'
    ? `${window.location.origin}/retificacao/${detail.rectification.confirmToken}` : '';
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(confirmUrl); setCopied(true); setTimeout(() => setCopied(false), 3000); }
    catch { setMessage({ ok: false, text: 'Não foi possível copiar. Selecione o link e copie.' }); }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !form) return;
    if (!window.confirm(`Criar uma versão retificada desta lista? Quem já assinou (${detail.attendees.length}) precisará confirmar a nova versão.`)) return;
    setSaving(true); setMessage(null);
    try {
      const savedIds = new Set(detail.attachments.map(a => a.id));
      const attachmentsChanged = attKey(attachments) !== attKey(detail.attachments);
      const d = await api(API, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meetingId: detail.id, ...form, reason: reason.trim(),
          createdAt: fromLocalInput(form.createdAt), endedAt: fromLocalInput(form.endedAt),
          // Anexos já salvos vão só com o id (o arquivo fica no servidor); novos vão com o conteúdo.
          ...(attachmentsChanged ? {
            attachments: attachments.map(a => (a.id && savedIds.has(a.id)
              ? { id: a.id, fileName: a.fileName, displayName: a.displayName, description: a.description }
              : { fileName: a.fileName, displayName: a.displayName, description: a.description, mimeType: a.mimeType, fileSize: a.fileSize, fileData: a.fileData, pageCount: a.pageCount }))
          } : {})
        })
      });
      setMessage({ ok: true, text: d.message }); setReason('');
      const fresh = await api(`${API}?id=${encodeURIComponent(detail.id)}`);
      setDetail(fresh.meeting); setHistory(fresh.history || []); setForm(formFrom(fresh.meeting)); setAttachments(fresh.meeting.attachments || []);
      setLists(prev => prev.map(l => (l.id === detail.id ? { ...l, topic: fresh.meeting.topic, farm: fresh.meeting.farm, classification: fresh.meeting.classification, createdAt: fresh.meeting.createdAt, endedAt: fresh.meeting.endedAt } : l)));
    } catch (e: any) { setMessage({ ok: false, text: e.message }); }
    finally { setSaving(false); }
  };

  const downloadPdf = async () => {
    if (!detail) return;
    if (dirty && !window.confirm('O PDF sai com os dados salvos. Há alterações ainda não salvas. Baixar mesmo assim?')) return;
    setDownloading(true);
    try {
      const { downloadThemeAttendancePdf } = await import('@/components/WeeklyDdsManager');
      await downloadThemeAttendancePdf(detail.id);
    } catch (e: any) { setMessage({ ok: false, text: e.message || 'Não foi possível gerar o PDF.' }); }
    finally { setDownloading(false); }
  };

  const downloadVersion = async (versionId: string) => {
    if (!detail) return;
    setVersionBusy(versionId);
    try { await downloadVersionPdf(detail.id, versionId); }
    catch (e: any) { setMessage({ ok: false, text: e.message || 'Não foi possível gerar o PDF desta versão.' }); }
    finally { setVersionBusy(null); }
  };
  const original = history.length ? history[history.length - 1] : null;

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm(f => (f ? { ...f, [k]: e.target.value } : f));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] items-start">
      {/* ---- Escolha da lista ---- */}
      <aside className="rounded-2xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-20">
        <div className="p-3 border-b border-slate-100">
          <label htmlFor="le-search" className="sr-only">Buscar lista</label>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
            <input id="le-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por tema, local ou instrutor" className={`${inputCls} pl-9`}/>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">Só aparecem listas que já têm assinaturas.</p>
        </div>
        <ul className="max-h-[60vh] lg:max-h-[calc(100vh-14rem)] overflow-y-auto divide-y divide-slate-100" aria-label="Listas de presença">
          {lists.map(l => (
            <li key={l.id}>
              <button type="button" onClick={() => open(l.id)} aria-current={selectedId === l.id}
                className={`w-full text-left px-3 py-2.5 flex items-start gap-2 hover:bg-slate-50 ${selectedId === l.id ? 'bg-blue-50' : ''}`}>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 truncate">{l.topic}</p>
                  <p className="text-[11px] text-slate-500 truncate">{fmtDateTime(l.createdAt)} · {l.farm}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">{originLabel[l.origin]}</span>
                    {(l.status === 'LIVE' || l.collectionOpen) && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">Recebendo assinaturas</span>}
                  </div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-extrabold text-emerald-800" title="Assinaturas"><Users size={11}/>{l.signatures}</span>
              </button>
            </li>
          ))}
          {!loadingList && !lists.length && !listError && <li className="p-4 text-sm text-slate-500">{q ? 'Nenhuma lista encontrada.' : 'Ainda não há listas com assinaturas.'}</li>}
          {listError && <li className="p-4 text-sm text-rose-700">{listError}</li>}
          {loadingList && <li className="p-4 text-sm text-slate-500 flex items-center gap-2"><Loader2 size={14} className="animate-spin"/> Carregando...</li>}
        </ul>
        {hasMore && !loadingList && (
          <div className="p-2 border-t border-slate-100"><button type="button" onClick={() => loadLists(q, page + 1)} className="w-full rounded-xl py-2 text-xs font-bold text-blue-700 hover:bg-blue-50">Carregar mais</button></div>
        )}
      </aside>

      {/* ---- Edição ---- */}
      <section ref={editorRef} className="min-w-0 scroll-mt-20" aria-live="polite">
        {!selectedId && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            <PenLine className="mx-auto mb-2 text-slate-400" size={22}/>
            Escolha uma lista ao lado para editar o tema e o conteúdo da apresentação.
          </div>
        )}
        {loadingDetail && <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 flex items-center gap-2"><Loader2 size={15} className="animate-spin"/> Abrindo lista...</div>}
        {message && !detail && !loadingDetail && <p role="status" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{message.text}</p>}

        {detail && form && !loadingDetail && (
          <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <header className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-black text-slate-900 break-words">{detail.topic}</h2>
                <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1"><CalendarDays size={12}/>{fmtDateTime(detail.createdAt)}</span>
                  <span className="inline-flex items-center gap-1"><MapPin size={12}/>{detail.farm}</span>
                  <span>{originLabel[detail.origin]}</span>
                  <span>{detail.status === 'ENDED' && !detail.attendanceCollectionOpen ? 'Lista fechada' : 'Recebendo assinaturas'}</span>
                </p>
              </div>
              <button type="button" onClick={downloadPdf} disabled={downloading} className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50">
                {downloading ? <Loader2 size={13} className="animate-spin"/> : <FileDown size={13}/>} Baixar PDF
              </button>
            </header>

            <div className="p-4 sm:p-5 space-y-5">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <p className="font-bold flex items-center gap-1.5"><AlertTriangle size={14}/> As assinaturas atuais valem só para a versão atual.</p>
                <p>Ao salvar, o sistema guarda a versão atual e cria uma retificada. Quem já assinou fica pendente até confirmar pelo link. O PDF sai marcado como retificada, com o motivo, o que mudou, seu nome e a data.</p>
                {detail.origin !== 'room' && <p>Esta lista veio do {originLabel[detail.origin]}: o cronograma continua mostrando o tema original; a lista de presença e o PDF passam a mostrar o novo.</p>}
                {!closed && <p className="font-bold">A lista ainda está recebendo assinaturas. Encerre a coleta antes de retificar.</p>}
              </div>

              {detail.rectification && (
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-2">
                  <p className="text-sm font-black text-slate-900">Revisão {detail.rectification.revision}: {detail.rectification.confirmed} de {detail.rectification.confirmed + detail.rectification.pending} confirmaram</p>
                  {detail.rectification.pending > 0 && confirmUrl && (
                    <>
                      <p className="text-xs text-slate-700">Envie este link aos participantes pendentes:</p>
                      <div className="flex gap-2">
                        <input readOnly value={confirmUrl} onFocus={e => e.target.select()} aria-label="Link de confirmação" className={`${inputCls} min-w-0 text-xs`}/>
                        <button type="button" onClick={copyLink} className="shrink-0 rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-500 inline-flex items-center gap-1.5">{copied ? <Check size={13}/> : <Copy size={13}/>} {copied ? 'Copiado' : 'Copiar'}</button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {original && !original.hasSnapshot && (
                <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">A 1ª edição desta lista ({fmtDateTime(original.createdAt)}) foi feita antes de o sistema guardar a original; a partir das próximas edições, cada versão anterior fica guardada.</p>
              )}
              {original?.hasSnapshot && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-wrap items-center gap-3">
                  <span className="shrink-0 rounded-lg bg-white border border-slate-200 p-2 text-slate-700"><Archive size={18}/></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-black text-slate-900">Versão original guardada</p>
                    <p className="text-[11px] text-slate-600">Como a lista estava antes da 1ª edição ({fmtDateTime(original.createdAt)}), com as assinaturas originais.</p>
                  </div>
                  <button type="button" onClick={() => downloadVersion(original.id)} disabled={versionBusy === original.id} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 inline-flex items-center gap-1.5 disabled:opacity-50">
                    {versionBusy === original.id ? <Loader2 size={13} className="animate-spin"/> : <FileDown size={13}/>} Baixar PDF da original
                  </button>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="le-topic" className={labelCls}>Tema da apresentação</label>
                  <input id="le-topic" value={form.topic} onChange={set('topic')} required minLength={2} maxLength={200} className={inputCls}/>
                </div>
                <div>
                  <label htmlFor="le-farm" className={labelCls}>Local / unidade</label>
                  <input id="le-farm" value={form.farm} onChange={set('farm')} required maxLength={150} className={inputCls}/>
                </div>
                <div>
                  <label htmlFor="le-class" className={labelCls}>Classificação</label>
                  <select id="le-class" value={form.classification} onChange={set('classification')} className={inputCls}>
                    {[...new Set([...CLASSIFICATIONS, form.classification])].map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="le-instr" className={labelCls}>Instrutor / responsável</label>
                  <input id="le-instr" value={form.instructorName} onChange={set('instructorName')} maxLength={100} placeholder={detail.organizer?.name || 'Organizador'} className={inputCls}/>
                  <p className="mt-1 text-[11px] text-slate-500">Vazio = sai o nome do organizador ({detail.organizer?.name || '—'}).</p>
                </div>
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label htmlFor="le-start" className={labelCls}>Início</label>
                    <input id="le-start" type="datetime-local" value={form.createdAt} onChange={set('createdAt')} required className={inputCls}/>
                  </div>
                  {(detail.status === 'ENDED' || form.endedAt) && (
                    <div>
                      <label htmlFor="le-end" className={labelCls}>Encerramento</label>
                      <input id="le-end" type="datetime-local" value={form.endedAt} onChange={set('endedAt')} required={detail.status === 'ENDED'} min={form.createdAt || undefined} className={inputCls}/>
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="le-obj" className={labelCls}>Objetivo</label>
                  <textarea id="le-obj" value={form.objective} onChange={set('objective')} rows={3} maxLength={1000} className={inputCls}/>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="le-content" className={labelCls}>Conteúdo programático</label>
                  <textarea id="le-content" value={form.programmaticContent} onChange={set('programmaticContent')} rows={9} maxLength={3000} className={`${inputCls} font-mono text-[13px]`}/>
                  <p className="mt-1 text-[11px] text-slate-500 text-right">{form.programmaticContent.length}/3000</p>
                </div>
              </div>

              <div className="rounded-2xl bg-slate-900 p-4">
                <AttachmentManager attachments={attachments} onChange={setAttachments}/>
              </div>

              <div>
                <label htmlFor="le-reason" className={labelCls}>Motivo da retificação (obrigatório)</label>
                <textarea id="le-reason" value={reason} onChange={e => setReason(e.target.value)} rows={2} maxLength={MAX_REASON} placeholder="Ex.: o tema foi digitado errado na abertura da lista" className={inputCls}/>
                <p className="mt-1 text-[11px] text-slate-500">Aparece no PDF e para os participantes. Mínimo de {MIN_REASON} caracteres.</p>
              </div>

              <div className="rounded-xl border border-slate-200">
                <button type="button" onClick={() => setShowSigners(s => !s)} aria-expanded={showSigners} className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-bold text-slate-800">
                  <span className="inline-flex items-center gap-2"><Users size={15}/> Participantes ({detail.attendees.length})</span>
                  {showSigners ? <ChevronDown size={15}/> : <ChevronRight size={15}/>}
                </button>
                {showSigners && (
                  <ol className="border-t border-slate-100 max-h-64 overflow-y-auto text-xs divide-y divide-slate-50">
                    {detail.attendees.map((a, i) => (
                      <li key={a.id} className="px-3 py-1.5 flex justify-between gap-3"><span className="text-slate-800 font-semibold">{i + 1}. {a.name}</span><span className="text-slate-500 shrink-0">{a.signatureStatus === 'PENDING' ? <strong className="text-amber-700">Pendente</strong> : a.confirmedAt ? `Confirmou em ${fmtDateTime(a.confirmedAt)}` : fmtDateTime(a.createdAt)}</span></li>
                    ))}
                  </ol>
                )}
              </div>

              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2 mb-2"><History size={15}/> Histórico de retificações</h3>
                {!history.length ? <p className="text-xs text-slate-500">Esta lista ainda não foi retificada.</p> : (
                  <ul className="space-y-2">
                    {history.map(h => (
                      <li key={h.id} className="rounded-xl border border-slate-200 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold text-slate-800">{fmtDateTime(h.createdAt)} · {h.userName}</p>
                          {h.hasSnapshot && <button type="button" onClick={() => downloadVersion(h.id)} disabled={versionBusy === h.id} className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 disabled:opacity-50">
                            {versionBusy === h.id ? <Loader2 size={11} className="animate-spin"/> : <FileDown size={11}/>} {h === original ? 'PDF da original' : 'PDF antes desta edição'}
                          </button>}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-700"><span className="font-bold">Motivo:</span> {h.reason || LEGACY_REASON}</p>
                        <ul className="mt-1 space-y-0.5">
                          {(Array.isArray(h.changes) ? h.changes : []).map((c, i) => (
                            <li key={i} className="text-[11px] text-slate-600"><span className="font-bold text-slate-700">{c.label}:</span> <span className="line-through decoration-slate-400">{fmtValue(c.field, c.before)}</span> → <span className="text-slate-900">{fmtValue(c.field, c.after)}</span></li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <footer className="sticky bottom-0 p-3 sm:p-4 border-t border-slate-100 bg-white/95 backdrop-blur rounded-b-2xl flex flex-wrap items-center gap-2 justify-end">
              {message && <p role="status" className={`mr-auto text-xs font-semibold ${message.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{message.text}</p>}
              {dirty && !message && <p className="mr-auto text-xs font-semibold text-amber-700">{!closed ? 'Encerre a coleta antes de retificar' : reasonOk ? 'Alterações não salvas' : 'Informe o motivo para salvar'}</p>}
              <button type="button" disabled={!dirty || saving} onClick={() => { setForm(formFrom(detail)); setAttachments(detail.attachments); setMessage(null); }} className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40"><RotateCcw size={13}/> Descartar</button>
              <button type="button" onClick={() => { if (!dirty || window.confirm('Fechar sem salvar?')) { setSelectedId(null); setDetail(null); setForm(null); setMessage(null); } }} className="rounded-xl px-3 py-2 text-xs font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"><X size={13}/> Fechar</button>
              <button type="submit" disabled={!dirty || saving || !closed || !reasonOk} className="rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-xs font-black text-white inline-flex items-center gap-1.5 disabled:opacity-40">
                {saving ? <Loader2 size={13} className="animate-spin"/> : <Check size={13}/>} Salvar retificação
              </button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}
