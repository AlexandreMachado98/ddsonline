'use client';

// Relatório da pesquisa de fixação: mostra se os colaboradores estão lendo o DDS.
// Cada resposta é sobre o último DDS que a pessoa assinou antes do DDS em que respondeu.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Brain, CheckCircle2, Download, Loader2, MessageSquareText, RefreshCw, Search, Users, XCircle } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';

type Report = {
  truncated: boolean;
  totals: { responses: number; recalled: number; recallRate: number; people: number };
  positives: { label: string; count: number; rate: number }[];
  themes: { previousMeetingId: string | null; topic: string; date: string | null; farm: string | null; responses: number; recalled: number; recallRate: number; positives: { label: string; count: number }[] }[];
  answers: { id: string; createdAt: string; name: string; registration: string; answeredIn: string | null; farm: string | null; previousTopic: string; recallChoice: string; recallCorrect: boolean; description: string; positives: string[] }[];
};

const LOW_RECALL = 60;
const pad = (n: number) => String(n).padStart(2, '0');
const dayInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDate = (v: string | null) => { if (!v) return '—'; const d = new Date(v); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const fmtDateTime = (v: string) => { const d = new Date(v); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function Kpi({ label, value, detail, tone = 'slate', Icon }: { label: string; value: string | number; detail?: string; tone?: 'slate' | 'emerald' | 'amber' | 'sky'; Icon: typeof Users }) {
  const tones = { slate: 'text-slate-900', emerald: 'text-emerald-700', amber: 'text-amber-700', sky: 'text-sky-700' };
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-semibold text-slate-500 inline-flex items-center gap-1.5"><Icon size={14}/> {label}</p>
      <p className={`mt-2 text-2xl font-black tabular-nums ${tones[tone]}`}>{value}</p>
      {detail && <p className="text-[11px] text-slate-500 mt-1">{detail}</p>}
    </div>
  );
}

function csvCell(value: unknown) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text; // evita fórmulas ao abrir no Excel
  return `"${text.replace(/"/g, '""')}"`;
}

