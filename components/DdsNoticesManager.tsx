'use client';

// Comunicados do DDS Semanal: aviso, notícia ou treinamento importante que aparece
// no link fixo das programações escolhidas, junto com o tema do dia (não o substitui).
// O colaborador abre, vê e assina como em qualquer DDS; a lista vira ata no Histórico.

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Check, FileDown, GraduationCap, Image as ImageIcon, Loader2, Megaphone, Pencil, Plus, Power, Trash2, Users, X
} from 'lucide-react';
import AttachmentManager, { type DdsAttachment } from '@/components/AttachmentManager';
import { LiveSignatures, callApi as baseCallApi, downloadThemeAttendancePdf } from '@/components/WeeklyDdsManager';
import { NOTICE_KIND_LABEL, MAX_NOTICE_ATTACHMENTS, type NoticeKind, type NoticeState } from '@/lib/ddsNotice';

const API = '/api/dds-semanal/comunicados';
const callApi = (method: string, body?: unknown, query = '') => baseCallApi(method, body, query, API);
const MAX_NOTICE_PDF_MB = 4;
const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-amber-500 disabled:bg-slate-100 disabled:text-slate-500';

type ScheduleOption = { id: string; name: string; farm: string; slug: string; active: boolean };
type Notice = {
  id: string; kind: NoticeKind; title: string; message: string; opensAt: string; closesAt: string;
  state: NoticeState; meetingId: string | null; organizerName: string | null;
  schedules: { id: string; name: string; farm: string }[]; signatures: number; attachmentCount: number;
  highlight: boolean;
};
type Draft = {
  id?: string; state?: NoticeState; kind: NoticeKind; title: string; message: string;
  openDate: string; openTime: string; closeDate: string; closeTime: string; scheduleIds: string[];
  attachments: DdsAttachment[];
  highlight: boolean | null; // null = padrão do tipo (ligado só no Urgente)
};

