'use client';

import React, { useState } from 'react';
import { Loader2, Trash2, Users } from 'lucide-react';

type Attendee = { id: string; name?: string | null; cpf?: string | null; registration?: string | null };

/** Lista de quem assinou, com a opção de excluir uma assinatura (usada no "Editar" do DDS). */
export default function AttendeeRemovalList({ attendees, onRemove, dark = false }: {
  attendees: Attendee[];
  /** Confirma e exclui; resolve quando terminar (com ou sem sucesso). */
  onRemove: (attendee: Attendee) => Promise<void>;
  dark?: boolean;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const rows = attendees.filter(a => !q || (a.name || '').toLowerCase().includes(q) || (a.cpf || '').toLowerCase().includes(q) || (a.registration || '').includes(q));

  const label = dark ? 'text-slate-300' : 'text-slate-700';
  const item = dark ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200';
  const name = dark ? 'text-white' : 'text-slate-800';
  const sub = dark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className={`text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 ${label}`}>
          <Users size={13} /> Assinaturas da lista ({attendees.length})
        </p>
        {attendees.length > 6 && (
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Buscar nome"
            className={`w-36 rounded-lg border px-2.5 py-1.5 text-xs outline-none ${dark ? 'bg-slate-950 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-800'}`}
          />
        )}
      </div>
      {attendees.length === 0 ? (
        <p className={`text-xs ${sub}`}>Ninguém assinou esta lista.</p>
      ) : (
        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
          {rows.map(a => (
            <div key={a.id} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${item}`}>
              <div className="min-w-0">
                <p className={`text-xs font-bold truncate ${name}`}>{a.name || 'Colaborador'}</p>
                <p className={`text-[10px] truncate ${sub}`}>{[a.cpf, a.registration ? `Matrícula ${a.registration}` : null].filter(Boolean).join(' · ') || 'Sem função informada'}</p>
              </div>
              <button
                type="button"
                disabled={busyId === a.id}
                onClick={async () => { setBusyId(a.id); try { await onRemove(a); } finally { setBusyId(null); } }}
                title={`Excluir a assinatura de ${a.name || 'colaborador'}`}
                aria-label={`Excluir a assinatura de ${a.name || 'colaborador'}`}
                className="shrink-0 rounded-lg border border-rose-300/60 p-1.5 text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
              >
                {busyId === a.id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