function PesquisaFixacaoContent() {
  const today = new Date();
  const [from, setFrom] = useState(dayInput(new Date(today.getTime() - 30 * 24 * 3600 * 1000)));
  const [to, setTo] = useState(dayInput(today));
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [onlyWrong, setOnlyWrong] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await fetch(`/api/pesquisa/relatorio?from=${from}&to=${to}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'Não foi possível carregar o relatório.');
      setData(json);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const answers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.answers || []).filter(a => (!onlyWrong || !a.recallCorrect) &&
      (!q || a.name.toLowerCase().includes(q) || a.registration.includes(q) || a.previousTopic.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)));
  }, [data, query, onlyWrong]);

  const exportCsv = () => {
    if (!data) return;
    const header = ['Data', 'Colaborador', 'Matrícula', 'Respondeu no DDS', 'Local', 'Tema anterior (avaliado)', 'Resposta da pergunta 1', 'Lembrou o tema', 'Descrição com suas palavras', 'O que trouxe de positivo'];
    const lines = data.answers.map(a => [fmtDateTime(a.createdAt), a.name, a.registration || 'Visitante', a.answeredIn, a.farm, a.previousTopic, a.recallChoice, a.recallCorrect ? 'Sim' : 'Não', a.description, a.positives.join('; ')].map(csvCell).join(';'));
    const blob = new Blob(['\ufeff' + [header.map(csvCell).join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `pesquisa-fixacao_${from}_a_${to}.csv`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const t = data?.totals;
  return (
    <AppShell breadcrumbs={[{ label: 'Painel Geral', href: '/admin' }, { label: 'Pesquisa de Fixação' }]}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-slate-900">Pesquisa de Fixação</h1>
            <p className="text-sm text-slate-500 max-w-2xl">Depois de assinar o DDS, o colaborador responde sobre o <b>último DDS que assinou</b>: qual era o tema, o que foi abordado (com as palavras dele) e o que trouxe de positivo.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">De<input type="date" value={from} onChange={e => setFrom(e.target.value)} className="block mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"/></label>
            <label className="text-xs font-bold text-slate-600">Até<input type="date" value={to} onChange={e => setTo(e.target.value)} className="block mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"/></label>
            <button type="button" onClick={load} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"><RefreshCw size={13}/> Atualizar</button>
            <button type="button" onClick={exportCsv} disabled={!data?.answers.length} className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-2 text-xs font-extrabold text-white inline-flex items-center gap-1.5 disabled:opacity-50"><Download size={13}/> Exportar planilha</button>
          </div>
        </div>

        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}

        {loading && !data ? <div className="py-16 text-center text-slate-500"><Loader2 className="animate-spin mx-auto mb-2"/>Carregando...</div> : data && t && (
          <>
            {data.truncated && <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800">Período com muitas respostas: mostrando as 2.000 mais recentes. Diminua o período para ver todas.</p>}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Kpi label="Respostas" value={t.responses} detail="no período" Icon={MessageSquareText}/>
              <Kpi label="Colaboradores" value={t.people} detail="matrículas diferentes" Icon={Users}/>
              <Kpi label="Lembraram o tema anterior" value={`${t.recallRate}%`} detail={`${t.recalled} de ${t.responses}`} tone={t.responses && t.recallRate < LOW_RECALL ? 'amber' : 'emerald'} Icon={Brain}/>
              <Kpi label="Não lembraram" value={t.responses - t.recalled} detail="erraram ou marcaram “Não lembro”" tone="sky" Icon={XCircle}/>
            </div>

            {t.responses === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                <MessageSquareText size={32} className="mx-auto text-slate-300"/>
                <h3 className="mt-3 font-black text-slate-800">Nenhuma resposta neste período</h3>
                <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">A pesquisa aparece para quem assina um DDS com matrícula e já assinou outro DDS antes. Com o tempo, as respostas aparecem aqui.</p>
              </div>
            ) : (
              <>
                <section className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 shadow-sm">
                  <h2 className="text-sm font-bold text-slate-900 mb-3">O que os temas trouxeram de positivo</h2>
                  <div className="space-y-2">
                    {data.positives.map(p => (
                      <div key={p.label} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[260px_minmax(0,1fr)_auto] items-center gap-2 text-sm">
                        <span className="text-slate-700 truncate">{p.label}</span>
                        <span className="hidden sm:block h-2.5 rounded-full bg-slate-100 overflow-hidden"><span className="block h-full rounded-full bg-sky-500" style={{ width: `${p.rate}%` }}/></span>
                        <span className="text-xs font-bold tabular-nums text-slate-600 text-right">{p.count} ({p.rate}%)</span>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-4 sm:px-5 py-3 border-b border-slate-100">
                    <h2 className="text-sm font-bold text-slate-900">Por tema avaliado</h2>
                    <p className="text-[11px] text-slate-500">Temas com menos de {LOW_RECALL}% de fixação aparecem em destaque: vale reforçar ou reaplicar.</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead><tr className="text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200 bg-slate-50">
                        <th className="py-2 px-3">Tema</th><th className="py-2 px-3">Data do DDS</th><th className="py-2 px-3 text-right">Respostas</th><th className="py-2 px-3 text-right">Lembraram</th><th className="py-2 px-3">Mais citado</th>
                      </tr></thead>
                      <tbody>{data.themes.map(th => {
                        const low = th.recallRate < LOW_RECALL;
                        return (
                          <tr key={th.previousMeetingId || th.topic} className={`border-b border-slate-100 last:border-0 ${low ? 'bg-amber-50/60' : ''}`}>
                            <td className="py-2.5 px-3 font-semibold text-slate-800 min-w-[200px]">{low && <AlertTriangle size={13} className="inline text-amber-600 mr-1 -mt-0.5"/>}{th.topic}{th.farm && <span className="block text-[11px] font-normal text-slate-500">{th.farm}</span>}</td>
                            <td className="py-2.5 px-3 text-xs text-slate-500 whitespace-nowrap">{fmtDate(th.date)}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">{th.responses}</td>
                            <td className={`py-2.5 px-3 text-right font-black tabular-nums ${low ? 'text-amber-700' : 'text-emerald-700'}`}>{th.recallRate}%</td>
                            <td className="py-2.5 px-3 text-xs text-slate-600">{th.positives[0] ? `${th.positives[0].label} (${th.positives[0].count})` : '—'}</td>
                          </tr>
                        );
                      })}</tbody>
                    </table>
                  </div>
                </section>

                <section className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">Respostas dos colaboradores ({answers.length})</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5"><input type="checkbox" checked={onlyWrong} onChange={e => setOnlyWrong(e.target.checked)} className="accent-amber-600"/> Só quem não lembrou</label>
                      <span className="relative"><Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Nome, matrícula, tema ou texto" className="rounded-lg border border-slate-300 bg-white pl-7 pr-3 py-1.5 text-sm w-60"/></span>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {answers.map(a => (
                      <article key={a.id} className="px-4 sm:px-5 py-3 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-extrabold text-slate-800">{a.name} <span className="font-mono text-xs font-semibold text-slate-500">· {a.registration || 'Visitante (sem matrícula)'}</span></p>
                          <span className="text-[11px] text-slate-500 tabular-nums">{fmtDateTime(a.createdAt)}{a.answeredIn ? ` · respondeu no DDS "${a.answeredIn}"` : ''}</span>
                        </div>
                        <p className="text-xs text-slate-600">
                          <b>Tema anterior:</b> {a.previousTopic} ·{' '}
                          {a.recallCorrect
                            ? <span className="font-bold text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 size={12}/> lembrou</span>
                            : <span className="font-bold text-amber-700 inline-flex items-center gap-1"><XCircle size={12}/> respondeu “{a.recallChoice}”</span>}
                        </p>
                        <p className="text-sm text-slate-800 bg-slate-50 rounded-lg px-3 py-2 whitespace-pre-line break-words">“{a.description}”</p>
                        <div className="flex flex-wrap gap-1.5">{a.positives.map(p => <span key={p} className="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800">{p}</span>)}</div>
                      </article>
                    ))}
                    {answers.length === 0 && <p className="px-5 py-6 text-sm text-slate-500">Nenhuma resposta com esse filtro.</p>}
                  </div>
                </section>
              </>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function PesquisaFixacaoPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-[#F5F7FB] p-8 text-sm text-slate-600" role="status">Carregando...</div>}>
      <PesquisaFixacaoContent />
    </React.Suspense>
  );
}