const KIND_UI: Record<NoticeKind, { cls: string; Icon: typeof Megaphone; hint: string }> = {
  URGENTE: { cls: 'bg-red-50 text-red-700 border-red-200', Icon: AlertTriangle, hint: 'Aparece primeiro, em vermelho.' },
  AVISO: { cls: 'bg-amber-50 text-amber-800 border-amber-200', Icon: Megaphone, hint: 'Notícia ou aviso importante.' },
  TREINAMENTO: { cls: 'bg-blue-50 text-blue-700 border-blue-200', Icon: GraduationCap, hint: 'Sai na ata como Treinamento.' }
};
const STATE_UI: Record<NoticeState, { label: string; cls: string }> = {
  SCHEDULED: { label: 'Agendado', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
  OPEN: { label: 'No ar', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  CLOSED: { label: 'Encerrado', cls: 'bg-slate-100 text-slate-400 border-slate-200' }
};

const pad = (n: number) => String(n).padStart(2, '0');
const toDateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeInput = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fromInputs = (date: string, time: string) => new Date(`${date}T${time || '00:00'}`);
const fmt = (value: string) => {
  const d = new Date(value);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function emptyDraft(scheduleIds: string[]): Draft {
  const start = new Date();
  start.setSeconds(0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  end.setHours(18, 0, 0, 0);
  return {
    kind: 'AVISO', title: '', message: '',
    openDate: toDateInput(start), openTime: toTimeInput(start), closeDate: toDateInput(end), closeTime: toTimeInput(end),
    scheduleIds, attachments: [], highlight: null
  };
}

/** Envia os arquivos em etapas (um por requisição), como nas imagens dos temas. */
async function saveNoticeAttachments(id: string, items: DdsAttachment[], onProgress?: (done: number, total: number) => void) {
  const clean = (a: DdsAttachment) => ({ ...a, fileData: undefined, uploadStatus: undefined, errorMessage: undefined });
  const kept = items.filter(a => a.id);
  const fresh = items.filter(a => !a.id);
  if (fresh.length) await callApi('PATCH', { action: 'set_attachments', id, attachments: kept.map(clean) });
  const ids = new Map<DdsAttachment, string>();
  for (let i = 0; i < fresh.length; i++) {
    onProgress?.(i, fresh.length);
    const res = await callApi('PATCH', { action: 'add_attachment', id, attachment: { ...fresh[i], uploadStatus: undefined, errorMessage: undefined } });
    ids.set(fresh[i], res.attachment.id);
  }
  onProgress?.(fresh.length, fresh.length);
  await callApi('PATCH', { action: 'set_attachments', id, attachments: items.map(a => clean({ ...a, id: a.id || ids.get(a) })) });
}

export default function DdsNoticesManager() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const [scheduleOptions, setScheduleOptions] = useState<ScheduleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flashMsg, setFlashMsg] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [showClosed, setShowClosed] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await callApi('GET');
      setNotices(data.notices || []);
      setScheduleOptions(data.scheduleOptions || []);
      setError('');
    } catch (e: any) { setError(e.message || 'Erro ao carregar os comunicados.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) load(true); }, 60000);
    return () => clearInterval(timer);
  }, [load]);

  const flash = (msg: string) => { setFlashMsg(msg); setTimeout(() => setFlashMsg(''), 3500); };

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setError('');
    try { await fn(); await load(true); flash(ok); return true; }
    catch (e: any) { setError(e.message || 'Não foi possível concluir.'); return false; }
    finally { setBusy(false); }
  };

  const startNew = () => setDraft(emptyDraft(scheduleOptions.filter(s => s.active).map(s => s.id)));

  const startEdit = async (n: Notice) => {
    const o = new Date(n.opensAt), c = new Date(n.closesAt);
    setDraft({
      id: n.id, state: n.state, kind: n.kind, title: n.title, message: n.message,
      openDate: toDateInput(o), openTime: toTimeInput(o), closeDate: toDateInput(c), closeTime: toTimeInput(c),
      scheduleIds: n.schedules.map(s => s.id), attachments: [], highlight: n.highlight
    });
    try {
      const d = await callApi('GET', undefined, `?attachments=${encodeURIComponent(n.id)}`);
      setDraft(cur => cur && cur.id === n.id ? { ...cur, attachments: d.attachments || [] } : cur);
    } catch (e: any) { setError(e.message); }
  };

  const save = async () => {
    if (!draft) return;
    const payload = {
      kind: draft.kind, title: draft.title, message: draft.message,
      opensAt: fromInputs(draft.openDate, draft.openTime).toISOString(),
      closesAt: fromInputs(draft.closeDate, draft.closeTime).toISOString(),
      scheduleIds: draft.scheduleIds,
      highlight: draft.highlight ?? draft.kind === 'URGENTE'
    };
    setBusy(true); setError('');
    try {
      let id = draft.id;
      if (id) await callApi('PATCH', { action: 'update', id, ...payload });
      else id = (await callApi('POST', payload)).notice.id as string;
      await saveNoticeAttachments(id!, draft.attachments, (done, total) => setProgress(total > 0 && done < total ? `Enviando arquivo ${done + 1} de ${total}...` : ''));
      setDraft(null);
      await load(true);
      flash(draft.id ? 'Comunicado atualizado.' : 'Comunicado criado. Ele aparece no link das programações escolhidas no horário de início.');
    } catch (e: any) {
      setError(e.message || 'Não foi possível salvar o comunicado.');
    } finally { setBusy(false); setProgress(''); }
  };

  const active = notices.filter(n => n.state !== 'CLOSED').sort((a, b) => (a.state === 'OPEN' ? 0 : 1) - (b.state === 'OPEN' ? 0 : 1) || a.opensAt.localeCompare(b.opensAt));
  const closed = notices.filter(n => n.state === 'CLOSED');

  return (
    <section className="rounded-2xl border border-amber-200 bg-white shadow-sm overflow-hidden">
      <div className="bg-gradient-to-r from-amber-50 to-white px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-100">
        <div className="flex items-start gap-2 min-w-0">
          <Megaphone size={18} className="text-amber-600 shrink-0 mt-0.5"/>
          <p className="text-sm text-slate-600"><span className="font-extrabold text-slate-800">Comunicados importantes.</span> Um aviso, notícia ou treinamento aparece no link da equipe <b>junto com o tema do dia</b>, sem substituí-lo. O colaborador abre, vê e assina como num DDS.</p>
        </div>
        {!draft && <button type="button" onClick={startNew} disabled={loading} className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"><Plus size={14}/> Novo comunicado</button>}
      </div>

      <div className="p-4 space-y-3">
        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}
        {flashMsg && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{flashMsg}</div>}

        {draft && <NoticeForm draft={draft} setDraft={setDraft} options={scheduleOptions} busy={busy} progress={progress} onCancel={() => setDraft(null)} onSave={save}/>}

        {loading ? <p className="text-sm text-slate-500 inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin"/> Carregando comunicados...</p> :
          notices.length === 0 && !draft ? (
            <p className="text-sm text-slate-500">Nenhum comunicado ainda. Use <b>Novo comunicado</b> para avisar todas as equipes de uma vez.</p>
          ) : (
            <>
              {active.map(n => <NoticeRow key={n.id} notice={n} busy={busy} run={run} onEdit={() => startEdit(n)} onError={setError} reload={() => load(true)}/>)}
              {closed.length > 0 && (
                <div className="pt-1">
                  <button type="button" onClick={() => setShowClosed(v => !v)} className="text-xs font-bold text-slate-600 underline">{showClosed ? 'Ocultar encerrados' : `Ver encerrados (${closed.length})`}</button>
                  {showClosed && <div className="mt-2 space-y-2">{closed.map(n => <NoticeRow key={n.id} notice={n} busy={busy} run={run} onEdit={() => startEdit(n)} onError={setError} reload={() => load(true)}/>)}</div>}
                </div>
              )}
            </>
          )}
      </div>
    </section>
  );
}

