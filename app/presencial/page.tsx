'use client';

import React, { useState, useEffect, useRef, Suspense } from 'react';
import { 
  Users, CheckCircle2, Sparkles, LogOut, 
  Building2, Calendar, AlertTriangle, ArrowRight, User, 
  Camera, PenTool, Check, Smartphone, Loader2, ExternalLink, RefreshCw, QrCode, ShieldCheck
} from 'lucide-react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import SelfieCapture from '@/components/SelfieCapture';
import SignaturePad from '@/components/SignaturePad';
import { markNoticeMeetingSigned, parseNoticeAlert, signedNoticeMeetings } from '@/lib/noticeSigned';
import DdsLogo from '@/components/DdsLogo';
import AttachmentManager from '@/components/AttachmentManager';
import NoticeGate, { type GateNotice } from '@/components/NoticeGate';
import OfflineSyncBadge from '@/components/OfflineSyncBadge';
import FixationSurveyFields, { EMPTY_SURVEY_ANSWERS, surveyAnswersComplete, type SurveyAnswers } from '@/components/FixationSurveyFields';
import { useToast } from '@/components/Toast';
import CollaboratorIdentityFields, { identityBlockMessage, type IdentityStatus } from '@/components/CollaboratorIdentityFields';
import { 
  saveOfflineAttendance, 
  cacheMeetingData, 
  getCachedMeetingData 
} from '@/lib/offlineStorage';

function PresencialContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const queryMeetingId = searchParams.get('id');
  // Vindo do link fixo do DDS Semanal: questionário do tema e volta para a lista de temas.
  const weeklyQuizToken = /^[0-9a-f-]{36}$/i.test(searchParams.get('quiz') || '') ? searchParams.get('quiz') : null;
  const weeklySlug = /^[a-z0-9-]{3,60}$/.test(searchParams.get('semana') || '') ? searchParams.get('semana') : null;
  // Comunicado com alerta piscante (vindo do link do DDS Semanal): moldura na cor do tipo até assinar.
  const noticeAlert = parseNoticeAlert(searchParams.get('alerta'));

  // Estados do DDS
  const [meeting, setMeeting] = useState<any>(null);
  // Selfie por empresa (DDS Master): desligada = presença só com dados e assinatura.
  const requireSelfie = meeting?.requireSelfie !== false;
  const selfieRetentionHours = typeof meeting?.selfieRetentionHours === 'number' ? meeting.selfieRetentionHours : 48;
  const [topic, setTopic] = useState('DDS Presencial');
  const [farm, setFarm] = useState('');
  const [objective, setObjective] = useState('');
  const [programmaticContent, setProgrammaticContent] = useState('');
  const [classification, setClassification] = useState('DDS');
  const [meetingId, setMeetingId] = useState<string>(queryMeetingId || '');
  const [isLoadingMeeting, setIsLoadingMeeting] = useState(true);
  const [isMeetingEnded, setIsMeetingEnded] = useState(false);
  const [noMeetingFound, setNoMeetingFound] = useState(false);

  // Estados do Formulário do Colaborador com persistência de rascunho
  const [name, setName] = useState('');
  const [funcao, setFuncao] = useState('');
  const [registration, setRegistration] = useState('');
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus>('idle');
  const [savedSelfie, setSavedSelfie] = useState<string | null>(null);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasAdmitted, setHasAdmitted] = useState(false);
  const [isOfflineSubmitted, setIsOfflineSubmitted] = useState(false);
  // Pesquisa de fixação: aparece depois da assinatura (só online e só para quem tem matrícula).
  // Pesquisa de fixação ativa: o servidor devolve as perguntas e a presença só é gravada com as respostas.
  const [pendingSurvey, setPendingSurvey] = useState<{ options: string[]; positives: string[] } | null>(null);
  const [surveyAnswers, setSurveyAnswers] = useState<SurveyAnswers>(EMPTY_SURVEY_ANSWERS);
  const [surveyResult, setSurveyResult] = useState<{ recallCorrect: boolean; previousTopic: string } | null>(null);
  const surveyRef = useRef<HTMLElement | null>(null);
  const showSurvey = () => setTimeout(() => surveyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);

  // Restaura rascunho de preenchimento caso o celular recarregue a aba (ex: ao abrir a câmera)
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('dds_participant_draft');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.name) setName(parsed.name);
        if (parsed.funcao) setFuncao(parsed.funcao);
        if (parsed.registration) setRegistration(String(parsed.registration).replace(/\D/g, '').slice(0, 4));
      }
    } catch {}
  }, []);

  const handleNameChange = (val: string) => {
    setName(val);
    try {
      sessionStorage.setItem('dds_participant_draft', JSON.stringify({ name: val, funcao, registration }));
    } catch {}
  };

  const handleFuncaoChange = (val: string) => {
    setFuncao(val);
    try {
      sessionStorage.setItem('dds_participant_draft', JSON.stringify({ name, funcao: val, registration }));
    } catch {}
  };

  const handleRegistrationChange = (val: string) => {
    const digits = val.replace(/\D/g, '').slice(0, 4);
    setRegistration(digits);
    try {
      sessionStorage.setItem('dds_participant_draft', JSON.stringify({ name, funcao, registration: digits }));
    } catch {}
  };

  // 1. Busca a reunião presencial ativa ou pelo ID (com suporte a Cache Offline)
  useEffect(() => {
    let isMounted = true;

    const fetchMeeting = async () => {
      try {
        let url = '/api/reuniao';
        if (queryMeetingId) {
          url = `/api/reuniao?id=${encodeURIComponent(queryMeetingId)}`;
        }

        const res = await fetch(url);
        const data = await res.json();
        if (!isMounted) return;

        if (data.success && data.meeting) {
          setMeeting((prev: any) => {
            if (prev && prev.attachments && data.meeting.attachments) {
              const updatedAttachments = data.meeting.attachments.map((newAtt: any) => {
                const oldAtt = prev.attachments.find((a: any) => a.id === newAtt.id);
                if (oldAtt && oldAtt.fileData && !newAtt.fileData) {
                  return { ...newAtt, fileData: oldAtt.fileData };
                }
                return newAtt;
              });
              return { ...data.meeting, attachments: updatedAttachments };
            }
            return data.meeting;
          });
          setMeetingId(data.meeting.id);
          setTopic(data.meeting.topic || 'DDS Presencial');
          setFarm(data.meeting.farm || '');
          setObjective(data.meeting.objective || '');
          setProgrammaticContent(data.meeting.programmaticContent || '');
          setClassification(data.meeting.classification || 'DDS');
          cacheMeetingData(data.meeting);
          if (data.meeting.status === 'ENDED' && !data.meeting.attendanceCollectionOpen) {
            setIsMeetingEnded(true);
          } else {
            setIsMeetingEnded(false);
          }
          setNoMeetingFound(false);
        } else {
          // Se não encontrou online, tenta recuperar do cache local do aparelho
          const cached = getCachedMeetingData(queryMeetingId || undefined);
          if (cached) {
            setMeeting(cached);
            setMeetingId(cached.id);
            setTopic(cached.topic || 'DDS Presencial (Offline)');
            setFarm(cached.farm || '');
            setObjective(cached.objective || '');
            setProgrammaticContent(cached.programmaticContent || '');
            setClassification(cached.classification || 'DDS');
            setIsMeetingEnded(Boolean(cached.status === 'ENDED' && !cached.attendanceCollectionOpen));
            setNoMeetingFound(false);
          } else {
            setNoMeetingFound(true);
          }
        }
      } catch (err) {
        console.warn("Sem internet ao buscar DDS, buscando no cache local:", err);
        const cached = getCachedMeetingData(queryMeetingId || undefined);
        if (cached && isMounted) {
          setMeeting(cached);
          setMeetingId(cached.id);
          setTopic(cached.topic || 'DDS Presencial (Offline)');
          setFarm(cached.farm || '');
          setObjective(cached.objective || '');
          setProgrammaticContent(cached.programmaticContent || '');
          setClassification(cached.classification || 'DDS');
          setIsMeetingEnded(false);
          setNoMeetingFound(false);
        } else if (isMounted) {
          if (queryMeetingId) {
            setMeetingId(queryMeetingId);
            setTopic('DDS Presencial em Campo');
            setNoMeetingFound(false);
          } else {
            setNoMeetingFound(true);
          }
        }
      } finally {
        if (isMounted) setIsLoadingMeeting(false);
      }
    };

    fetchMeeting();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchMeeting();
    }, 20000);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        fetchMeeting();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isMounted = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [queryMeetingId]);

  // Submissão de Presença Presencial com Suporte Total a Offline-First
  const handleAdmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const identityMessage = identityBlockMessage(identityStatus);
    if (identityMessage) {
      toast.warning('Identificação', identityMessage);
      return;
    }

    if (!name.trim()) {
      toast.warning('Campo Obrigatório', 'Por favor, informe seu nome completo.');
      return;
    }

    if (!funcao.trim()) {
      toast.warning('Função obrigatória', 'Por favor, informe sua função/cargo.');
      return;
    }

    if (identityStatus !== 'visitor' && !/^\d{4}$/.test(registration)) {
      toast.warning('Matrícula obrigatória', 'Informe os 4 números da matrícula do colaborador.');
      return;
    }

    if (requireSelfie && !savedSelfie) {
      toast.warning('Foto Facial Pendente', 'Por favor, tire sua foto facial ou envie uma foto.');
      return;
    }

    if (!savedSignature) {
      toast.warning('Assinatura Pendente', 'Por favor, assine na tela para confirmar sua presença.');
      return;
    }

    if (pendingSurvey && !surveyAnswersComplete(surveyAnswers)) {
      toast.warning('Pesquisa obrigatória', 'Responda as 3 perguntas da pesquisa para concluir sua presença.');
      showSurvey();
      return;
    }

    setIsSubmitting(true);

    // Se estiver explicitamente offline no dispositivo
    if (typeof window !== 'undefined' && !navigator.onLine) {
      try {
        await saveOfflineAttendance({
          name: name.trim(),
          cpf: funcao.trim(),
          registration,
          visitor: identityStatus === 'visitor',
          savedSelfie: requireSelfie ? savedSelfie || '' : '',
          savedSignature,
          meetingId: meetingId || 'presencial',
          ...acknowledgedPayload
        });
        setIsOfflineSubmitted(true);
        acknowledgedNotices.forEach(n => markNoticeMeetingSigned(n.meetingId));
        setReplicatedTitles(acknowledgedNotices.map(n => n.title));
        setHasAdmitted(true);
        toast.info('Modo Campo Offline', 'Presença gravada com segurança no aparelho. Será enviada ao reconectar.');
      } catch (err) {
        console.error('Erro ao salvar offline:', err);
        toast.error('Erro de Armazenamento', 'Não foi possível gravar na memória do aparelho.');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // Se estiver online, tenta enviar diretamente para o servidor
    try {
      const res = await fetch('/api/presenca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          cpf: funcao.trim(),
          registration,
          visitor: identityStatus === 'visitor',
          savedSelfie: requireSelfie ? savedSelfie || '' : '',
          savedSignature,
          meetingId: meetingId || 'presencial',
          ...acknowledgedPayload,
          ...(pendingSurvey ? { survey: surveyAnswers } : {})
        })
      });

      const data = await res.json();

      if (data.code === 'SURVEY_REQUIRED') {
        setPendingSurvey({ options: data.options || [], positives: data.positives || [] });
        setSurveyAnswers(EMPTY_SURVEY_ANSWERS);
        toast.info('Falta a pesquisa', 'Responda as 3 perguntas abaixo para concluir sua presença.');
        showSurvey();
        return;
      }

      if (data.success) {
        setIsOfflineSubmitted(false);
        setSurveyResult(data.surveyResult || null);
        setPendingSurvey(null);
        setSurveyAnswers(EMPTY_SURVEY_ANSWERS);
        const replicated: string[] = Array.isArray(data.replicatedNotices) ? data.replicatedNotices : [];
        replicated.forEach(id => markNoticeMeetingSigned(id));
        setReplicatedTitles(acknowledgedNotices.filter(n => replicated.includes(n.meetingId)).map(n => n.title));
        setHasAdmitted(true);
        try { 
          sessionStorage.removeItem('dds_participant_draft'); 
          if (data.data?.id && data.quizProof) {
            localStorage.setItem('dds_last_attendance', JSON.stringify({
              attendanceId: data.data.id,
              quizProof: data.quizProof,
              name: name.trim(),
              meetingId: meetingId || 'presencial'
            }));
          }
        } catch {}
        toast.success('Presença Presencial Confirmada!', requireSelfie ? 'Seus dados e foto facial foram registrados com sucesso.' : 'Seus dados e sua assinatura foram registrados com sucesso.');
      } else {
        toast.error('Erro ao Registrar', data.error || 'Não foi possível registrar a presença.');
      }
    } catch {
      // Fallback automático de resiliência: salva na memória do celular se a conexão oscilar no momento do envio
      try {
        await saveOfflineAttendance({
          name: name.trim(),
          cpf: funcao.trim(),
          registration,
          visitor: identityStatus === 'visitor',
          savedSelfie: requireSelfie ? savedSelfie || '' : '',
          savedSignature,
          meetingId: meetingId || 'presencial',
          ...acknowledgedPayload
        });
        setIsOfflineSubmitted(true);
        acknowledgedNotices.forEach(n => markNoticeMeetingSigned(n.meetingId));
        setReplicatedTitles(acknowledgedNotices.map(n => n.title));
        setHasAdmitted(true);
        try { sessionStorage.removeItem('dds_participant_draft'); } catch {}
        toast.info('Salvo no Aparelho', 'A internet oscilou. Os dados foram salvos com segurança na memória do celular.');
      } catch {
        toast.error('Falha de Conexão', 'Verifique sua internet e tente novamente.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegisterAnother = () => {
    setName('');
    setFuncao('');
    setRegistration('');
    setSavedSelfie(null);
    setSavedSignature(null);
    setIsOfflineSubmitted(false);
    setHasAdmitted(false);
    setPendingSurvey(null);
    setSurveyAnswers(EMPTY_SURVEY_ANSWERS);
    setSurveyResult(null);
    // Celular compartilhado: o próximo colaborador também lê e confirma os comunicados.
    if (acknowledgedNotices.length) setNoticeGate(acknowledgedNotices);
    setAcknowledgedNotices([]);
    setReplicatedTitles([]);
    try { sessionStorage.removeItem('dds_participant_draft'); } catch {}
  };

  // Assinou (online ou na fila offline): o link do DDS Semanal para de piscar este comunicado neste celular.
  useEffect(() => {
    if (hasAdmitted && meetingId) markNoticeMeetingSigned(meetingId);
  }, [hasAdmitted, meetingId]);

  // Tema do DDS Semanal aberto sem ver os comunicados do link: janela obrigatória com cada
  // comunicado ainda não assinado neste celular. Os confirmados recebem a assinatura do tema.
  const [noticeGate, setNoticeGate] = useState<GateNotice[] | null>(null);
  const [acknowledgedNotices, setAcknowledgedNotices] = useState<GateNotice[]>([]);
  const [replicatedTitles, setReplicatedTitles] = useState<string[]>([]);
  useEffect(() => {
    if (!weeklySlug || !queryMeetingId) return;
    let cancelled = false;
    fetch(`/api/dds-semanal/publico?slug=${encodeURIComponent(weeklySlug)}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        if (cancelled || !data?.success) return;
        const themes = [...(data.reopenedElsewhere || []), ...(data.week?.themes || [])];
        if (!themes.some((t: any) => t.meetingId === queryMeetingId)) return; // é um comunicado, não um tema
        const done = signedNoticeMeetings();
        const pending: GateNotice[] = (data.notices || [])
          .filter((n: any) => n.meetingId && n.meetingId !== queryMeetingId && !done.has(n.meetingId))
          .map((n: any) => ({ id: n.id, kind: String(n.kind), title: n.title, message: n.message || '', meetingId: n.meetingId, attachmentCount: n.attachmentCount || 0 }));
        if (pending.length) setNoticeGate(pending);
      })
      .catch(() => { /* sem sinal: segue sem a janela */ });
    return () => { cancelled = true; };
  }, [weeklySlug, queryMeetingId]);
  const acknowledgedPayload = acknowledgedNotices.length ? { acknowledgedNotices: acknowledgedNotices.map(n => n.meetingId) } : {};

  // Depois de assinar pelo link do DDS Semanal: o que ainda falta assinar neste celular
  // (outros comunicados e o DDS disponível), para o colaborador não esquecer.
  const [stillPending, setStillPending] = useState<{ notices: { id: string; title: string; href: string }[]; themes: { id: string; title: string; href: string }[] } | null>(null);
  useEffect(() => {
    if (!hasAdmitted || !weeklySlug || !meetingId) { setStillPending(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/dds-semanal/publico?slug=${encodeURIComponent(weeklySlug)}`, { cache: 'no-store' });
        const data = await res.json();
        if (cancelled || !res.ok || !data?.success) return;
        const done = signedNoticeMeetings(); done.add(meetingId);
        const link = (id: string, extra = '') => `/presencial?id=${encodeURIComponent(id)}&semana=${encodeURIComponent(weeklySlug)}${extra}`;
        const notices = (data.notices || [])
          .filter((n: any) => n.meetingId && !done.has(n.meetingId))
          .map((n: any) => ({ id: n.id, title: n.title, href: link(n.meetingId, n.highlight ? `&alerta=${encodeURIComponent(n.kind)}` : '') }));
        const themes = [...(data.reopenedElsewhere || []), ...(data.week?.themes || [])]
          .filter((t: any) => (t.state === 'OPEN' || t.state === 'REOPENED') && t.meetingId && !done.has(t.meetingId))
          .map((t: any) => ({ id: t.id, title: t.topic || 'Tema do DDS', href: link(t.meetingId, `${t.quizToken ? `&quiz=${encodeURIComponent(t.quizToken)}` : ''}${t.highlight ? '&alerta=URGENTE' : ''}`) }));
        setStillPending(notices.length || themes.length ? { notices, themes } : null);
      } catch { /* sem sinal: segue só com o botão de voltar aos temas */ }
    })();
    return () => { cancelled = true; };
  }, [hasAdmitted, weeklySlug, meetingId]);

  // 1. CARREGANDO
  if (isLoadingMeeting) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans">
        <div className="flex flex-col items-center gap-3">
          <Loader2 size={36} className="animate-spin text-emerald-500" />
          <h2 className="text-sm font-bold text-slate-300">Carregando DDS Presencial...</h2>
          <p className="text-xs text-slate-500">Conectando à lista de presença</p>
        </div>
      </main>
    );
  }

  // 2. DDS ENCERRADO PELO ORGANIZADOR (DETECTADO EM TEMPO REAL)
  if (isMeetingEnded) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans relative overflow-hidden">
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-emerald-600/10 blur-[140px] rounded-full pointer-events-none"></div>

        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-4 relative z-10 backdrop-blur-md">
          <div className="inline-flex p-3.5 bg-emerald-500/10 text-emerald-400 rounded-2xl border border-emerald-500/20">
            <CheckCircle2 size={36} />
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-white">
            DDS Encerrado pelo Organizador
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed max-w-xs mx-auto">
            Este Diálogo Diário de Segurança foi finalizado pelo técnico. As presenças e fotos faciais coletadas foram arquivadas com sucesso no registro do DDS.
          </p>

          <Link href="/">
            <button className="w-full py-3.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 text-slate-950 font-black text-xs rounded-2xl transition-all shadow-lg min-h-[44px]">
              Voltar ao Início
            </button>
          </Link>
        </div>
      </main>
    );
  }

  // 3. NENHUM DDS ATIVO ENCONTRADO
  if (noMeetingFound) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans relative overflow-hidden">
        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-4 relative z-10">
          <div className="inline-flex p-3.5 bg-amber-500/10 text-amber-400 rounded-2xl border border-amber-500/20">
            <AlertTriangle size={32} />
          </div>
          <h1 className="text-xl font-black text-white">Nenhum DDS Presencial Ativo</h1>
          <p className="text-xs text-slate-400 leading-relaxed max-w-xs mx-auto">
            Não há nenhuma sessão de DDS aberta neste momento. Solicite ao técnico de segurança a abertura do DDS.
          </p>
          <Link href="/">
            <button className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-2xl transition-all border border-slate-700 min-h-[44px]">
              Voltar à Página Inicial
            </button>
          </Link>
        </div>
      </main>
    );
  }

  // 4. SUCESSO NA ASSINATURA PRESENCIAL
  if (hasAdmitted) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans relative overflow-hidden">
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-emerald-600/15 blur-[140px] rounded-full pointer-events-none"></div>

        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-5 relative z-10 backdrop-blur-md animate-in fade-in zoom-in duration-200">
          <div className="inline-flex p-4 bg-emerald-500/10 rounded-3xl border border-emerald-500/20 text-emerald-400">
            <CheckCircle2 size={48} />
          </div>

          <div className="space-y-1">
            <span className={`text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full border inline-block mb-1 ${
              isOfflineSubmitted 
                ? 'text-amber-300 bg-amber-500/15 border-amber-500/30' 
                : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
            }`}>
              {isOfflineSubmitted ? '📡 Gravado na Memória do Aparelho (Offline)' : 'Conformidade NR Auditada'}
            </span>
            <h2 className="text-xl sm:text-2xl font-black text-white">
              {isOfflineSubmitted ? 'Presença Gravada no Aparelho!' : 'Presença Confirmada!'}
            </h2>
            <p className="text-xs text-slate-300">
              Obrigado, <strong className="text-white">{name}</strong>. {requireSelfie ? 'Sua assinatura e foto facial foram salvas para o DDS de hoje.' : 'Sua assinatura foi salva para o DDS de hoje.'}
            </p>
          </div>

          {isOfflineSubmitted && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-[11px] text-amber-200 text-left space-y-1">
              <p className="font-bold flex items-center gap-1.5 text-amber-300">
                <span>⚡ Modo Campo Ativo:</span>
              </p>
              <p className="text-amber-200/90 leading-relaxed">
                Os dados e fotos estão armazenados com segurança na memória deste dispositivo. Assim que você reconectar ao Wi-Fi ou 4G, a sincronização com o banco de dados ocorrerá automaticamente.
              </p>
            </div>
          )}

          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 text-left text-xs space-y-2 text-slate-300 max-w-full overflow-hidden">
            <p className="break-words">Tema: <strong className="text-white break-words">{topic}</strong></p>
            {farm && <p className="break-words">Local: <strong className="text-white break-words">{farm}</strong></p>}
            {objective && <p className="break-words">Objetivo: <strong className="text-emerald-400 break-words">{objective}</strong></p>}
            {programmaticContent && <p className="break-words whitespace-pre-line">Conteúdo: <strong className="text-teal-300 break-words">{programmaticContent}</strong></p>}
            <p>Horário do Registro: <strong className="text-emerald-400">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</strong></p>
            <p>Status: <strong className={isOfflineSubmitted ? "text-amber-400" : "text-emerald-400"}>
              {isOfflineSubmitted ? "⏳ Salvo Localmente (Aguardando Sinal)" : "✅ 100% Válido para Auditoria"}
            </strong></p>
          </div>

          {surveyResult && (
            <div className={`rounded-2xl border p-4 text-left space-y-1 ${surveyResult.recallCorrect ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-amber-500/30 bg-amber-500/10'}`}>
              <p className={`text-sm font-black ${surveyResult.recallCorrect ? 'text-emerald-300' : 'text-amber-300'}`}>
                {surveyResult.recallCorrect ? 'Pesquisa enviada. Você lembrou do tema anterior!' : 'Pesquisa enviada.'}
              </p>
              <p className="text-xs text-slate-300">O tema do seu DDS anterior foi: <strong className="text-white">{surveyResult.previousTopic}</strong>.</p>
            </div>
          )}

          {replicatedTitles.length > 0 && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-left space-y-1.5">
              <p className="text-sm font-black text-emerald-300">{isOfflineSubmitted
                  ? (replicatedTitles.length === 1 ? 'Também vai para a lista do comunicado' : 'Também vai para a lista dos comunicados')
                  : (replicatedTitles.length === 1 ? 'Assinatura também registrada no comunicado' : 'Assinatura também registrada nos comunicados')}</p>
              {replicatedTitles.map(t => <p key={t} className="text-xs text-slate-200 flex items-start gap-1.5"><Check size={13} className="mt-0.5 shrink-0 text-emerald-400"/> <span className="break-words">{t}</span></p>)}
            </div>
          )}

          {stillPending && (
            <div role="status" className="rounded-2xl border-2 border-amber-400 bg-amber-400/10 p-4 text-left space-y-3 animate-[pulse_2.4s_ease-in-out_3]">
              <div>
                <p className="text-sm font-black text-amber-300">{stillPending.notices.length ? 'Ainda falta assinar' : 'Não esqueça do DDS de hoje!'}</p>
                <p className="text-xs text-amber-100/90">
                  {stillPending.notices.length
                    ? `Há ${stillPending.notices.length === 1 ? 'mais 1 comunicado' : `mais ${stillPending.notices.length} comunicados`}${stillPending.themes.length ? ' e o DDS disponível' : ''} para ver e assinar.`
                    : 'O comunicado foi assinado. Agora faça o DDS disponível e assine a lista de presença.'}
                </p>
              </div>
              {[...stillPending.notices.map(n => ({ ...n, label: 'Comunicado' })), ...stillPending.themes.map(t => ({ ...t, label: 'DDS disponível' }))].slice(0, 4).map(item => (
                <a key={item.id} href={item.href} className="flex items-center gap-3 rounded-xl bg-amber-400 px-3 py-3 text-slate-950 hover:bg-amber-300 min-h-[44px]">
                  <span className="flex-1 min-w-0">
                    <span className="block text-[10px] font-black uppercase tracking-wider">{item.label}</span>
                    <span className="block truncate text-sm font-extrabold">{item.title}</span>
                  </span>
                  <span className="shrink-0 text-xs font-black">{item.label === 'Comunicado' ? 'Assinar' : 'Fazer agora'} →</span>
                </a>
              ))}
            </div>
          )}

          <div className="space-y-2 pt-2">
            {weeklyQuizToken && !isOfflineSubmitted && (
              <Link href={`/questionario/${weeklyQuizToken}`} className="block">
                <span className="w-full py-3.5 bg-white hover:bg-emerald-50 text-slate-950 font-black text-sm rounded-2xl transition-colors shadow-lg flex items-center justify-center gap-2 min-h-[44px]">
                  Responder questionário do tema
                </span>
              </Link>
            )}
            {weeklySlug && (
              <Link href={`/dds/${weeklySlug}`} className="block">
                <span className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-2xl transition-colors border border-slate-700 min-h-[44px] flex items-center justify-center">
                  Voltar aos temas da semana
                </span>
              </Link>
            )}
            <button
              type="button"
              onClick={handleRegisterAnother}
              className="w-full py-3.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 text-slate-950 font-black text-xs rounded-2xl transition-all shadow-lg flex items-center justify-center gap-2 min-h-[44px]"
            >
              <RefreshCw size={15} /> Registrar Próximo Colaborador
            </button>

            <Link href="/" className="block">
              <button
                type="button"
                className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-2xl transition-colors border border-slate-700 min-h-[44px]"
              >
                Concluir e Sair
              </button>
            </Link>
          </div>

          <footer className="pt-2 text-center">
            <p className="text-[10px] text-slate-500 break-words">
              © {new Date().getFullYear()} <strong>DDS ON</strong> • Auditado por AM TST
            </p>
          </footer>
        </div>
      </main>
    );
  }

  // 5. FORMULÁRIO DE ENTRADA DO COLABORADOR PRESENCIAL
  return (
    <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center py-6 px-3 sm:px-6 font-sans relative overflow-x-hidden max-w-full">
      
      {noticeAlert && !hasAdmitted && (
        <div aria-hidden className={`notice-frame ${noticeAlert === 'URGENTE' ? 'notice-frame-urgent' : noticeAlert === 'TREINAMENTO' ? 'notice-frame-treino' : 'notice-frame-aviso'}`}/>
      )}

      {/* Luz de fundo */}
      <div className="absolute top-10 left-1/2 -translate-x-1/2 w-96 h-96 bg-emerald-600/15 blur-[130px] rounded-full pointer-events-none"></div>

      {/* Topo com Identificação do DDS ON Presencial */}
      <div className="w-full max-w-md flex items-center justify-between py-2 mb-3 relative z-10">
        <DdsLogo size="sm" showSubtitle={true} />
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2.5 py-1 rounded-full inline-flex items-center gap-1">
            <QrCode size={12} /> Presencial
          </span>
          {classification && (
            <span className={`text-[10px] font-black uppercase tracking-widest px-2 py-1 rounded-full border ${
              classification === 'Treinamento'
                ? 'bg-blue-500/15 text-blue-400 border-blue-500/30'
                : classification === 'Campanha'
                ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                : classification === 'Comunicado'
                ? 'bg-red-500/15 text-red-300 border-red-500/30'
                : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
            }`}>
              {classification}
            </span>
          )}
        </div>
      </div>

      {/* Badge de Conexão e Fila de Presenças Offline */}
      <div className="w-full max-w-md mb-3 relative z-10">
        <OfflineSyncBadge meetingId={meetingId} />
      </div>

      <header className="w-full max-w-md bg-gradient-to-r from-emerald-600 to-teal-600 text-slate-950 p-4 sm:p-5 rounded-3xl shadow-2xl mb-5 text-center relative z-10 border border-emerald-400/30 overflow-hidden">
        <h1 className="text-base sm:text-xl font-black mt-1 tracking-tight text-white leading-snug break-words">{topic}</h1>
        {farm && (
          <p className="text-xs text-slate-950 font-bold mt-1 flex items-center justify-center gap-1 break-words">
            <Building2 size={13} className="shrink-0" /> <span className="break-words">{farm}</span>
          </p>
        )}
        {objective && (
          <p className="text-xs text-white/95 font-medium mt-2 bg-black/20 px-3 py-1.5 rounded-xl border border-white/10 text-center break-words">
            🎯 <strong>Objetivo:</strong> {objective}
          </p>
        )}
        {programmaticContent && (
          <p className="text-xs text-teal-200/95 font-medium mt-1.5 bg-black/20 px-3 py-1.5 rounded-xl border border-white/10 text-center whitespace-pre-line break-words">
            📚 <strong>Conteúdo Programático:</strong>
{programmaticContent}
          </p>
        )}
      </header>

      {noticeGate && (
        <NoticeGate notices={noticeGate} backHref={weeklySlug ? `/dds/${weeklySlug}` : null}
          onDone={ack => { setAcknowledgedNotices(ack); setNoticeGate(null); window.scrollTo({ top: 0 }); }}/>
      )}

      {/* Formulário com Passos em Cards Mobile-Friendly */}
      <div className="w-full max-w-md space-y-4 pb-16 relative z-10">
        {acknowledgedNotices.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/30 text-amber-100 text-xs p-3.5 rounded-2xl space-y-1">
            <p className="font-black text-amber-300 flex items-center gap-1.5"><ShieldCheck size={15}/> Ciente {acknowledgedNotices.length === 1 ? 'do comunicado' : 'dos comunicados'}</p>
            <p>Ao assinar este DDS, sua assinatura também vai para a lista de: <strong className="text-white">{acknowledgedNotices.map(n => n.title).join(' · ')}</strong>.</p>
          </div>
        )}
        
        {/* Aviso */}
        <div className="bg-slate-900/80 border border-slate-800 text-slate-300 text-xs p-3.5 rounded-2xl flex items-center gap-3 backdrop-blur-md shadow-sm">
          <div className="p-2 bg-emerald-500/10 text-emerald-400 rounded-xl shrink-0">
            <CheckCircle2 size={18} />
          </div>
          <p className="leading-relaxed text-[11px]">
            {requireSelfie
              ? 'Preencha seus dados, tire a foto facial e assine abaixo para validar sua presença presencial.'
              : 'Preencha seus dados e assine abaixo para validar sua presença presencial.'}
          </p>
        </div>

        {/* Material de Apresentação do DDS (Slides, Cartazes e PDFs) */}
        {meeting?.attachments && meeting.attachments.length > 0 && (
          <div className="bg-slate-900/90 backdrop-blur-md p-4 sm:p-5 rounded-3xl border border-slate-800 shadow-xl">
            <AttachmentManager
              attachments={meeting.attachments}
              onChange={(updated) => {
                setMeeting((prev: any) => prev ? { ...prev, attachments: updated } : prev);
              }}
              readOnly={true}
            />
          </div>
        )}

        {/* PASSO 1: DADOS PESSOAIS */}
        <section className="bg-slate-900/90 backdrop-blur-md p-5 sm:p-6 rounded-3xl border border-slate-800 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <h2 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <User size={16} className="text-emerald-400" /> 1. Seus Dados
            </h2>
            <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md">
              Obrigatório
            </span>
          </div>

          <CollaboratorIdentityFields
            registration={registration}
            name={name}
            role={funcao}
            onRegistrationChange={handleRegistrationChange}
            onNameChange={handleNameChange}
            onRoleChange={handleFuncaoChange}
            scope={{ meetingId: meetingId && meetingId !== 'presencial' ? meetingId : null }}
            onStatusChange={setIdentityStatus}
          />
        </section>

        {/* PASSO 2: FOTO FACIAL DE PRESENÇA (só quando a empresa pede selfie) */}
        {requireSelfie && (
        <section className="bg-slate-900/90 backdrop-blur-md p-5 sm:p-6 rounded-3xl border border-slate-800 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <h2 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <Camera size={16} className="text-emerald-400" /> 2. Foto Facial de Presença
            </h2>
            {savedSelfie ? (
              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md flex items-center gap-1">
                <Check size={12} /> Concluído
              </span>
            ) : (
              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md">
                Obrigatório
              </span>
            )}
          </div>

          <SelfieCapture onConfirm={(selfie) => setSavedSelfie(selfie)} retentionHours={selfieRetentionHours} />
        </section>
        )}

        {/* PASSO 3: ASSINATURA DIGITAL TOUCH */}
        <section className="bg-slate-900/90 backdrop-blur-md p-5 sm:p-6 rounded-3xl border border-slate-800 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <h2 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <PenTool size={16} className="text-emerald-400" /> {requireSelfie ? 3 : 2}. Assinatura Digital
            </h2>
            {savedSignature ? (
              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md flex items-center gap-1">
                <Check size={12} /> Concluído
              </span>
            ) : (
              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md">
                Obrigatório
              </span>
            )}
          </div>

          <SignaturePad onConfirm={(sig) => setSavedSignature(sig)} />
        </section>

        {/* PESQUISA DE FIXAÇÃO (ativa nesta lista): obrigatória para concluir a presença */}
        {pendingSurvey && (
        <section ref={surveyRef} className="scroll-mt-4 bg-slate-900/90 backdrop-blur-md p-5 sm:p-6 rounded-3xl border border-sky-500/40 shadow-xl">
          <FixationSurveyFields required options={pendingSurvey.options} positives={pendingSurvey.positives} value={surveyAnswers} onChange={setSurveyAnswers}/>
        </section>
        )}

        {/* AVISO DE PRIVACIDADE E CIÊNCIA DO PARTICIPANTE */}
        <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-3.5 text-[11px] text-slate-400 space-y-1.5 leading-relaxed">
          <p className="flex items-center gap-1.5 font-bold text-slate-300 text-[11px]">
            <ShieldCheck size={14} className="text-emerald-400 shrink-0" />
            Registro de Presença e Privacidade (LGPD)
          </p>
          <p>
            Seus dados (nome, cargo{requireSelfie ? ', foto simples de presença' : ''} e assinatura) são coletados para a formalização da lista de presença do DDS pelo seu empregador (Art. 7º, II da LGPD c/c NRs do MTE).{requireSelfie ? ` A foto do rosto é apagada ${selfieRetentionHours} h após o encerramento do DDS.` : ''}
          </p>
          <p className="text-[10px] text-slate-500">
            Ao confirmar, você atesta sua participação e declara ciência do{' '}
            <Link href="/privacidade" target="_blank" className="text-emerald-400 underline hover:text-emerald-300">
              Aviso de Privacidade
            </Link>{' '}
            e dos{' '}
            <Link href="/termos" target="_blank" className="text-emerald-400 underline hover:text-emerald-300">
              Termos de Uso
            </Link>.
          </p>
        </div>

        {/* BOTÃO DE CONFIRMAÇÃO */}
        <button 
          type="button"
          onClick={handleAdmit}
          disabled={isSubmitting}
          className="w-full py-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-[0.99] text-slate-950 font-black rounded-2xl flex items-center justify-center gap-2 shadow-xl shadow-emerald-950/60 text-sm transition-all min-h-[48px]"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={18} className="animate-spin" /> Gravando Presença...
            </>
          ) : (
            <>
              {pendingSurvey ? 'Enviar Pesquisa e Confirmar Presença' : 'Confirmar Presença no DDS'} <ArrowRight size={18} />
            </>
          )}
        </button>

        {/* Rodapé */}
        <footer className="pt-4 text-center space-y-1">
          <p className="text-[10px] sm:text-xs text-slate-400">
            © 2026 <strong>AM TST</strong>. Todos os direitos reservados.
          </p>
          <p className="text-[10px] sm:text-xs text-slate-400 font-medium">
            <strong>DDS ON</strong> é uma plataforma da <strong>AM TST</strong>.
          </p>
          <div className="flex items-center justify-center gap-1 text-[10px] sm:text-xs text-slate-500 pt-0.5">
            <span>Desenvolvido por</span>
            <a
              href="https://amtst.vercel.app"
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-400 hover:text-emerald-300 font-bold inline-flex items-center gap-0.5 transition-colors underline underline-offset-2"
            >
              AM TST <ExternalLink size={10} />
            </a>
          </div>
        </footer>

      </div>
    </main>
  );
}

export default function PresencialPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
        <Loader2 size={36} className="animate-spin text-emerald-500" />
      </div>
    }>
      <PresencialContent />
    </Suspense>
  );
}
