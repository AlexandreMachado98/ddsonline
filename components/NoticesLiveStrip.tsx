'use client';

// Faixa do Painel Geral com os comunicados no ar. Fica separada das salas de DDS:
// comunicados não ocupam vaga no limite de salas e são geridos em /admin/comunicados.

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Megaphone, ChevronRight } from 'lucide-react';
import { NOTICE_KIND_LABEL, sortNoticesForDisplay, type NoticeKind } from '@/lib/ddsNotice';

type NoticeRow = { id: string; kind: NoticeKind; title: string; closesAt: string; state: string; signatures: number };

export default function NoticesLiveStrip() {
  const [open, setOpen] = useState<NoticeRow[] | null>(null);
  const [scheduled, setScheduled] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch('/api/dds-semanal/comunicados', { cache: 'no-store' });
        const data = await res.json();
        if (!alive || !data.success) return;
        const rows: NoticeRow[] = data.notices || [];
        setOpen(sortNoticesForDisplay(rows.filter(n => n.state === 'OPEN')));
        setScheduled(rows.filter(n => n.state === 'SCHEDULED').length);
      } catch { /* a faixa é informativa: sem rede, simplesmente não aparece */ }
    };
    load();
    const timer = setInterval(load, 60000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  if (!open || (open.length === 0 && scheduled === 0)) return null;

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="font-black text-slate-900 text-base inline-flex items-center gap-2"><Megaphone size={16} className="text-amber-600" /> Comunicados no ar</h2>
          <p className="text-xs text-slate-500">Aparecem no link do DDS Semanal e não ocupam vaga nas salas de DDS.</p>
        </div>
        <Link href="/admin/comunicados" className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 inline-flex items-center gap-1">
          Gerenciar comunicados <ChevronRight size={14} />
        </Link>
      </div>
      {open.length === 0 ? (
        <p className="text-sm text-slate-500">Nenhum comunicado no ar agora. {scheduled === 1 ? '1 agendado.' : `${scheduled} agendados.`}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
          {open.map(n => (
            <Link key={n.id} href="/admin/comunicados" className="rounded-xl border border-amber-200 bg-white p-3 hover:border-amber-400 block">
              <p className="text-[11px] font-bold text-amber-700">{NOTICE_KIND_LABEL[n.kind] || 'Comunicado'}</p>
              <p className="text-sm font-bold text-slate-900 break-words">{n.title}</p>
              <p className="text-[11px] text-slate-500">{n.signatures} assinatura(s) • até {new Date(n.closesAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
