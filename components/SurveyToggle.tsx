'use client';

import React from 'react';
import { ClipboardCheck, Loader2 } from 'lucide-react';

/**
 * Chave "Pesquisa de fixação ao final da lista": quando ligada, quem assina a lista
 * precisa responder a pesquisa (tema do DDS anterior, descrição e pontos positivos)
 * para a presença ser registrada.
 */
export default function SurveyToggle({ enabled, onChange, busy = false, dark = false, compact = false, hint }: {
  enabled: boolean;
  onChange: (next: boolean) => void;
  busy?: boolean;
  dark?: boolean;
  compact?: boolean;
  hint?: string;
}) {
  const box = dark
    ? (enabled ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-slate-700 bg-slate-950')
    : (enabled ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-slate-50');
  const title = dark ? 'text-white' : 'text-slate-800';
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      disabled={busy}
      onClick={() => onChange(!enabled)}
      className={`w-full text-left rounded-xl border ${compact ? 'px-3 py-2' : 'px-3.5 py-3'} flex items-center gap-3 transition-colors disabled:opacity-60 ${box}`}
    >
      <ClipboardCheck size={compact ? 15 : 18} className={enabled ? 'text-emerald-500 shrink-0' : `${sub} shrink-0`} />
      <span className="flex-1 min-w-0">
        <span className={`block ${compact ? 'text-[11px]' : 'text-xs'} font-extrabold ${title}`}>
          Pesquisa de fixação ao final da lista
        </span>
        {!compact && (
          <span className={`block text-[11px] leading-snug ${sub}`}>
            {hint || (enabled
              ? 'Ligada e obrigatória: a presença só é registrada depois que o colaborador responde a pesquisa sobre o DDS anterior.'
              : 'Desligada: a lista termina na assinatura, sem pesquisa.')}
          </span>
        )}
      </span>
      {busy
        ? <Loader2 size={16} className={`animate-spin ${sub}`} />
        : (
          <span className={`relative inline-block h-5 w-9 shrink-0 rounded-full transition-colors ${enabled ? 'bg-emerald-600' : dark ? 'bg-slate-600' : 'bg-slate-300'}`}>
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${enabled ? 'left-[18px]' : 'left-0.5'}`} />
          </span>
        )}
      <span className="sr-only">{enabled ? 'ligada' : 'desligada'}</span>
    </button>
  );
}
