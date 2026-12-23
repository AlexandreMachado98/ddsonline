'use client';

// Link fixo do DDS Semanal: /dds/<slug>
// Mostra os temas da semana. O tema disponível leva para a tela de presença de
// sempre (/presencial?id=...), com selfie, assinatura e funcionamento offline.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, CalendarDays, CheckCircle2, ClipboardCheck, Clock3, GraduationCap, Image as ImageIcon, Loader2, Lock, Megaphone, PenTool, RefreshCw, X } from 'lucide-react';
import DdsLogo from '@/components/DdsLogo';
import { signedNoticeMeetings } from '@/lib/noticeSigned';

type PublicTheme = {
  id: string; order: number; state: 'LOCKED' | 'OPEN' | 'REOPENED' | 'CLOSED';
  opensAt: string; closesAt: string; availableUntil: string | null;
  topic: string | null; objective: string | null; meetingId: string | null; quizToken: string | null;
  attachmentCount: number;
  highlight?: boolean;
};
type PublicNotice = {
  id: string; kind: 'URGENTE' | 'AVISO' | 'TREINAMENTO' | string; title: string; message: string;
  closesAt: string; meetingId: string | null; attachmentCount: number;
  highlight?: boolean;
};

type PublicData = {
  now: string;
  notices?: PublicNotice[];
  schedule: { name: string; farm: string; company: string | null };
  week: { startsAt: string; endsAt: string; themes: PublicTheme[] } | null;
  reopenedElsewhere: PublicTheme[];
};

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DAY_TITLE = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const pad = (n: number) => String(n).padStart(2, '0');
const fmtLong = (value: string) => {
  const d = new Date(value);
  return `${WEEKDAYS[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)} às ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function remaining(until: string, now: number) {
  const ms = new Date(until).getTime() - now;
  if (ms <= 0) return 'encerrando';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h >= 1 ? `${h} h ${pad(m)} min` : `${m} min`;
}

export default function WeeklyDdsPublicPage() {
  const params = useParams();
  const slug = String(params?.slug || '').toLowerCase();
  const [data, setData] = useState<PublicData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const offsetRef = useRef(0); // diferença entre o relógio do servidor e o do celular
  const [signed, setSigned] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/dds-semanal/publico?slug=${encodeURIComponent(slug)}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'Não foi possível carregar os temas.');
      offsetRef.current = new Date(json.now).getTime() - Date.now();
      setData(json);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Sem conexão. Tente novamente.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => { load(); }, [load]);

  // Comunicados já assinados neste celular (o alerta para de piscar). Relê ao voltar da tela de assinatura.
  useEffect(() => {
    const refresh = () => setSigned(signedNoticeMeetings());
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // Relógio da tela e recarga automática quando um tema abre ou encerra.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now() + offsetRef.current), 30000);
    const poll = setInterval(() => { if (!document.hidden) load(); }, 120000);
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(tick); clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  useEffect(() => {
    if (!data) return;
    const themes = [...(data.week?.themes || []), ...data.reopenedElsewhere];
    const current = Date.now() + offsetRef.current;
    const boundaries = [...themes.flatMap(t => [t.opensAt, t.availableUntil]), ...(data.notices || []).map(n => n.closesAt)].filter(Boolean)
      .map(v => new Date(v as string).getTime()).filter(t => t > current);
    if (!boundaries.length) return;
    const wait = Math.min(...boundaries) - current + 1500;
    if (wait > 2147483000) return;
    const timer = setTimeout(load, wait);
    return () => clearTimeout(timer);
  }, [data, load]);

  // Tema disponível ainda sem DDS criado (acesso simultâneo): tenta de novo em instantes.
  useEffect(() => {
    if (!data) return;
    const pending = [...(data.week?.themes || []), ...data.reopenedElsewhere]
      .some(t => (t.state === 'OPEN' || t.state === 'REOPENED') && !t.meetingId) || (data.notices || []).some(n => !n.meetingId);
    if (!pending) return;
    const timer = setTimeout(load, 5000);
    return () => clearTimeout(timer);
  }, [data, load]);

  const notices = data?.notices || [];
  // Comunicados e temas destacados que este celular ainda não assinou (faixa do topo e vibração).
  const highlightedThemes = [...(data?.reopenedElsewhere || []), ...(data?.week?.themes || [])]
    .filter(t => t.highlight && t.meetingId && !signed.has(t.meetingId));
  const pendingAlerts: { id: string; kind: string }[] = [
    ...notices.filter(n => n.highlight && n.meetingId && !signed.has(n.meetingId)).map(n => ({ id: n.id, kind: String(n.kind) })),
    ...highlightedThemes.map(t => ({ id: t.id, kind: 'TEMA' }))
  ];
  const urgentPending = pendingAlerts.some(n => n.kind === 'URGENTE' || n.kind === 'TEMA');
  const alertNoun = (kind: string) => kind === 'URGENTE' ? 'comunicado URGENTE' : kind === 'TEMA' ? 'tema em destaque' : kind === 'TREINAMENTO' ? 'treinamento' : 'comunicado';

  // Android: vibra uma vez no primeiro toque na tela quando há comunicado urgente para assinar.
  // (O navegador só permite vibrar depois de um toque; o iPhone não vibra por site.)
  useEffect(() => {
    if (!urgentPending || typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    const once = () => { try { navigator.vibrate([250, 120, 250]); } catch { /* sem suporte */ } };
    window.addEventListener('pointerdown', once, { once: true });
    return () => window.removeEventListener('pointerdown', once);
  }, [urgentPending]);

  const themes = data?.week?.themes || [];
  const available = [...data?.reopenedElsewhere || [], ...themes].filter(t => t.state === 'OPEN' || t.state === 'REOPENED');

  // Aviso na tela: comunicados e temas disponíveis que este celular ainda não assinou.
  const pendingItems: PendingItem[] = [
    ...notices.filter(n => !(n.meetingId && signed.has(n.meetingId))).map(n => ({ id: n.id, title: n.title, kind: String(n.kind) })),
    ...available.filter(t => !(t.meetingId && signed.has(t.meetingId))).map(t => ({ id: t.id, title: t.topic || 'Tema do DDS', kind: 'TEMA', until: t.availableUntil }))
  ];
  const pendingKey = pendingItems.map(i => i.id).sort().join(',');
  // Já assinou todos os comunicados, mas o DDS disponível ainda falta: lembrete próprio.
  const afterNotices = notices.length > 0 && notices.every(n => n.meetingId && signed.has(n.meetingId)) && pendingItems.length > 0;
  const [reminderOpen, setReminderOpen] = useState(false);
  useEffect(() => {
    if (!pendingKey) { setReminderOpen(false); return; }
    // Mostra uma vez por visita; volta a aparecer se surgir comunicado ou tema novo,
    // e mais uma vez quando os comunicados forem assinados e o DDS ainda faltar.
    let seen = '';
    let seenAfter = '';
    try {
      seen = sessionStorage.getItem(`dds-aviso-visto:${slug}`) || '';
      seenAfter = sessionStorage.getItem(`dds-lembrete-dds:${slug}`) || '';
    } catch { /* sem armazenamento */ }
    const seenIds = new Set(seen.split(',').filter(Boolean));
    if (pendingKey.split(',').some(id => !seenIds.has(id))) setReminderOpen(true);
    else if (afterNotices && seenAfter !== pendingKey) setReminderOpen(true);
  }, [pendingKey, slug, afterNotices]);
  const closeReminder = (goTo?: string) => {
    try {
      sessionStorage.setItem(`dds-aviso-visto:${slug}`, pendingKey);
      if (afterNotices) sessionStorage.setItem(`dds-lembrete-dds:${slug}`, pendingKey);
    } catch { /* sem armazenamento */ }
    setReminderOpen(false);
    if (goTo) setTimeout(() => document.getElementById(`aviso-${goTo}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-slate-900 text-white">
        <div className="max-w-xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
          <DdsLogo size="sm" showSubtitle={false} />
          {data && <span className="text-xs font-semibold text-slate-300 text-right truncate">{data.schedule.company || data.schedule.farm}</span>}
        </div>
      </header>

      {reminderOpen && pendingItems.length > 0 && <PendingReminder items={pendingItems} now={now} afterNotices={afterNotices} onClose={closeReminder}/>}

      {pendingAlerts.length > 0 && (
        <button type="button" onClick={() => document.getElementById(`aviso-${pendingAlerts[0].id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className={`sticky top-0 z-40 w-full text-left ${urgentPending ? 'bg-red-600' : pendingAlerts[0].kind === 'TREINAMENTO' ? 'bg-blue-600' : 'bg-amber-600'} text-white shadow-lg`}>
          {urgentPending && <span aria-hidden className="block h-1.5 w-full bg-[repeating-linear-gradient(-45deg,#dc2626_0_10px,#facc15_10px_20px)]"/>}
          <span className="max-w-xl mx-auto px-4 py-2.5 flex items-center gap-2 text-sm font-extrabold">
            <AlertTriangle size={18} className="shrink-0 animate-pulse"/>
            <span className="flex-1">
              {pendingAlerts.length === 1
                ? `1 ${alertNoun(pendingAlerts[0].kind)} para assinar`
                : `${pendingAlerts.length} ${pendingAlerts.every(a => a.kind === 'TEMA') ? 'temas em destaque' : 'avisos'} para assinar${pendingAlerts.some(a => a.kind === 'URGENTE') ? ' (há URGENTE)' : ''}`}
            </span>
            <span className="text-xs font-bold underline shrink-0">Ver agora</span>
          </span>
        </button>
      )}

      <div className="max-w-xl mx-auto px-4 py-5 space-y-3">
        {loading ? (
          <div className="py-16 text-center text-slate-500"><Loader2 className="animate-spin mx-auto mb-2"/>Carregando os temas da semana...</div>
        ) : error && !data ? (
          <div className="rounded-2xl border border-red-200 bg-white p-6 text-center space-y-3">
            <p className="font-bold text-slate-800">{error}</p>
            <button type="button" onClick={() => { setLoading(true); load(); }} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 inline-flex items-center gap-2"><RefreshCw size={14}/> Tentar de novo</button>
          </div>
        ) : data && (
          <>
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-emerald-700">DDS da semana</p>
              <h1 className="text-xl font-black text-slate-900">{data.schedule.name}</h1>
              <p className="text-sm text-slate-500">{data.schedule.farm}</p>
            </div>

            {error && <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800">{error} Mostrando a última informação carregada.</p>}

            {notices.map(n => <NoticeCard key={n.id} slug={slug} notice={n} now={now} signed={!!n.meetingId && signed.has(n.meetingId)}/>)}

            {available.length === 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center">
                <CalendarDays className="mx-auto text-slate-300" size={30}/>
                <p className="mt-2 font-bold text-slate-800">Nenhum tema disponível agora</p>
                <p className="text-sm text-slate-500">
                  {themes.find(t => t.state === 'LOCKED') ? `O próximo tema libera ${fmtLong(themes.find(t => t.state === 'LOCKED')!.opensAt)}.` : 'Aguarde o organizador publicar a próxima semana.'}
                </p>
              </div>
            )}

            {data.reopenedElsewhere.map(t => <ThemeCard key={t.id} slug={slug} theme={t} now={now} reopenedFromOtherWeek signed={!!t.meetingId && signed.has(t.meetingId)}/>)}
            {themes.map(t => <ThemeCard key={t.id} slug={slug} theme={t} now={now} isToday={t.state === 'OPEN'} signed={!!t.meetingId && signed.has(t.meetingId)}/>)}

            <p className="pt-2 text-center text-[11px] text-slate-400">Os temas liberam e encerram automaticamente. Guarde este link: ele é o mesmo todas as semanas.</p>
          </>
        )}
      </div>
    </main>
  );
}

type PendingItem = { id: string; title: string; kind: string; until?: string | null };

const PENDING_LABEL: Record<string, { label: string; chip: string; Icon: typeof Megaphone }> = {
  URGENTE: { label: 'Urgente', chip: 'bg-red-600 text-white', Icon: AlertTriangle },
  AVISO: { label: 'Comunicado', chip: 'bg-amber-100 text-amber-800', Icon: Megaphone },
  TREINAMENTO: { label: 'Treinamento', chip: 'bg-blue-100 text-blue-800', Icon: GraduationCap },
  TEMA: { label: 'Tema do DDS', chip: 'bg-emerald-100 text-emerald-800', Icon: ClipboardCheck }
};

/** Janela que aparece ao abrir o link quando há comunicados ou temas para ver e assinar. */
function PendingReminder({ items, now, afterNotices, onClose }: { items: PendingItem[]; now: number; afterNotices?: boolean; onClose: (goTo?: string) => void }) {
  const mainRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    mainRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
  }, []);
  const notices = items.filter(i => i.kind !== 'TEMA').length;
  const themes = items.length - notices;
  const urgent = items.some(i => i.kind === 'URGENTE');
  const parts = [notices ? `${notices} ${notices === 1 ? 'comunicado' : 'comunicados'}` : '', themes ? `${themes} ${themes === 1 ? 'tema de DDS' : 'temas de DDS'}` : ''].filter(Boolean);
  const verb = items.length === 1 ? 'disponível' : 'disponíveis';
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 p-3" onClick={() => onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="aviso-pendentes-titulo" onClick={e => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        {urgent && <span aria-hidden className="block h-2 w-full bg-[repeating-linear-gradient(-45deg,#dc2626_0_10px,#facc15_10px_20px)]"/>}
        <div className="p-5 space-y-4">
          <div className="flex items-start gap-3">
            <span className={`shrink-0 rounded-full p-2.5 ${urgent ? 'bg-red-100 text-red-600' : afterNotices ? 'bg-emerald-100 text-emerald-600' : 'bg-amber-100 text-amber-600'}`}>{afterNotices ? <ClipboardCheck size={22}/> : <Megaphone size={22}/>}</span>
            <div className="flex-1">
              <h2 id="aviso-pendentes-titulo" className="text-lg font-black text-slate-900 leading-tight">{afterNotices ? 'Comunicados assinados. Não esqueça do DDS!' : 'Atenção, colaborador!'}</h2>
              <p className="text-sm font-semibold text-slate-600">{afterNotices ? `Ainda falta fazer ${themes === 1 ? 'o DDS disponível' : `os ${themes} DDS disponíveis`} e assinar a lista de presença.` : `Você tem ${parts.join(' e ')} ${verb} para ver e assinar.`}</p>
            </div>
            <button type="button" onClick={() => onClose()} aria-label="Fechar aviso" className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={18}/></button>
          </div>

          <ul className="max-h-[40vh] overflow-y-auto space-y-2">
            {items.map(i => {
              const ui = PENDING_LABEL[i.kind] || PENDING_LABEL.AVISO;
              return (
                <li key={i.id}>
                  <button type="button" onClick={() => onClose(i.id)} className="w-full flex items-center gap-2.5 rounded-xl border border-slate-200 px-3 py-2.5 text-left hover:bg-slate-50">
                    <ui.Icon size={16} className={i.kind === 'URGENTE' ? 'text-red-600 shrink-0' : 'text-slate-500 shrink-0'}/>
                    <span className="flex-1 min-w-0">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${ui.chip}`}>{ui.label}</span>
                      <span className="block truncate text-sm font-bold text-slate-800">{i.title}</span>
                      {i.until && <span className="block text-[11px] font-semibold text-slate-500">Disponível por mais {remaining(i.until, now)}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-sm text-amber-900">
            <p className="font-extrabold">É importante para a sua segurança.</p>
            <p>Veja todo o conteúdo de cada item e <strong>assine a lista de presença</strong>.</p>
          </div>

          <button ref={mainRef} type="button" onClick={() => onClose(items[0].id)}
            className={`w-full rounded-xl py-3 text-sm font-extrabold text-white inline-flex items-center justify-center gap-2 ${urgent ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
            <PenTool size={16}/> {afterNotices ? 'Fazer o DDS agora' : 'Ver e assinar agora'}
          </button>
        </div>
      </div>
    </div>
  );
}

const NOTICE_UI: Record<string, { label: string; box: string; badge: string; button: string; Icon: typeof Megaphone }> = {
  URGENTE: { label: 'Comunicado urgente', box: 'border-red-400 bg-red-50 shadow-[0_0_0_4px_rgba(239,68,68,0.12)]', badge: 'bg-red-600 text-white border-red-600', button: 'bg-red-600 hover:bg-red-700', Icon: AlertTriangle },
  AVISO: { label: 'Comunicado importante', box: 'border-amber-300 bg-amber-50', badge: 'bg-amber-100 text-amber-800 border-amber-300', button: 'bg-amber-600 hover:bg-amber-700', Icon: Megaphone },
  TREINAMENTO: { label: 'Treinamento', box: 'border-blue-300 bg-blue-50', badge: 'bg-blue-100 text-blue-800 border-blue-300', button: 'bg-blue-600 hover:bg-blue-700', Icon: GraduationCap }
};

/** Comunicado, notícia ou treinamento: aparece acima do tema do dia, que continua valendo. */
function NoticeCard({ slug, notice, now, signed }: { slug: string; notice: PublicNotice; now: number; signed: boolean }) {
  const ui = NOTICE_UI[notice.kind] || NOTICE_UI.AVISO;
  const [expanded, setExpanded] = useState(false);
  const long = notice.message.length > 280;
  // Alerta piscante até assinar; depois, borda verde com o selo "Assinado".
  const alert = notice.highlight && !signed ? notice.kind : null;
  const box = signed ? 'border-emerald-400 bg-emerald-50' : alert === 'URGENTE' ? 'border-transparent bg-red-50' : ui.box;
  const blink = alert === 'AVISO' ? ' notice-alert-aviso' : alert === 'TREINAMENTO' ? ' notice-alert-treino' : '';
  const href = notice.meetingId
    ? `/presencial?id=${encodeURIComponent(notice.meetingId)}&semana=${encodeURIComponent(slug)}${alert ? `&alerta=${encodeURIComponent(alert)}` : ''}`
    : '';
  const card = (
    <div id={alert === 'URGENTE' ? undefined : `aviso-${notice.id}`} className={`scroll-mt-16 rounded-2xl border-2 px-4 py-4 space-y-2 ${box}${blink}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${ui.badge}`}>
          <ui.Icon size={12}/> {ui.label}
        </span>
        {signed
          ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-black uppercase text-white"><CheckCircle2 size={12}/> Assinado</span>
          : <span className="text-[11px] font-semibold text-slate-500 text-right">além do tema do dia</span>}
      </div>
      <h2 className="text-lg font-black text-slate-900 leading-snug">{notice.title}</h2>
      <p className={`text-sm text-slate-700 whitespace-pre-line ${long && !expanded ? 'line-clamp-4' : ''}`}>{notice.message}</p>
      {long && <button type="button" onClick={() => setExpanded(v => !v)} className="text-xs font-extrabold text-slate-700 underline">{expanded ? 'Mostrar menos' : 'Ler tudo'}</button>}
      {notice.attachmentCount > 0 && <p className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5"><ImageIcon size={13}/> {notice.attachmentCount === 1 ? '1 arquivo' : `${notice.attachmentCount} arquivos`} para ver ao abrir</p>}
      <p className="text-xs text-slate-500 inline-flex items-center gap-1.5"><Clock3 size={13}/> Disponível até {fmtLong(notice.closesAt)} · faltam {remaining(notice.closesAt, now)}</p>
      {notice.meetingId ? (
        <Link href={href} className={`flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-extrabold text-white ${signed ? 'bg-slate-500 hover:bg-slate-600' : ui.button}`}>
          {signed ? <><CheckCircle2 size={16}/> Assinado neste celular · abrir de novo</> : <><PenTool size={16}/> Abrir e assinar ciência</>}
        </Link>
      ) : (
        <p className="rounded-xl bg-white/70 py-3 text-center text-sm font-semibold text-slate-500 inline-flex w-full items-center justify-center gap-2"><Loader2 size={14} className="animate-spin"/> Preparando o comunicado...</p>
      )}
    </div>
  );
  return alert === 'URGENTE'
    ? <div id={`aviso-${notice.id}`} className="notice-alert-urgent scroll-mt-16">{card}</div>
    : card;
}

function ThemeCard({ slug, theme, now, isToday, reopenedFromOtherWeek, signed }: { slug: string; theme: PublicTheme; now: number; isToday?: boolean; reopenedFromOtherWeek?: boolean; signed?: boolean }) {
  const day = DAY_TITLE[new Date(theme.opensAt).getDay()];

  if (theme.state === 'LOCKED') {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 opacity-80">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-black uppercase tracking-wider text-slate-400">{day}</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[10px] font-black uppercase text-slate-500"><Lock size={10}/> Bloqueado</span>
        </div>
        <p className="mt-1 text-sm text-slate-500 inline-flex items-center gap-1.5"><Clock3 size={13}/> Libera {fmtLong(theme.opensAt)}</p>
      </div>
    );
  }

  if (theme.state === 'CLOSED') {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-black uppercase tracking-wider text-slate-400">{day}</span>
          <span className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[10px] font-black uppercase text-slate-400">Encerrado</span>
        </div>
        <p className="mt-1 text-sm font-semibold text-slate-500">{theme.topic}</p>
      </div>
    );
  }

  const reopened = theme.state === 'REOPENED';
  const until = theme.availableUntil || theme.closesAt;
  // Tema destacado pelo organizador: moldura zebrada piscando, como o comunicado urgente, até assinar.
  const alert = Boolean(theme.highlight && !signed);
  const card = (
    <div id={alert ? undefined : `aviso-${theme.id}`} className={`scroll-mt-16 rounded-2xl border-2 bg-white px-4 py-4 space-y-2 ${alert ? 'border-transparent' : signed ? 'border-emerald-400' : reopened ? 'border-blue-300' : 'border-emerald-400 shadow-[0_0_0_4px_rgba(16,185,129,0.12)]'}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[11px] font-black uppercase tracking-wider ${reopened ? 'text-blue-700' : 'text-emerald-700'}`}>
          {isToday ? 'Tema de hoje · ' : ''}{day}{reopenedFromOtherWeek ? ' (semana anterior)' : ''}
        </span>
        <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase ${reopened ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current"/>{reopened ? 'Reaberto' : 'Aberto'}
        </span>
      </div>
      {(alert || (theme.highlight && signed)) && (
        signed
          ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-black uppercase text-white"><CheckCircle2 size={12}/> Assinado</span>
          : <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white"><AlertTriangle size={12}/> Tema em destaque</span>
      )}
      <h2 className="text-lg font-black text-slate-900 leading-snug">{theme.topic}</h2>
      {theme.objective && <p className="text-sm text-slate-600">{theme.objective}</p>}
      {theme.attachmentCount > 0 && <p className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5"><ImageIcon size={13} className="text-emerald-600"/> {theme.attachmentCount === 1 ? '1 imagem do tema' : `${theme.attachmentCount} imagens do tema`} para ver ao abrir</p>}
      <p className="text-xs text-slate-500 inline-flex items-center gap-1.5"><Clock3 size={13}/> Aberto até {fmtLong(until)} · faltam {remaining(until, now)}</p>
      {theme.meetingId ? (
        <>
          <Link href={`/presencial?id=${encodeURIComponent(theme.meetingId)}&semana=${encodeURIComponent(slug)}${theme.quizToken ? `&quiz=${encodeURIComponent(theme.quizToken)}` : ''}${alert ? '&alerta=URGENTE' : ''}`} className={`flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-extrabold text-white ${reopened ? 'bg-blue-600 hover:bg-blue-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
            <PenTool size={16}/> Abrir tema e assinar presença
          </Link>
          {theme.quizToken && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2">
              <span className="text-xs text-slate-600 inline-flex items-center gap-1.5"><ClipboardCheck size={14} className="text-emerald-600"/> Este tema tem questionário.</span>
              <Link href={`/questionario/${encodeURIComponent(theme.quizToken)}`} className="text-xs font-extrabold text-emerald-700 whitespace-nowrap">Já assinei: responder</Link>
            </div>
          )}
        </>
      ) : (
        <p className="rounded-xl bg-slate-100 py-3 text-center text-sm font-semibold text-slate-500 inline-flex w-full items-center justify-center gap-2"><Loader2 size={14} className="animate-spin"/> Preparando o tema...</p>
      )}
    </div>
  );
  return alert
    ? <div id={`aviso-${theme.id}`} className="notice-alert-urgent scroll-mt-16">{card}</div>
    : card;
}