function NoticeRow({ notice: n, busy, run, onEdit, onError, reload }: {
  notice: Notice; busy: boolean; run: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
  onEdit: () => void; onError: (m: string) => void; reload: () => Promise<void>;
}) {
  const [showSignatures, setShowSignatures] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const kind = KIND_UI[n.kind] || KIND_UI.AVISO;
  const state = STATE_UI[n.state];
  const downloadPdf = async () => {
    if (!n.meetingId) return;
    setPdfBusy(true); onError('');
    try { await downloadThemeAttendancePdf(n.meetingId); }
    catch (e: any) { onError(e.message || 'Não foi possível gerar o PDF.'); }
    finally { setPdfBusy(false); }
  };

  return (
    <div className={`rounded-xl border ${n.state === 'OPEN' ? 'border-emerald-200' : 'border-slate-200'} bg-white`}>
      <div className="px-3 py-3 flex flex-col md:flex-row md:items-center gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${kind.cls}`}><kind.Icon size={11}/> {NOTICE_KIND_LABEL[n.kind] || 'Comunicado'}</span>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${state.cls}`}><span className="h-1.5 w-1.5 rounded-full bg-current"/>{state.label}</span>
            {n.attachmentCount > 0 && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500"><ImageIcon size={12}/>{n.attachmentCount}</span>}
            {n.highlight && <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-black uppercase text-red-700"><span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse"/>Alerta piscante</span>}
          </div>
          <p className="font-extrabold text-slate-800">{n.title}</p>
          <p className="text-xs text-slate-500 tabular-nums">{fmt(n.opensAt)} → {fmt(n.closesAt)} · {n.schedules.map(s => s.name).join(', ') || 'sem programação'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
          {n.state !== 'SCHEDULED' && <span className="text-sm font-black tabular-nums text-slate-800 mr-1">{n.signatures} <span className="text-[11px] font-semibold text-slate-500">assinatura(s)</span></span>}
          {n.state !== 'SCHEDULED' && <button type="button" onClick={() => setShowSignatures(v => !v)} className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold inline-flex items-center gap-1 ${showSignatures ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-700'}`}><Users size={12}/> Assinaturas</button>}
          {n.meetingId && n.signatures > 0 && <button type="button" disabled={pdfBusy} onClick={downloadPdf} title="Baixar lista de presença" aria-label="Baixar lista de presença em PDF" className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-bold text-slate-700 inline-flex items-center gap-1 disabled:opacity-60">{pdfBusy ? <Loader2 size={13} className="animate-spin"/> : <FileDown size={13}/>}</button>}
          {n.state !== 'CLOSED' && <button type="button" onClick={onEdit} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700 inline-flex items-center gap-1"><Pencil size={12}/> Editar</button>}
          {n.state === 'OPEN' && <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Encerrar agora "${n.title}"? Ele sai do link e a lista vira ata.`)) run(() => callApi('PATCH', { action: 'close_now', id: n.id }), 'Comunicado encerrado. A ata está no Histórico.'); }} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700 inline-flex items-center gap-1"><Power size={12}/> Encerrar agora</button>}
          {n.state === 'SCHEDULED' && <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Excluir o comunicado "${n.title}"?`)) run(() => callApi('DELETE', { id: n.id }), 'Comunicado excluído.'); }} className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-bold text-red-600 inline-flex items-center gap-1"><Trash2 size={12}/> Excluir</button>}
        </div>
      </div>
      {showSignatures && (
        <div className="border-t border-slate-100 px-3 py-3">
          <LiveSignatures themeId={n.id} topic={n.title} api={API} onError={onError} onDownloadPdf={downloadPdf} pdfBusy={pdfBusy}
            emptyClosedText="Este comunicado não recebeu assinaturas." onCountChange={c => { if (c !== n.signatures) reload(); }}/>
        </div>
      )}
    </div>
  );
}

function NoticeForm({ draft, setDraft, options, busy, progress, onCancel, onSave }: {
  draft: Draft; setDraft: (d: Draft) => void; options: ScheduleOption[]; busy: boolean; progress: string;
  onCancel: () => void; onSave: () => void;
}) {
  const open = draft.state === 'OPEN';
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const toggleSchedule = (id: string) => set({ scheduleIds: draft.scheduleIds.includes(id) ? draft.scheduleIds.filter(x => x !== id) : [...draft.scheduleIds, id] });
  const allChecked = options.length > 0 && options.every(o => draft.scheduleIds.includes(o.id));
  const canSave = draft.title.trim() && draft.message.trim() && draft.scheduleIds.length > 0 && draft.openDate && draft.closeDate;

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-black text-slate-800">{draft.id ? 'Editar comunicado' : 'Novo comunicado'}</h3>
        <button type="button" onClick={onCancel} aria-label="Fechar" className="rounded-lg p-1 text-slate-500 hover:bg-white"><X size={16}/></button>
      </div>
      {open && <p className="rounded-lg bg-white border border-amber-200 px-3 py-2 text-xs text-slate-600">Este comunicado já está no ar: o conteúdo fica como os colaboradores assinaram. Você pode mudar o encerramento, as programações e os arquivos.</p>}

      <div>
        <p className="text-xs font-bold text-slate-600 mb-1.5">Tipo</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(Object.keys(KIND_UI) as NoticeKind[]).map(k => {
            const ui = KIND_UI[k];
            const selected = draft.kind === k;
            return (
              <button key={k} type="button" disabled={open} onClick={() => set({ kind: k })} className={`rounded-xl border-2 px-3 py-2 text-left disabled:opacity-60 ${selected ? ui.cls + ' border-current' : 'border-slate-200 bg-white text-slate-600'}`}>
                <span className="flex items-center gap-1.5 text-sm font-extrabold"><ui.Icon size={14}/> {NOTICE_KIND_LABEL[k]}</span>
                <span className="block text-[11px] font-medium opacity-80">{ui.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 cursor-pointer">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-red-600" checked={draft.highlight ?? draft.kind === 'URGENTE'} onChange={e => set({ highlight: e.target.checked })}/>
        <span>
          <span className="block text-sm font-extrabold text-slate-800">Destacar com alerta piscante</span>
          <span className="block text-[11px] text-slate-500">As bordas piscam na cor do tipo no link da equipe até o colaborador assinar. Vem ligado no Urgente e pode ser mudado com o comunicado no ar.</span>
        </span>
      </label>

      <label className="block text-xs font-bold text-slate-600">Título
        <input value={draft.title} disabled={open} maxLength={200} onChange={e => set({ title: e.target.value })} placeholder="Ex.: Novo procedimento de bloqueio de máquinas" className={`mt-1 ${inputCls}`}/>
      </label>
      <label className="block text-xs font-bold text-slate-600">Texto do comunicado
        <textarea value={draft.message} disabled={open} maxLength={5000} rows={5} onChange={e => set({ message: e.target.value })} placeholder="Explique o que mudou, o que cada um precisa fazer e a partir de quando." className={`mt-1 ${inputCls}`}/>
      </label>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <label className="text-xs font-bold text-slate-600">Início (data)<input type="date" disabled={open} value={draft.openDate} onChange={e => set({ openDate: e.target.value })} className={`mt-1 ${inputCls}`}/></label>
        <label className="text-xs font-bold text-slate-600">Início (hora)<input type="time" disabled={open} value={draft.openTime} onChange={e => set({ openTime: e.target.value })} className={`mt-1 ${inputCls}`}/></label>
        <label className="text-xs font-bold text-slate-600">Encerra (data)<input type="date" value={draft.closeDate} onChange={e => set({ closeDate: e.target.value })} className={`mt-1 ${inputCls}`}/></label>
        <label className="text-xs font-bold text-slate-600">Encerra (hora)<input type="time" value={draft.closeTime} onChange={e => set({ closeTime: e.target.value })} className={`mt-1 ${inputCls}`}/></label>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <p className="text-xs font-bold text-slate-600">Onde aparece (links das equipes)</p>
          {options.length > 1 && <button type="button" onClick={() => set({ scheduleIds: allChecked ? [] : options.map(o => o.id) })} className="text-[11px] font-bold text-amber-700 underline">{allChecked ? 'Desmarcar todas' : 'Marcar todas'}</button>}
        </div>
        {options.length === 0 ? (
          <p className="text-xs text-slate-500">Crie uma programação do DDS Semanal primeiro: o comunicado aparece no link dela.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-1.5">
            {options.map(o => (
              <label key={o.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer ${draft.scheduleIds.includes(o.id) ? 'border-amber-300 bg-white' : 'border-slate-200 bg-white/60'}`}>
                <input type="checkbox" checked={draft.scheduleIds.includes(o.id)} onChange={() => toggleSchedule(o.id)} className="accent-amber-600"/>
                <span className="min-w-0"><span className="font-bold text-slate-800">{o.name}</span><span className="block text-[11px] text-slate-500 truncate">{o.farm} · /dds/{o.slug}{o.active ? '' : ' · link desativado'}</span></span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="text-xs font-bold text-slate-600 mb-1.5">Imagens e PDFs (opcional, até {MAX_NOTICE_ATTACHMENTS})</p>
        <div className="rounded-xl bg-slate-900 p-3">
          <AttachmentManager attachments={draft.attachments} maxPdfSizeMb={MAX_NOTICE_PDF_MB} onChange={attachments => set({ attachments })}/>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {progress && <span className="text-xs font-bold text-slate-600 mr-auto">{progress}</span>}
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600">Cancelar</button>
        <button type="button" disabled={busy || !canSave} onClick={onSave} className="rounded-lg bg-amber-600 hover:bg-amber-700 px-4 py-2 text-xs font-extrabold text-white inline-flex items-center gap-1.5 disabled:opacity-50">{busy ? <Loader2 size={13} className="animate-spin"/> : <Check size={13}/>} {draft.id ? 'Salvar alterações' : 'Publicar comunicado'}</button>
      </div>
    </div>
  );
}
