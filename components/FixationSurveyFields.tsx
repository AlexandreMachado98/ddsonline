'use client';

// Campos da pesquisa de fixação (3 perguntas). Componente controlado: quem usa guarda as
// respostas e decide o que fazer ao enviar. Usado antes de gravar a assinatura (pesquisa
// obrigatória) e na pesquisa depois da assinatura (FixationSurvey).

import React from 'react';
import { MessageSquareText } from 'lucide-react';
import { MIN_DESCRIPTION_CHARS, MAX_DESCRIPTION_CHARS } from '@/lib/ddsFeedback';

export interface SurveyAnswers { recallChoice: string; description: string; positives: string[] }

export const EMPTY_SURVEY_ANSWERS: SurveyAnswers = { recallChoice: '', description: '', positives: [] };

/** As 3 perguntas estão respondidas? */
export function surveyAnswersComplete(a: SurveyAnswers): boolean {
  return Boolean(a.recallChoice) && a.description.replace(/\s+/g, ' ').trim().length >= MIN_DESCRIPTION_CHARS && a.positives.length > 0;
}

export default function FixationSurveyFields({ options, positives, value, onChange, required = false }: {
  options: string[];
  positives: string[];
  value: SurveyAnswers;
  onChange: (next: SurveyAnswers) => void;
  /** Mostra o aviso de que a presença só é concluída com as respostas. */
  required?: boolean;
}) {
  const descLen = value.description.replace(/\s+/g, ' ').trim().length;
  const togglePositive = (p: string) => onChange({
    ...value, positives: value.positives.includes(p) ? value.positives.filter(x => x !== p) : [...value.positives, p]
  });

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[10px] font-black uppercase tracking-widest text-sky-300 inline-flex items-center gap-1.5"><MessageSquareText size={13}/> Pesquisa de fixação · 3 perguntas</p>
        <p className="text-xs text-slate-400 mt-1">Sobre o <b className="text-slate-200">último DDS que você assinou</b> antes deste.</p>
        {required && (
          <p className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-200">
            Obrigatória: sua presença só é registrada depois de enviar as respostas.
          </p>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-extrabold text-white mb-2">1. Qual foi o tema do DDS anterior? <span className="text-red-400">*</span></legend>
        {options.map(option => (
          <label key={option} className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm cursor-pointer min-h-[44px] ${value.recallChoice === option ? 'border-sky-400 bg-sky-500/15 text-white' : 'border-slate-700 bg-slate-900 text-slate-200'}`}>
            <input type="radio" name="recall" value={option} checked={value.recallChoice === option} onChange={() => onChange({ ...value, recallChoice: option })} className="mt-0.5 accent-sky-400"/>
            <span className="break-words">{option}</span>
          </label>
        ))}
      </fieldset>

      <label className="block">
        <span className="block text-sm font-extrabold text-white mb-2">2. Descreva com suas palavras o assunto abordado no tema <span className="text-red-400">*</span></span>
        <textarea value={value.description} maxLength={MAX_DESCRIPTION_CHARS} rows={4} onChange={e => onChange({ ...value, description: e.target.value })}
          placeholder="Ex.: falamos sobre como travar a máquina antes da manutenção e por que usar o cadeado."
          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400"/>
        <span className={`block text-[11px] mt-1 ${descLen >= MIN_DESCRIPTION_CHARS ? 'text-slate-500' : 'text-amber-300'}`}>
          {descLen >= MIN_DESCRIPTION_CHARS ? 'Obrigado!' : `Obrigatório: escreva pelo menos ${MIN_DESCRIPTION_CHARS} letras (${descLen}/${MIN_DESCRIPTION_CHARS}).`}
        </span>
      </label>

      <fieldset>
        <legend className="text-sm font-extrabold text-white mb-2">3. O que esse tema trouxe de positivo para o seu dia a dia? <span className="text-red-400">*</span></legend>
        <div className="flex flex-wrap gap-2">
          {positives.map(p => (
            <button key={p} type="button" aria-pressed={value.positives.includes(p)} onClick={() => togglePositive(p)}
              className={`rounded-full border px-3 py-2 text-xs font-bold min-h-[40px] ${value.positives.includes(p) ? 'border-sky-400 bg-sky-500 text-slate-950' : 'border-slate-700 bg-slate-900 text-slate-200'}`}>
              {p}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Marque uma ou mais.</p>
      </fieldset>
    </div>
  );
}
