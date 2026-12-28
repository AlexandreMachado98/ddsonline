'use client';

// Janela obrigatória do DDS Semanal: quem abre um tema sem ter visto os comunicados
// do link precisa ler cada um e confirmar "Li e estou ciente" antes de assinar o tema.
// A assinatura do tema depois é copiada para a lista de cada comunicado confirmado.

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, GraduationCap, Loader2, Megaphone } from 'lucide-react';
import AttachmentManager from '@/components/AttachmentManager';

export type GateNotice = { id: string; kind: string; title: string; message: string; meetingId: string; attachmentCount?: number };

const KIND_UI: Record<string, { label: string; chip: string; frame: string; button: string; Icon: typeof Megaphone }> = {
  URGENTE: { label: 'Comunicado urgente', chip: 'bg-red-600 text-white', frame: 'border-red-500', button: 'bg-red-600 hover:bg-red-500', Icon: AlertTriangle },
  AVISO: { label: 'Comunicado importante', chip: 'bg-amber-400 text-slate-950', frame: 'border-amber-400', button: 'bg-amber-500 hover:bg-amber-400 text-slate-950', Icon: Megaphone },
  TREINAMENTO: { label: 'Treinamento', chip: 'bg-blue-500 text-white', frame: 'border-blue-400', button: 'bg-blue-600 hover:bg-blue-500', Icon: GraduationCap }
};

export default function NoticeGate({ notices, backHref, onDone }: { notices: GateNotice[]; backHref: string | null; onDone: (acknowledged: GateNotice[]) => void }) {
  const [index, setIndex] = useState(0);
  const [checked, setChecked] = useState(false);
  const [attachments, setAttachments] = useState<Record<string, any[] | 'loading'>>({});
  const acknowledged = useRef<GateNotice[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const notice = notices[index];
  const ui = KIND_UI[notice.kind] || KIND_UI.AVISO;

  // Imagens e PDFs do comunicado (os mesmos da lista de presença dele).
  useEffect(() => {
    const id = notice.meetingId;
    if (attachments[id]) return;
    setAttachments(prev => ({ ...prev, [id]: 'loading' }));
    fetch(`/api/reuniao?id=${encodeURIComponent(id)}`)
      .then(r => r.json())
      .then(d => setAttachments(prev => ({ ...prev, [id]: Array.isArray(d?.meeting?.attachments) ? d.meeting.attachments : [] })))
      .catch(() => setAttachments(prev => ({ ...prev, [id]: [] })));
  }, [notice.meetingId, attachments]);

  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; };
  }, []);

  const confirm = () => {
    acknowledged.current = [...acknowledged.current.filter(n => n.id !== notice.id), notice];
    if (index + 1 < notices.length) {
      setIndex(index + 1);
      setChecked(false);
      scrollRef.current?.scrollTo({ top: 0 });
    } else {
      onDone(acknowledged.current);
    }
  };

  const files = attachments[notice.meetingId];

  return (
    <div className="fixed inset-0 z-[60] bg-slate-950/95 backdrop-blur-sm flex flex-col" role="dialog" aria-modal="true" aria-labelledby="notice-gate-title">
      {notice.kind === 'URGENTE' && <span aria-hidden className="block h-2 w-full shrink-0 bg-[repeating-linear-gradient(-45deg,#dc2626_0_10px,#facc15_10px_20px)]"/>}
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="max-w-md mx-auto px-4 py-5 space-y-4">
          <div className="text-center space-y-1">
            <p className="text-[11px] font-black uppercase tracking-widest text-amber-300">Antes do DDS, leia {notices.length === 1 ? 'o comunicado' : 'os comunicados'}</p>
            {notices.length > 1 && <p className="text-xs font-bold text-slate-400">{index + 1} de {notices.length}</p>}
          </div>

          <article className={`rounded-3xl border-2 ${ui.frame} bg-slate-900 p-5 space-y-3`}>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-wide ${ui.chip}`}>
              <ui.Icon size={13}/> {ui.label}
            </span>
            <h2 id="notice-gate-title" className="text-xl font-black text-white leading-snug break-words">{notice.title}</h2>
            <p className="text-sm text-slate-200 whitespace-pre-line break-words leading-relaxed">{notice.message}</p>
            {files === 'loading' && <p className="text-xs text-slate-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin"/> Carregando imagens do comunicado...</p>}
            {Array.isArray(files) && files.length > 0 && (
              <AttachmentManager attachments={files} onChange={updated => setAttachments(prev => ({ ...prev, [notice.meetingId]: updated }))} readOnly={true}/>
            )}
          </article>

          <p className="text-xs text-slate-400 text-center leading-relaxed">
            Você não precisa assinar o comunicado agora: ao confirmar abaixo, <strong className="text-slate-200">a sua assinatura do DDS também vai para a lista deste comunicado</strong>.
          </p>
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-800 bg-slate-950 px-4 py-3">
        <div className="max-w-md mx-auto space-y-2.5">
          <label className="flex items-start gap-3 rounded-2xl border border-slate-700 bg-slate-900 px-4 py-3 cursor-pointer">
            <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-500"/>
            <span className="text-sm font-bold text-white">Li e estou ciente deste comunicado</span>
          </label>
          <button type="button" disabled={!checked} onClick={confirm}
            className={`w-full min-h-[48px] rounded-2xl text-sm font-black text-white inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed ${ui.button}`}>
            <CheckCircle2 size={18}/> {index + 1 < notices.length ? 'Confirmar e ver o próximo' : 'Confirmar e ir para o DDS'}
          </button>
          {backHref && (
            <a href={backHref} className="flex items-center justify-center gap-1.5 py-1 text-xs font-bold text-slate-400 hover:text-slate-200">
              <ArrowLeft size={13}/> Voltar aos temas da semana
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
