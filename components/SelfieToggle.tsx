'use client';

import React from 'react';
import { Camera, Loader2 } from 'lucide-react';

/**
 * Chave "Foto obrigatória na lista de presença" de uma sala de DDS.
 * Ligada: o colaborador tira a foto do rosto antes de assinar. Desligada: só assinatura.
 * `companyDefault` mostra a regra da empresa (DDS Master), usada quando a sala não escolhe.
 */
export default function SelfieToggle({ enabled, onChange, busy = false, dark = false, compact = false, companyDefault, followsCompany = false }: {
  enabled: boolean;
  onChange: (next: boolean) => void;
  busy?: boolean;
  dark?: boolean;
  compact?: boolean;
  companyDefault?: boolean;
  /** true quando a sala ainda não escolheu e está seguindo a regra da empresa */
  followsCompany?: boolean;
}) {
  const box = dark
    ? (enabled ? 'border-sky-500/40 bg-sky-500/10' : 'border-slate-700 bg-slate-950')
    : (enabled ? 'border-sky-300 bg-sky-50' : 'border-slate-200 bg-slate-50');
  const title = dark ? 'text-white' : 'text-slate-800';
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const companyNote = typeof companyDefault === 'boolean'
    ? (followsCompany ? ' (padrão da empresa)' : ` · Padrão da empresa: ${companyDefault ? 'com foto' : 'sem foto'}.`)
    : '';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      disabled={busy}
      onClick={() => onChange(!enabled)}
      className={`w-full text-left rounded-xl border ${compact ? 'px-3 py-2' : 'px-3.5 py-3'} flex items-center gap-3 transition-colors disabled:opacity-60 ${box}`}
    >
      <Camera size={compact ? 15 : 18} className={enabled ? 'text-sky-500 shrink-0' : `${sub} shrink-0`} />
      <span className="flex-1 min-w-0">
        <span className={`block ${compact ? 'text-[11px]' : 'text-xs'} font-extrabold ${title}`}>
          Foto obrigatória na lista de presença
        </span>
        {!compact && (
          <span className={`block text-[11px] leading-snug ${sub}`}>
            {enabled
              ? 'Ligada: o colaborador tira a foto do rosto antes de assinar.'
              : 'Desligada: a lista pede só nome, função e assinatura.'}
            {companyNote}
          </span>
        )}
      </span>
      {busy
        ? <Loader2 size={16} className={`animate-spin ${sub}`} />
        : (
          <span className={`relative inline-block h-5 w-9 shrink-0 rounded-full transition-colors ${enabled ? 'bg-sky-600' : dark ? 'bg-slate-600' : 'bg-slate-300'}`}>
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${enabled ? 'left-[18px]' : 'left-0.5'}`} />
          </span>
        )}
      <span className="sr-only">{enabled ? 'ligada' : 'desligada'}</span>
    </button>
  );
}
