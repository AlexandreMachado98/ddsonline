'use client';

import React, { useState, useEffect, useRef } from 'react';
import FixationSurveyFields, { EMPTY_SURVEY_ANSWERS, surveyAnswersComplete, type SurveyAnswers } from '@/components/FixationSurveyFields';
import { 
  Users, CheckCircle2, Sparkles, LogOut, 
  Building2, Calendar, AlertTriangle, ArrowRight, User, 
  Camera, PenTool, Radio, Check, Smartphone, Loader2, ExternalLink, RefreshCw, QrCode, ShieldCheck
} from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import SelfieCapture from '@/components/SelfieCapture';
import SignaturePad from '@/components/SignaturePad';
import DdsConferenceRoom from '@/components/DdsConferenceRoom';
import DdsLogo from '@/components/DdsLogo';
import AttachmentManager from '@/components/AttachmentManager';
import OfflineSyncBadge from '@/components/OfflineSyncBadge';
import { useToast } from '@/components/Toast';
import CollaboratorIdentityFields, { identityBlockMessage, type IdentityStatus } from '@/components/CollaboratorIdentityFields';
import { 
  saveOfflineAttendance, 
  cacheMeetingData, 
  getCachedMeetingData 
} from '@/lib/offlineStorage';

export default function MeetingRoom() {
  const params = useParams();
  const router = useRouter();
  const toast = useToast();
  const roomId = params?.id as string;

  // Estados de Dados da Reunião
  const [topic, setTopic] = useState('Diálogo Diário de Segurança');
  const [farm, setFarm] = useState('');
  const [objective, setObjective] = useState('');
  const [programmaticContent, setProgrammaticContent] = useState('');
  const [classification, setClassification] = useState('DDS');
  const [meetingStatus, setMeetingStatus] = useState<'LIVE' | 'ENDED'>('LIVE');
  const [attendanceCollectionOpen, setAttendanceCollectionOpen] = useState(false);
  const [meetingType, setMeetingType] = useState<'PRESENTIAL' | 'REMOTE'>('REMOTE');
  const [organizerInfo, setOrganizerInfo] = useState<any>(null);
  // Selfie por empresa (DDS Master): desligada = presença só com dados e assinatura.
  const [requireSelfie, setRequireSelfie] = useState(true);
  const [selfieRetentionHours, setSelfieRetentionHours] = useState(48);
  const [attachments, setAttachments] = useState<any[]>([]);
  const [isLoadingMeeting, setIsLoadingMeeting] = useState(true);
  const [meetingNotFound, setMeetingNotFound] = useState(false);

  // Estados do Formulário do Colaborador com persistência de rascunho
  const [name, setName] = useState('');
  const [funcao, setFuncao] = useState('');
  const [registration, setRegistration] = useState('');
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus>('idle');
  const [savedSelfie, setSavedSelfie] = useState<string | null>(null);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  // Pesquisa de fixação ativa: o servidor devolve as perguntas e a presença só é gravada com as respostas.
  const [pendingSurvey, setPendingSurvey] = useState<{ options: string[]; positives: string[] } | null>(null);
  const [surveyAnswers, setSurveyAnswers] = useState<SurveyAnswers>(EMPTY_SURVEY_ANSWERS);
  const surveyRef = useRef<HTMLElement | null>(null);
  const showSurvey = () => setTimeout(() => surveyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasAdmitted, setHasAdmitted] = useState(false);
  const [isOfflineSubmitted, setIsOfflineSubmitted] = useState(false);

  // Restaura rascunho de preenchimento caso o celular recarregue a aba
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('dds_participant_draft');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.name) setName(parsed.name);
        if (parsed.funcao) setFuncao(parsed.funcao);
        if (parsed.registration) setRegistration(parsed.registration);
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
    try { sessionStorage.setItem('dds_participant_draft', JSON.stringify({ name, funcao, registration: digits })); } catch {}
  };

  // Estados do Modal de Saída Antecipada
  const [showExitModal, setShowExitModal] = useState(false);
  const [exitReason, setExitReason] = useState('');
  const [exitSignature, setExitSignature] = useState<string | null>(null);
  const [isSubmittingExit, setIsSubmittingExit] = useState(false);
  const [hasExitedSuccessfully, setHasExitedSuccessfully] = useState(false);

  // 1. Polling contínuo (com suporte a Cache Offline)
  useEffect(() => {
    if (!roomId) return;
    let isMounted = true;

    const fetchMeeting = async () => {
      try {
        const res = await fetch(`/api/reuniao?id=${encodeURIComponent(roomId)}`);
        const data = await res.json();
        if (!isMounted) return;

        if (data.success && data.meeting) {
          setTopic(data.meeting.topic || 'DDS de Segurança');
          setFarm(data.meeting.farm || '');
          setObjective(data.meeting.objective || '');
          setProgrammaticContent(data.meeting.programmaticContent || '');
          setClassification(data.meeting.classification || 'DDS');
          if (data.meeting.type) setMeetingType(data.meeting.type);
          if (data.meeting.organizer) setOrganizerInfo(data.meeting.organizer);
          setRequireSelfie(data.meeting.requireSelfie !== false);
          if (typeof data.meeting.selfieRetentionHours === 'number') setSelfieRetentionHours(data.meeting.selfieRetentionHours);
          if (data.meeting.attachments) setAttachments(data.meeting.attachments);
          cacheMeetingData(data.meeting);

          setAttendanceCollectionOpen(Boolean(data.meeting.attendanceCollectionOpen));
          if (data.meeting.status === 'ENDED') {
            setMeetingStatus('ENDED');
          } else {
            setMeetingStatus('LIVE');
          }
          setMeetingNotFound(false);
        } else {
          // Fallback para cache local
          const cached = getCachedMeetingData(roomId);
          if (cached) {
            setTopic(cached.topic || 'DDS de Segurança');
            setFarm(cached.farm || '');
            setObjective(cached.objective || '');
            setProgrammaticContent(cached.programmaticContent || '');
            setClassification(cached.classification || 'DDS');
            setAttendanceCollectionOpen(Boolean(cached.attendanceCollectionOpen));
            if (cached.type) setMeetingType(cached.type);
            if (cached.organizer) setOrganizerInfo(cached.organizer);
            if (cached.attachments) setAttachments(cached.attachments);
            setMeetingStatus('LIVE');
            setMeetingNotFound(false);
          } else {
            setMeetingNotFound(true);
          }
        }
      } catch (err) {
        console.warn("Sem conexão ao buscar reunião, buscando no cache local:", err);
        const cached = getCachedMeetingData(roomId);
        if (cached && isMounted) {
          setTopic(cached.topic || 'DDS de Segurança');
          setFarm(cached.farm || '');
          setObjective(cached.objective || '');
          setProgrammaticContent(cached.programmaticContent || '');
          setClassification(cached.classification || 'DDS');
          if (cached.type) setMeetingType(cached.type);
          if (cached.organizer) setOrganizerInfo(cached.organizer);
          if (cached.attachments) setAttachments(cached.attachments);
          setMeetingStatus('LIVE');
          setMeetingNotFound(false);
        } else if (isMounted) {
          setTopic('DDS de Segurança');
          setMeetingNotFound(false);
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
  }, [roomId]);

  // Submissão de Presença pelo Colaborador (com suporte Offline-First)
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
      toast.warning('Matrícula obrigatória', 'Informe sua matrícula com 4 dígitos.');
      return;
    }

    if (requireSelfie && !savedSelfie) {
      toast.warning('Foto Facial Pendente', 'Por favor, tire sua foto facial ou selecione do aparelho.');
      return;
    }

    if (!savedSignature) {
      toast.warning('Assinatura Digital Pendente', 'Por favor, assine na tela para validar sua presença.');
      return;
    }

    if (pendingSurvey && !surveyAnswersComplete(surveyAnswers)) {
      toast.warning('Pesquisa obrigatória', 'Responda as 3 perguntas da pesquisa para concluir sua presença.');
      showSurvey();
      return;
    }

    setIsSubmitting(true);

    // Se estiver explicitamente offline
    if (typeof window !== 'undefined' && !navigator.onLine) {
      try {
        await saveOfflineAttendance({
          name: name.trim(),
          cpf: funcao.trim(),
          registration,
          visitor: identityStatus === 'visitor',
          savedSelfie: requireSelfie ? savedSelfie || '' : '',
          savedSignature,
          meetingId: roomId
        });
        setIsOfflineSubmitted(true);
        setHasAdmitted(true);
        toast.info('Modo Campo Offline', 'Presença gravada com segurança no celular. Será enviada ao reconectar.');
      } catch (err) {
        console.error('Erro ao gravar offline:', err);
        toast.error('Erro de Armazenamento', 'Não foi possível gravar na memória do aparelho.');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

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
          meetingId: roomId,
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
        setPendingSurvey(null);
        setSurveyAnswers(EMPTY_SURVEY_ANSWERS);
        setHasAdmitted(true);
        try { 
          sessionStorage.removeItem('dds_participant_draft'); 
          if (data.data?.id && data.quizProof) {
            localStorage.setItem('dds_last_attendance', JSON.stringify({
              attendanceId: data.data.id,
              quizProof: data.quizProof,
              name: name.trim(),
              meetingId: roomId
            }));
          }
        } catch {}
        toast.success('Presença Validada!', 'Sua presença foi registrada com sucesso.');
      } else {
        toast.error('Erro ao Registrar', data.error || 'Não foi possível salvar sua presença.');
      }
    } catch {
      // Fallback de resiliência: salva no dispositivo
      try {
        await saveOfflineAttendance({
          name: name.trim(),
          cpf: funcao.trim(),
          registration,
          visitor: identityStatus === 'visitor',
          savedSelfie: requireSelfie ? savedSelfie || '' : '',
          savedSignature,
          meetingId: roomId
        });
        setIsOfflineSubmitted(true);
        setHasAdmitted(true);
        try { sessionStorage.removeItem('dds_participant_draft'); } catch {}
        toast.info('Salvo no Celular', 'A internet oscilou. Os dados foram salvos com segurança no aparelho.');
      } catch {
        toast.error('Falha de Conexão', 'Verifique sua internet e tente novamente.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Confirmação de Saída Antecipada
  const handleConfirmExit = async () => {
    if (!exitReason.trim()) {
      toast.warning('Justificativa Obrigatória', 'Por favor, informe o motivo da saída.');
      return;
    }
    if (!exitSignature) {
      toast.warning('Assinatura de Saída', 'Por favor, assine para confirmar a saída.');
      return;
    }

    setIsSubmittingExit(true);

    try {
      const res = await fetch('/api/presenca/saida', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meetingId: roomId,
          name: name.trim(),
          registration,
          // Credencial gerada na assinatura deste aparelho: prova que a saída é do próprio colaborador.
          ...(() => {
            try {
              const stored = JSON.parse(localStorage.getItem('dds_last_attendance') || 'null');
              return stored && stored.meetingId === roomId ? { attendanceId: stored.attendanceId, attendanceProof: stored.quizProof } : {};
            } catch { return {}; }
          })(),
          exitReason: exitReason.trim(),
          exitSignature
        })
      });

      const data = await res.json();

      if (data.success) {
        setShowExitModal(false);
        setHasExitedSuccessfully(true);
        toast.success('Saída Registrada', 'Sua saída antecipada foi arquivada com sucesso.');
      } else {
        toast.error('Erro ao Registrar Saída', data.error || 'Tente novamente.');
      }
    } catch {
      toast.error('Erro de Rede', 'Não foi possível registrar a saída.');
    } finally {
      setIsSubmittingExit(false);
    }
  };

  // =========================================================================
  // CENÁRIO 1: LOADING SKELETON
  // =========================================================================
  if (isLoadingMeeting) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans">
        <div className="flex flex-col items-center gap-3">
          <Loader2 size={36} className="animate-spin text-emerald-500" />
          <h2 className="text-sm font-bold text-slate-300">Conectando ao DDS ON...</h2>
          <p className="text-xs text-slate-500">Buscando sala e permissões</p>
        </div>
      </main>
    );
  }

  // =========================================================================
  // CENÁRIO 2: SALA ENCERRADA PELO ORGANIZADOR (DESCONEXÃO EM TEMPO REAL)
  // =========================================================================
  if (meetingStatus === 'ENDED' && !attendanceCollectionOpen) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans relative overflow-hidden">
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-emerald-600/10 blur-[140px] rounded-full pointer-events-none"></div>

        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-4 relative z-10 backdrop-blur-md animate-in fade-in zoom-in duration-200">
          <div className="inline-flex p-3.5 bg-emerald-500/10 text-emerald-400 rounded-2xl border border-emerald-500/20">
            <CheckCircle2 size={36} />
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-white">
            DDS Encerrado pelo Organizador
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed max-w-xs mx-auto">
            Este Diálogo Diário de Segurança foi concluído pelo responsável. As presenças e fotos coletadas foram registradas na ata.
          </p>

          <Link href="/">
            <button className="w-full py-3.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 text-slate-950 font-black text-xs rounded-2xl transition-all shadow-lg min-h-[44px]">
              Voltar à Página Inicial
            </button>
          </Link>
        </div>
      </main>
    );
  }

  // =========================================================================
  // CENÁRIO 3: SALA NÃO ENCONTRADA
  // =========================================================================
  if (meetingNotFound) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans relative overflow-hidden">
        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-4 relative z-10 backdrop-blur-md">
          <div className="inline-flex p-3.5 bg-amber-500/10 text-amber-400 rounded-2xl border border-amber-500/20">
            <AlertTriangle size={32} />
          </div>
          <h1 className="text-xl font-black text-white">Sala Não Encontrada</h1>
          <p className="text-xs text-slate-400 leading-relaxed max-w-xs mx-auto">
            O link desta reunião não foi localizado. Solicite um novo link ao técnico de segurança.
          </p>
          <Link href="/">
            <button className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-2xl transition-all border border-slate-700 min-h-[44px]">
              Ir para a Página Inicial
            </button>
          </Link>
        </div>
      </main>
    );
  }

  // =========================================================================
  // CENÁRIO 4: SAÍDA JUSTIFICADA CONCLUÍDA
  // =========================================================================
  if (hasExitedSuccessfully) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-4 font-sans relative overflow-hidden">
        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-4 relative z-10">
          <div className="inline-flex p-3 bg-emerald-500/10 rounded-2xl border border-emerald-500/20 text-emerald-400">
            <CheckCircle2 size={36} />
          </div>
          <h2 className="text-xl font-black text-white">Saída Justificada com Sucesso</h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            Obrigado, <strong className="text-white">{name}</strong>. Sua saída e justificativa foram gravadas com assinatura e constarão no relatório oficial de auditoria.
          </p>
          <Link href="/">
            <button className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-2xl transition-all border border-slate-700 min-h-[44px]">
              Concluir e Fechar
            </button>
          </Link>
        </div>
      </main>
    );
  }

  // =========================================================================
  // CENÁRIO 5: PARTICIPANTE ADMITIDO (SALA AO VIVO OU CONFIRMAÇÃO PRESENCIAL)
  // =========================================================================
  if (hasAdmitted) {
    return (
      <main className="min-h-screen bg-slate-950 text-white p-3 sm:p-6 font-sans relative overflow-x-hidden">
        <div className="max-w-4xl mx-auto space-y-5">
          
          {/* Topo do DDS ON */}
          <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900/90 backdrop-blur-md p-4 sm:p-5 rounded-3xl border border-slate-800 shadow-xl">
            <div className="flex items-center gap-3">
              <DdsLogo size="sm" showSubtitle={false} />
              <div className="border-l border-slate-800 pl-3">
                <p className="text-white text-xs font-bold">{name}</p>
                <p className="text-slate-400 text-[11px]">Participante Auditado</p>
              </div>
            </div>

            <button
              onClick={() => setShowExitModal(true)}
              className="px-4 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 rounded-2xl text-xs font-bold transition-all border border-amber-500/20 flex items-center justify-center gap-1.5 self-end sm:self-auto min-h-[44px]"
            >
              <LogOut size={15} /> Justificar Saída Antecipada
            </button>
          </header>

          {meetingType === 'PRESENTIAL' ? (
            /* --- CONFIRMAÇÃO DO DDS PRESENCIAL --- */
            <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-5">
              <div className="inline-flex p-4 bg-emerald-500/10 rounded-3xl border border-emerald-500/20 text-emerald-400">
                <CheckCircle2 size={44} />
              </div>
              
              <div className="space-y-1">
                <h2 className="text-xl sm:text-2xl font-black text-white">Presença Registrada com Sucesso!</h2>
                <p className="text-xs text-emerald-400 font-bold">DDS Presencial no Canteiro / Fazenda</p>
              </div>

              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 text-left text-xs space-y-2 max-w-md mx-auto overflow-hidden">
                <p className="text-slate-400 break-words">Tema: <strong className="text-white break-words">{topic}</strong></p>
                {farm && <p className="text-slate-400 break-words">Local: <strong className="text-white break-words">{farm}</strong></p>}
                {objective && <p className="text-slate-400 break-words">Objetivo: <strong className="text-emerald-400 break-words">{objective}</strong></p>}
                {programmaticContent && <p className="text-slate-400 break-words whitespace-pre-line">Conteúdo: <strong className="text-teal-300 break-words">{programmaticContent}</strong></p>}
                <p className="text-slate-400">Data/Hora: <strong className="text-white">{new Date().toLocaleString('pt-BR')}</strong></p>
                <p className="text-slate-400">Status: <strong className="text-emerald-400">{requireSelfie ? 'Foto e Assinatura Registradas com Sucesso' : 'Assinatura Registrada com Sucesso'}</strong></p>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2 max-w-md mx-auto">
                <button
                  type="button"
                  onClick={() => {
                    setName('');
                    setFuncao('');
                    setSavedSelfie(null);
                    setSavedSignature(null);
                    setPendingSurvey(null);
                    setSurveyAnswers(EMPTY_SURVEY_ANSWERS);
                    setHasAdmitted(false);
                  }}
                  className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 text-slate-950 font-black text-xs rounded-2xl transition-all shadow-md flex items-center justify-center gap-1.5 min-h-[44px]"
                >
                  <RefreshCw size={14} /> Registrar Outro Colaborador
                </button>
              </div>
            </div>
          ) : (
            /* --- SALA DE VÍDEO DO DDS REMOTO --- */
            <div className="space-y-4">
              <DdsConferenceRoom
                roomName={roomId}
                userName={name}
                isAdmin={false}
              />
            </div>
          )}

          {/* Rodapé Oficial DDS ON */}
          <footer className="pt-4 text-center space-y-1">
            <p className="text-[10px] text-slate-500">
              © 2026 <strong>AM TST</strong>. Todos os direitos reservados.
            </p>
            <p className="text-[10px] text-slate-500 font-medium">
              <strong>DDS ON</strong> é uma plataforma da <strong>AM TST</strong>.
            </p>
          </footer>

        </div>

        {/* Modal de Saída Antecipada */}
        {showExitModal && (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 flex items-center justify-center p-4">
            <div className="bg-slate-900 text-white w-full max-w-md rounded-3xl p-6 shadow-2xl border border-slate-800 space-y-4 animate-in fade-in zoom-in duration-200">
              <div className="p-3 bg-amber-500/20 text-amber-400 rounded-2xl w-fit">
                <AlertTriangle size={24} />
              </div>
              <h3 className="text-base font-bold text-white">Registrar Saída Antecipada</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Por exigência das Normas Regulamentadoras (NRs), saídas antes do término do DDS devem ser justificadas e assinadas digitalmente.
              </p>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Motivo da Saída</label>
                  <textarea
                    rows={2}
                    value={exitReason}
                    onChange={(e) => setExitReason(e.target.value)}
                    placeholder="Ex: Chamado urgente no setor mecânico / Atendimento médico"
                    className="w-full bg-slate-950 border border-slate-800 rounded-2xl p-3 text-xs text-white placeholder-slate-600 focus:ring-2 focus:ring-amber-500 outline-none resize-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Assinatura Digital de Saída</label>
                  <SignaturePad onConfirm={(sig) => setExitSignature(sig)} />
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowExitModal(false)}
                  className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-2xl transition-colors min-h-[44px]"
                >
                  Continuar no DDS
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExit}
                  disabled={isSubmittingExit}
                  className="flex-1 py-3 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-2xl shadow-lg transition-all flex items-center justify-center gap-1.5 min-h-[44px]"
                >
                  {isSubmittingExit ? <Loader2 size={16} className="animate-spin" /> : 'Confirmar Saída'}
                </button>
              </div>

            </div>
          </div>
        )}
      </main>
    );
  }

  // =========================================================================
  // CENÁRIO 6: FORMULÁRIO DE ENTRADA DO COLABORADOR (3 PASSOS GUIADOS)
  // =========================================================================
  return (
    <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center py-6 px-3 sm:px-6 font-sans relative overflow-x-hidden max-w-full">
      
      {/* Luz de fundo decorativa */}
      <div className="absolute top-10 left-1/2 -translate-x-1/2 w-96 h-96 bg-emerald-600/15 blur-[130px] rounded-full pointer-events-none"></div>

      {/* Badge de Conexão e Fila de Presenças Offline */}
      <div className="w-full max-w-md mb-3 relative z-10">
        <OfflineSyncBadge meetingId={roomId} />
      </div>

      {/* Topo com Título do DDS ON */}
      <header className="w-full max-w-md bg-gradient-to-r from-emerald-600 to-teal-600 text-slate-950 p-4 sm:p-5 rounded-3xl shadow-2xl mb-5 text-center relative z-10 border border-emerald-400/30 overflow-hidden">
        <div className="flex items-center justify-center gap-1.5 mb-1">
          <span className="text-[10px] font-black uppercase tracking-widest bg-white/40 px-3 py-1 rounded-full inline-block">
            {meetingType === 'PRESENTIAL' ? 'Presencial' : 'Remoto / Ao Vivo'}
          </span>
          {classification && (
            <span className="text-[10px] font-black uppercase tracking-widest bg-black/30 text-white px-2.5 py-1 rounded-full inline-block border border-white/20">
              {classification}
            </span>
          )}
        </div>
        <h1 className="text-base sm:text-xl font-black mt-1 tracking-tight text-white break-words">{topic}</h1>
        {farm && (
          <p className="text-xs text-slate-900 font-bold mt-1 flex items-center justify-center gap-1 break-words">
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

      {/* Formulário com Passos em Cards Coesos */}
      <div className="w-full max-w-md space-y-4 pb-16 relative z-10">
        
        {/* Aviso de Orientação */}
        <div className="bg-slate-900/80 border border-slate-800 text-slate-300 text-xs p-3.5 rounded-2xl flex items-center gap-3 backdrop-blur-md shadow-sm">
          <div className="p-2 bg-emerald-500/10 text-emerald-400 rounded-xl shrink-0">
            <Radio size={18} className="animate-pulse" />
          </div>
          <p className="leading-relaxed text-[11px]">
            {requireSelfie
              ? 'Preencha seus dados, tire a foto facial e assine na tela para registrar sua presença no DDS.'
              : 'Preencha seus dados e assine na tela para registrar sua presença no DDS.'}
          </p>
        </div>

        {/* Material de Apresentação do DDS (Slides, Cartazes e PDFs) */}
        {attachments.length > 0 && (
          <div className="bg-slate-900/90 backdrop-blur-md p-4 sm:p-5 rounded-3xl border border-slate-800 shadow-xl">
            <AttachmentManager
              attachments={attachments}
              onChange={(updated) => setAttachments(updated)}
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
            scope={{ meetingId: roomId }}
            onStatusChange={setIdentityStatus}
          />
        </section>

        {/* PASSO 2: FOTO FACIAL DE COMPROVAÇÃO (só quando a empresa pede selfie) */}
        {requireSelfie && (
        <section className="bg-slate-900/90 backdrop-blur-md p-5 sm:p-6 rounded-3xl border border-slate-800 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <h2 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <Camera size={16} className="text-emerald-400" /> 2. Validação Facial (Foto)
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

        {/* BOTÃO DE CONFIRMAR PRESENÇA */}
        <button 
          type="button"
          onClick={handleAdmit}
          disabled={isSubmitting}
          className="w-full py-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-[0.99] text-slate-950 font-black rounded-2xl flex items-center justify-center gap-2 shadow-xl shadow-emerald-950/60 text-sm transition-all min-h-[48px]"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={18} className="animate-spin" /> Registrando Presença...
            </>
          ) : (
            <>
              {pendingSurvey ? 'Enviar Pesquisa e Confirmar Presença' : 'Confirmar Presença no DDS'} <ArrowRight size={18} />
            </>
          )}
        </button>

        {/* Rodapé Oficial DDS ON */}
        <footer className="pt-6 text-center space-y-1">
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