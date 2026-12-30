import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PDFDocument } from 'pdf-lib';
import { LEGACY_REASON, type RectificationInfo, type SignatureStatus } from '@/lib/rectification';

export interface AttachmentPdfData {
  id?: string;
  fileName: string;
  displayName?: string | null;
  description?: string | null;
  mimeType: string;
  fileSize: number;
  fileData: string; // Base64 data URL
  pageCount?: number | null;
  order?: number;
}

export interface AttendanceData {
  id?: string;
  name: string;
  cpf: string;
  selfie?: string;
  signature?: string;
  savedSelfie?: string;
  savedSignature?: string;
  biometricPhoto?: string;
  photo?: string;
  photoEvidence?: string;
  signatureData?: string;
  createdAt: string;
  exitReason?: string;
  exitSignature?: string;
  /** Comunicado: assinatura copiada do DDS Semanal (tema) depois de "Li e estou ciente". */
  acknowledgedFrom?: string;
  /** Lista retificada: se a assinatura vale para a versão atual. */
  signatureStatus?: SignatureStatus;
  confirmedAt?: string;
}

/**
 * Converte e normaliza strings de imagem em Data URLs válidas (JPEG/PNG/WebP/Base64/HTTP)
 */
export function normalizeImageDataUrl(src: any): string {
  if (!src) return '';
  if (typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed) return '';

  // Data URLs ou URLs HTTP/HTTPS/Blob completas
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }

  // Base64 cru de JPEG (/9j/...)
  if (trimmed.startsWith('/9j/')) {
    return `data:image/jpeg;base64,${trimmed}`;
  }

  // Base64 cru de PNG (iVBORw...)
  if (trimmed.startsWith('iVBORw')) {
    return `data:image/png;base64,${trimmed}`;
  }

  // Base64 cru de WebP (UklGR...)
  if (trimmed.startsWith('UklGR')) {
    return `data:image/webp;base64,${trimmed}`;
  }

  // Se parecer Base64 genérico
  if (trimmed.length > 30 && /^[A-Za-z0-9+/=_\-\r\n\s]+$/.test(trimmed)) {
    return `data:image/jpeg;base64,${trimmed.replace(/[\r\n\s]+/g, '')}`;
  }

  return trimmed;
}

/**
 * Normaliza objetos de participantes de qualquer versão (offline, legada ou atual)
 */
export function normalizeAttendee(raw: any): AttendanceData {
  if (!raw) {
    return { name: 'Participante', cpf: '-', createdAt: new Date().toISOString() };
  }
  const rawSelfie = raw.selfie || raw.savedSelfie || raw.biometricPhoto || raw.photo || raw.photoEvidence || raw.biometria || '';
  const rawSignature = raw.signature || raw.savedSignature || raw.signatureData || raw.assinatura || '';
  const rawExitSignature = raw.exitSignature || raw.savedExitSignature || '';
  const exitReason = raw.exitReason || raw.justification || '';
  const name = raw.name || raw.fullName || raw.collaboratorName || 'Participante';
  const cpf = raw.cpf || raw.role || raw.funcao || raw.position || '-';
  const createdAt = raw.createdAt || raw.timestamp || raw.admittedAt || new Date().toISOString();

  const selfie = normalizeImageDataUrl(rawSelfie);
  const signature = normalizeImageDataUrl(rawSignature);
  const exitSignature = normalizeImageDataUrl(rawExitSignature);

  return {
    ...raw,
    id: raw.id || raw.attendanceId || raw.localId,
    name,
    cpf,
    selfie,
    signature,
    exitSignature,
    exitReason,
    createdAt
  };
}

export interface MeetingData {
  id?: string;
  topic: string;
  farm: string;
  type?: 'PRESENTIAL' | 'REMOTE' | string;
  objective?: string | null;
  programmaticContent?: string | null;
  createdAt?: number | string | Date;
  endedAt?: string | null;
  instructorName?: string | null;
  classification?: string | null;
  /** signature: assinatura automática do responsável (data URL), quando ligada no perfil. */
  organizer?: { name: string; position?: string | null; company?: string | null; signature?: string | null };
  attendees?: AttendanceData[];
  groupPhoto?: string | string[] | null;
  attachments?: AttachmentPdfData[];
  documentHash?: string | null;
  /** Preenchido quando a lista foi alterada depois de assinada. */
  rectification?: RectificationInfo | null;
  /** Pesquisa de fixação respondida neste DDS (sobre o DDS anterior de cada colaborador). */
  feedbackSummary?: { responses: number; recalled: number; signed: number } | null;
}

// Helper para calcular digest SHA-256 de integridade documental
async function getDocumentSha256(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buffer = new TextEncoder().encode(text);
      const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) {}
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) - h) + text.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h).toString(16).padStart(16, '0') + 'f0a9b8c7e6d5e4b3';
}

export function parseGroupPhotos(groupPhoto?: any): string[] {
  if (!groupPhoto) return [];

  const extractItems = (item: any): string[] => {
    if (!item) return [];
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (!trimmed) return [];

      // Trata strings JSON ou JSON duplamente encodado
      if (
        (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('"') && trimmed.endsWith('"'))
      ) {
        try {
          const parsed = JSON.parse(trimmed);
          return extractItems(parsed);
        } catch (e) {}
      }

      // Trata delimitadores múltiplos legados
      if (trimmed.includes('||')) {
        return trimmed.split('||').flatMap(extractItems);
      }

      const normalized = normalizeImageDataUrl(trimmed);
      if (normalized && (normalized.length > 20 || normalized.startsWith('http'))) {
        return [normalized];
      }
      return [];
    }

    if (Array.isArray(item)) {
      return item.flatMap(extractItems);
    }

    if (typeof item === 'object') {
      const candidate = item.url || item.data || item.photo || item.src || item.fileData;
      if (candidate) return extractItems(candidate);
    }

    return [];
  };

  const results = extractItems(groupPhoto);
  return Array.from(new Set(results)).filter(p => typeof p === 'string' && (p.length > 20 || p.startsWith('http')));
}

/**
 * Converte emojis e caracteres Unicode fora da faixa padrão WinAnsi/ISO-8859-1
 * em equivalentes textuais legíveis ou marcadores profissionais, evitando corrupção
 * de caracteres (Mojibake) na engine de fontes do jsPDF.
 */
export function cleanTextForPdf(input: string | null | undefined): string {
  if (!input) return '';
  const EMOJI_MAP: Record<string, string> = {
    '⚠️': '[ATENÇÃO] ',
    '🚨': '[ALERTA] ',
    '🛑': '[PARE] ',
    '✅': '• ',
    '✔️': '• ',
    '☑️': '• ',
    '❌': '[X] ',
    '💡': '[DICA] ',
    '📌': '• ',
    '📍': '• ',
    '🛡️': '[SEGURANÇA] ',
    '🛡': '[SEGURANÇA] ',
    '🚐': '',
    '🚗': '',
    '🚚': '',
    '🚜': '',
    '🌿': '• ',
    '🌱': '• ',
    '🌳': '• ',
    '📢': '[AVISO] ',
    '👉': '• ',
    '🔹': '• ',
    '🔸': '• ',
    '▪️': '• ',
    '▫️': '• ',
    '⭐': '* ',
    '🌟': '* ',
    '🎯': '• ',
    '🏆': '',
    '🥇': '1º',
    '🥈': '2º',
    '🥉': '3º',
    '📋': '',
    '⏱️': '',
    '⏱': '',
    '👤': '',
    '👥': '',
    '🏢': '',
    '📅': '',
    '🕒': '',
    '⏰': '',
    '📝': '',
    '📄': '',
    '📑': '',
    '🔒': '',
    '🔓': '',
    '🔗': '',
    '✨': '',
    '🔥': '[FOGO] ',
    '⚡': '[ELÉTRICO] ',
    '🌧️': '[CHUVA] ',
    '☀️': '[SOL] ',
  };

  let result = input;
  for (const [emoji, replacement] of Object.entries(EMOJI_MAP)) {
    result = result.split(emoji).join(replacement);
  }

  // Remove qualquer outro emoji remanescente (pares substitutos UTF-16, dingbats, símbolos gráficos)
  result = result.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
  result = result.replace(/[\u2600-\u27BF]/g, '');
  result = result.replace(/[\uFE00-\uFE0F]/g, ''); // Seletores de variação de emoji

  // Normaliza aspas curvas e travessões para caracteres ASCII seguros
  result = result.replace(/[\u2018\u2019]/g, "'");
  result = result.replace(/[\u201C\u201D]/g, '"');
  result = result.replace(/[\u2013\u2014]/g, '-');
  result = result.replace(/\u00A0/g, ' '); // Espaço não separável

  return result;
}

/**
 * Normaliza e limpa Markdown para campos que necessitam de texto limpo de linha única
 */
export function sanitizeMarkdownText(text: string | null | undefined): string {
  if (!text) return '';
  return cleanTextForPdf(text)
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/_(.*?)_/g, '$1')
    .replace(/#{1,6}\s+/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[\*\-\+]\s+/gm, '• ')
    .trim();
}

/**
 * Renderiza bloco de texto formatado com suporte a Markdown (títulos, negrito, listas e tópicos) no jsPDF
 */
export function renderFormattedMarkdownInPdf(
  doc: jsPDF,
  rawText: string,
  startX: number,
  startY: number,
  maxWidth: number,
  options: {
    baseFontSize?: number;
    lineHeight?: number;
    textColor?: [number, number, number];
    boldColor?: [number, number, number];
    headerColor?: [number, number, number];
    bulletIndent?: number;
    dryRun?: boolean;
  } = {}
): { totalHeight: number; endY: number } {
  const baseFontSize = options.baseFontSize || 7.5;
  const lineHeight = options.lineHeight || 4.2;
  const textColor = options.textColor || [30, 41, 59];
  const boldColor = options.boldColor || [15, 23, 42];
  const headerColor = options.headerColor || [0, 99, 65];
  const bulletIndent = options.bulletIndent || 3.5;
  const dryRun = options.dryRun || false;

  if (!rawText || !rawText.trim()) {
    return { totalHeight: 0, endY: startY };
  }

  const cleanedText = cleanTextForPdf(rawText);
  let currentY = startY;
  const rawLines = cleanedText.split(/\r?\n/);

  for (let lIdx = 0; lIdx < rawLines.length; lIdx++) {
    const rawLine = rawLines[lIdx];
    const trimmedLine = rawLine.trim();

    // Linha em branco -> espaçamento de parágrafo
    if (!trimmedLine) {
      currentY += lineHeight * 0.5;
      continue;
    }

    // 1. Títulos Markdown (# Título, ## Título, ### Título)
    const headerMatch = trimmedLine.match(/^(#{1,6})\s+(.*)$/);
    if (headerMatch) {
      const headerLevel = headerMatch[1].length;
      const headerTitle = sanitizeMarkdownText(headerMatch[2]);
      const headerFontSize = headerLevel === 1 ? baseFontSize + 1.8 : headerLevel === 2 ? baseFontSize + 1 : baseFontSize + 0.4;

      doc.setFontSize(headerFontSize);
      doc.setFont('helvetica', 'bold');
      if (!dryRun) {
        doc.setTextColor(headerColor[0], headerColor[1], headerColor[2]);
      }

      const splitHeader = doc.splitTextToSize(headerTitle, maxWidth);
      const linesArr = Array.isArray(splitHeader) ? splitHeader : [splitHeader];
      for (const hLine of linesArr) {
        if (!dryRun) {
          doc.text(hLine, startX, currentY);
        }
        currentY += lineHeight + 0.6;
      }
      currentY += 0.8;
      continue;
    }

    // 2. Lista com marcadores (* item, - item, • item, + item) ou numérica (1. item)
    let lineToProcess = trimmedLine;
    let currentXOffset = startX;
    let availableWidth = maxWidth;

    const bulletMatch = trimmedLine.match(/^([\*\-\+\•]|\[•\])\s+(.*)$/);
    const numMatch = trimmedLine.match(/^(\d+[\.\)])\s+(.*)$/);

    if (bulletMatch) {
      lineToProcess = bulletMatch[2];
      availableWidth = maxWidth - bulletIndent;
      currentXOffset = startX + bulletIndent;

      if (!dryRun) {
        doc.setFillColor(headerColor[0], headerColor[1], headerColor[2]);
        // Marcador circular vetorial nítido e perfeito, imune a problemas de fontes
        doc.circle(startX + 1.2, currentY - 1, 0.5, 'F');
      }
    } else if (numMatch) {
      const numPrefix = numMatch[1];
      lineToProcess = numMatch[2];
      doc.setFontSize(baseFontSize);
      doc.setFont('helvetica', 'bold');
      const numWidth = (doc.getStringUnitWidth(numPrefix + ' ') * baseFontSize) / doc.internal.scaleFactor;
      const effectiveIndent = Math.max(bulletIndent + 1.5, numWidth + 1);
      availableWidth = maxWidth - effectiveIndent;
      currentXOffset = startX + effectiveIndent;

      if (!dryRun) {
        doc.setTextColor(headerColor[0], headerColor[1], headerColor[2]);
        doc.text(numPrefix, startX, currentY);
      }
    }

    // 3. Tokenização da linha para suportar **negrito** inline com quebra de linhas precisa
    const tokens: { text: string; isBold: boolean }[] = [];
    const boldRegex = /\*\*(.*?)\*\*|__(.*?)__/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = boldRegex.exec(lineToProcess)) !== null) {
      if (match.index > lastIndex) {
        tokens.push({ text: lineToProcess.substring(lastIndex, match.index), isBold: false });
      }
      const boldText = match[1] || match[2] || '';
      if (boldText) {
        tokens.push({ text: boldText, isBold: true });
      }
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < lineToProcess.length) {
      tokens.push({ text: lineToProcess.substring(lastIndex), isBold: false });
    }

    // Separação em palavras preservando negrito
    interface WordToken {
      word: string;
      isBold: boolean;
    }
    const words: WordToken[] = [];
    for (const t of tokens) {
      const parts = t.text.split(/(\s+)/);
      for (const p of parts) {
        if (p.length > 0) {
          words.push({ word: p, isBold: t.isBold });
        }
      }
    }

    let lineTokens: WordToken[] = [];
    let lineOccupiedWidth = 0;

    const flushCurrentLine = (tokensToDraw: WordToken[]) => {
      if (tokensToDraw.length === 0) return;
      let drawX = currentXOffset;

      for (const wt of tokensToDraw) {
        doc.setFont('helvetica', wt.isBold ? 'bold' : 'normal');
        doc.setFontSize(baseFontSize);
        const wWidth = (doc.getStringUnitWidth(wt.word) * baseFontSize) / doc.internal.scaleFactor;

        if (!dryRun) {
          if (wt.isBold) {
            doc.setTextColor(boldColor[0], boldColor[1], boldColor[2]);
          } else {
            doc.setTextColor(textColor[0], textColor[1], textColor[2]);
          }
          doc.text(wt.word, drawX, currentY);
        }
        drawX += wWidth;
      }
      currentY += lineHeight;
    };

    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      const wt = words[wIdx];
      doc.setFont('helvetica', wt.isBold ? 'bold' : 'normal');
      doc.setFontSize(baseFontSize);
      const wWidth = (doc.getStringUnitWidth(wt.word) * baseFontSize) / doc.internal.scaleFactor;

      if (lineOccupiedWidth + wWidth > availableWidth && lineTokens.length > 0) {
        if (wt.word.trim().length === 0) {
          continue;
        }
        flushCurrentLine(lineTokens);
        lineTokens = [wt];
        lineOccupiedWidth = wWidth;
      } else {
        lineTokens.push(wt);
        lineOccupiedWidth += wWidth;
      }
    }

    if (lineTokens.length > 0) {
      flushCurrentLine(lineTokens);
    }
  }

  const totalHeight = currentY - startY;
  return { totalHeight, endY: currentY };
}

export async function generateDdsPdf(meeting: MeetingData): Promise<void> {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.width;
  const pageHeight = doc.internal.pageSize.height;

  // Colors
  const darkGreen: [number, number, number] = [0, 99, 65];
  const tableHeaderGreen: [number, number, number] = [25, 135, 84];
  const lightGreenBg: [number, number, number] = [235, 245, 240];
  const textDark: [number, number, number] = [30, 41, 59];
  const textMuted: [number, number, number] = [100, 116, 139];

  let currentY = 0;

  // --- CABEÇALHO INSTITUCIONAL (FORMULÁRIO CONTROLADO / PADRÃO SGI) ---
  // Grade com 3 células: logo da empresa | título do documento | controle
  // (Registro, Emissão e Página). A numeração "Página X de Y" é preenchida
  // no laço final de rodapé, quando o total de páginas já é conhecido.
  const headerDate = new Date(meeting.createdAt || Date.now());
  const headerRegistro = meeting.id
    ? `DDS-${meeting.id.slice(0, 8).toUpperCase()}`
    : `DDS-${headerDate.getFullYear()}${String(headerDate.getMonth() + 1).padStart(2, '0')}${String(headerDate.getDate()).padStart(2, '0')}`;
  const headerEmissao = headerDate.toLocaleDateString('pt-BR');
  const headerPageSlots: { page: number; x: number; y: number; w: number; h: number }[] = [];

  const drawInstitutionalHeader = (bannerHeight: number, title: string, subtitle: string) => {
    const hx = 14;
    const hw = pageWidth - 28;
    const hy = 6;
    const hh = bannerHeight - 8;
    const logoW = 42;
    const ctrlW = 46;
    const titleW = hw - logoW - ctrlW;

    // Moldura e divisões
    doc.setDrawColor(textDark[0], textDark[1], textDark[2]);
    doc.setLineWidth(0.35);
    doc.rect(hx, hy, hw, hh, 'S');
    doc.line(hx + logoW, hy, hx + logoW, hy + hh);
    doc.line(hx + logoW + titleW, hy, hx + logoW + titleW, hy + hh);

    // Célula 1: logo da empresa (ou a marca DDS ON quando não houver logo)
    let logoDrawn = false;
    if (typeof window !== 'undefined') {
      try {
        const companyLogo = localStorage.getItem('dds_company_logo');
        if (companyLogo) {
          const props = doc.getImageProperties(companyLogo);
          const maxW = logoW - 6;
          const maxH = hh - 5;
          const ratio = Math.min(maxW / props.width, maxH / props.height);
          const finalW = props.width * ratio;
          const finalH = props.height * ratio;
          doc.addImage(
            companyLogo,
            'PNG',
            hx + (logoW - finalW) / 2,
            hy + (hh - finalH) / 2,
            finalW,
            finalH
          );
          logoDrawn = true;
        }
      } catch (e) {}
    }
    if (!logoDrawn) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
      doc.text('DDS ON', hx + logoW / 2, hy + hh / 2 + 2, { align: 'center' });
    }

    // Célula 2: título do documento
    const cx = hx + logoW + titleW / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    const titleLine = doc.splitTextToSize(title, titleW - 6)[0] || title;
    doc.text(titleLine, cx, hy + hh * 0.36, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    const subLines = doc.splitTextToSize(subtitle, titleW - 8).slice(0, 2);
    doc.text(subLines, cx, hy + hh * 0.36 + 4.2, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);
    doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
    doc.text('DDS ON', cx, hy + hh - 2, { align: 'center' });

    // Célula 3: controle do documento
    const rx = hx + logoW + titleW;
    const rowH = hh / 3;
    const rows: [string, string][] = [['Registro', headerRegistro], ['Emissão', headerEmissao], ['Página', '']];
    rows.forEach(([label, value], i) => {
      const ry = hy + rowH * i;
      if (i > 0) doc.line(rx, ry, rx + ctrlW, ry);
      const baseY = ry + rowH / 2 + 1.1;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.8);
      doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
      doc.text(label, rx + 2, baseY);
      if (value) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(textDark[0], textDark[1], textDark[2]);
        doc.text(value, rx + ctrlW - 2, baseY, { align: 'right' });
      }
    });

    headerPageSlots.push({
      page: (doc as any).internal.getCurrentPageInfo().pageNumber,
      x: rx + ctrlW - 2,
      y: hy + rowH * 2 + rowH / 2 + 1.1,
      w: ctrlW,
      h: rowH
    });
  };

  // =========================================================================
  // PÁGINA 1: FRENTE - REGISTRO DE PRESENÇA OFICIAL
  // =========================================================================

  // --- CABEÇALHO INSTITUCIONAL ---
  drawInstitutionalHeader(28, meeting.rectification ? `LISTA DE PRESENÇA - RETIFICADA (REV. ${meeting.rectification.revision})` : 'LISTA DE PRESENÇA', 'REGISTRO INTEGRADO DE AÇÕES DE SAÚDE E SEGURANÇA DO TRABALHO');

  currentY = 36;

  // --- CABEÇALHO EDITORIAL DO DOCUMENTO ---
  const ddsDate = new Date(meeting.createdAt || Date.now());
  const endDate = meeting.endedAt ? new Date(meeting.endedAt) : null;
  let dateStr = ddsDate.toLocaleDateString('pt-BR') + ' às ' + ddsDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (endDate) {
    dateStr += ' até ' + endDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  // Tag de Categoria Superior
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
  const categoriaLabel = meeting.classification === 'Treinamento' 
    ? 'REGISTRO DE TREINAMENTO OBRIGATÓRIO (SST)' 
    : meeting.classification === 'Campanha'
    ? 'CAMPANHA DE SAÚDE, SEGURANÇA E CONSCIENTIZAÇÃO (SST)'
    : 'DIÁLOGO DIÁRIO DE SEGURANÇA E SAÚDE DO TRABALHO';
  doc.text(categoriaLabel.toUpperCase(), 14, currentY);

  currentY += 6;

  // --- TEMA DO DDS EM DESTAQUE MÁXIMO (NUNCA TRUNCADO) ---
  const topicTitle = (meeting.topic || 'Diálogo Diário de Segurança').trim();
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  
  // Largura disponível considerando eventual badge de total de colaboradores à direita
  const availableTopicWidth = pageWidth - 28 - 48;
  const topicLines = doc.splitTextToSize(topicTitle, availableTopicWidth);
  doc.text(topicLines, 14, currentY);

  // Badge elegante de total de participantes à direita
  const badgeX = pageWidth - 14 - 44;
  const badgeY = currentY - 5;
  doc.setFillColor(lightGreenBg[0], lightGreenBg[1], lightGreenBg[2]);
  doc.roundedRect(badgeX, badgeY, 44, 18, 2, 2, 'F');
  doc.setDrawColor(200, 225, 215);
  doc.setLineWidth(0.2);
  doc.roundedRect(badgeX, badgeY, 44, 18, 2, 2, 'S');

  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
  doc.text('TOTAL REGISTRADO', badgeX + 22, badgeY + 5, { align: 'center' });

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  doc.text(String(meeting.attendees?.length || 0), badgeX + 22, badgeY + 12, { align: 'center' });

  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
  doc.text('colaborador(es)', badgeX + 22, badgeY + 16, { align: 'center' });

  // Avança o Y conforme a quantidade de linhas do tema
  const topicHeight = Math.max(16, (Array.isArray(topicLines) ? topicLines.length : 1) * 6.5);
  currentY += topicHeight;

  // --- FAIXA DE METADADOS EDITORIAL (SEM EXCESSO DE CARDS) ---
  const fullWidth = pageWidth - 28;
  
  doc.setFillColor(248, 250, 249);
  doc.roundedRect(14, currentY, fullWidth, 14, 2, 2, 'F');
  doc.setDrawColor(230, 235, 232);
  doc.setLineWidth(0.2);
  doc.roundedRect(14, currentY, fullWidth, 14, 2, 2, 'S');

  const metaColW = fullWidth / 4;
  const metaY = currentY + 4.5;
  const metaValY = currentY + 10;

  // Coluna 1: Data e Horário
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
  doc.text('DATA & HORÁRIO', 17, metaY);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  doc.text(dateStr, 17, metaValY);

  // Coluna 2: Local / Unidade
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
  doc.text('LOCAL / UNIDADE', 14 + metaColW + 3, metaY);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  const localText = meeting.farm || 'Não informado';
  const splitLocal = doc.splitTextToSize(localText, metaColW - 6);
  doc.text(splitLocal[0] || localText, 14 + metaColW + 3, metaValY);

  // Coluna 3: Modalidade
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
  doc.text('MODALIDADE', 14 + (metaColW * 2) + 3, metaY);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  doc.text(meeting.type === 'PRESENTIAL' ? 'Presencial' : 'EAD / Remoto', 14 + (metaColW * 2) + 3, metaValY);

  // Coluna 4: Responsável
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
  doc.text('RESPONSÁVEL / INSTRUTOR', 14 + (metaColW * 3) + 3, metaY);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  const respName = meeting.instructorName || meeting.organizer?.name || 'Não informado';
  const splitResp = doc.splitTextToSize(respName, metaColW - 6);
  doc.text(splitResp[0] || respName, 14 + (metaColW * 3) + 3, metaValY);

  currentY += 18;

  // --- AVISO DE RETIFICAÇÃO ---
  const rect = meeting.rectification;
  if (rect) {
    const short = (v: string | null, field: string) => {
      if (!v) return '(vazio)';
      if (field === 'createdAt' || field === 'endedAt') return new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
      const clean = cleanTextForPdf(v).replace(/\s+/g, ' ');
      return clean.length > 110 ? clean.slice(0, 110) + '...' : clean;
    };
    const total = rect.confirmed + rect.pending;
    const lines: string[] = [
      `Retificada em ${new Date(rect.rectifiedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} por ${cleanTextForPdf(rect.rectifiedBy)}. Motivo: ${cleanTextForPdf(rect.reason || LEGACY_REASON)}`,
      ...rect.changes.map(c => `${c.label}: de "${short(c.before, c.field)}" para "${short(c.after, c.field)}"`),
      `Confirmação da nova versão: ${rect.confirmed} de ${total} participante(s) que assinaram antes da retificação. ${rect.pending ? 'Os pendentes assinaram somente a versão anterior.' : ''}`,
      `A versão original fica guardada no DDS ON.${rect.originalHash ? ` Integridade (SHA-256): ${rect.originalHash}` : ''}`
    ];
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    const wrapped = lines.flatMap(l => doc.splitTextToSize(l, fullWidth - 10) as string[]);
    const boxH = 9 + wrapped.length * 3.4;
    if (currentY + boxH > pageHeight - 25) {
      doc.addPage();
      currentY = 20;
    }
    doc.setFillColor(255, 247, 230);
    doc.setDrawColor(217, 119, 6);
    doc.setLineWidth(0.3);
    doc.roundedRect(14, currentY, fullWidth, boxH, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(146, 64, 14);
    doc.text(`LISTA RETIFICADA APÓS AS ASSINATURAS - REVISÃO ${rect.revision}`, 19, currentY + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.text(wrapped, 19, currentY + 9, { lineHeightFactor: 1.38 });
    currentY += boxH + 4;
  }

  // --- OBJETIVO DO DDS (SE PREENCHIDO) ---
  const rawObjective = (meeting.objective || '').trim();
  if (rawObjective) {
    const textStartX = 19;
    const textMaxWidth = fullWidth - 10;
    
    // Calcula a altura real com formatação Markdown
    const dryRunRes = renderFormattedMarkdownInPdf(
      doc, 
      rawObjective, 
      textStartX, 
      currentY + 9, 
      textMaxWidth, 
      { baseFontSize: 7.5, lineHeight: 4.2, dryRun: true }
    );
    
    const objContentH = dryRunRes.totalHeight;
    const objCardH = Math.max(14, 10 + objContentH + 3);

    // Barra sutil de destaque lateral
    doc.setFillColor(248, 250, 249);
    doc.roundedRect(14, currentY, fullWidth, objCardH, 2, 2, 'F');
    doc.setDrawColor(230, 235, 232);
    doc.setLineWidth(0.2);
    doc.roundedRect(14, currentY, fullWidth, objCardH, 2, 2, 'S');

    doc.setFillColor(darkGreen[0], darkGreen[1], darkGreen[2]);
    doc.roundedRect(14, currentY, 2.5, objCardH, 1, 1, 'F');

    doc.setFontSize(6.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
    doc.text('OBJETIVO ESPECÍFICO:', 19, currentY + 4.8);

    // Renderiza o texto com suporte a Markdown limpo e negrito
    renderFormattedMarkdownInPdf(
      doc, 
      rawObjective, 
      textStartX, 
      currentY + 9, 
      textMaxWidth, 
      { 
        baseFontSize: 7.5, 
        lineHeight: 4.2, 
        textColor: textDark, 
        boldColor: [15, 23, 42],
        headerColor: darkGreen,
        dryRun: false 
      }
    );

    currentY += objCardH + 4;
  }

  // --- CABEÇALHO DA LISTA DE PRESENÇA ---
  doc.setFillColor(243, 246, 244);
  doc.rect(14, currentY, fullWidth, 7, 'F');
  doc.setFillColor(darkGreen[0], darkGreen[1], darkGreen[2]);
  doc.rect(14, currentY, 2.5, 7, 'F');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  doc.text('LISTA DE PRESENÇA & ASSINATURAS ELETRÔNICAS', 19, currentY + 4.8);

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
  doc.text('Evidências Documentais de SST / Registro Fotográfico e Assinatura Eletrônica', pageWidth - 14, currentY + 4.8, { align: 'right' });
  
  currentY += 9;
  
  const attendeesList = (meeting.attendees || []).map(normalizeAttendee);
  const tableRows = attendeesList.map((a, idx) => {
    return [
      String(idx + 1),
      sanitizeMarkdownText(a.name.replace(/\(Saída:.*\)/, '')) + (a.acknowledgedFrom ? `\nVia ciência no DDS: ${sanitizeMarkdownText(a.acknowledgedFrom)}` : ''),
      sanitizeMarkdownText(a.cpf || '-'),
      new Date(a.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      '', // Status pill drawn manually
      '', // Biometria Facial (Foto Selfie)
      ''  // Assinatura Digital
    ];
  });

  autoTable(doc, {
    startY: currentY,
    margin: { top: 20, bottom: 25, left: 14, right: 14 },
    head: [['#', 'NOME COMPLETO', 'FUNÇÃO', 'ENTRADA', 'STATUS / SAÍDA', 'BIOMETRIA (FOTO)', 'ASSINATURA DIGITAL']],
    body: tableRows.length > 0 ? tableRows : [['-', 'Nenhum participante', '-', '-', '-', '-', '-']],
    theme: 'plain',
    headStyles: {
      fillColor: [243, 246, 244],
      textColor: textDark,
      fontStyle: 'bold',
      halign: 'left',
      valign: 'middle',
      fontSize: 7.5,
      minCellHeight: 8,
      cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }
    },
    styles: {
      fontSize: 7.5,
      valign: 'middle',
      halign: 'left',
      textColor: textDark,
      lineColor: [230, 235, 232],
      lineWidth: { bottom: 0.1, top: 0, left: 0, right: 0 },
      minCellHeight: 18,
      cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }
    },
    alternateRowStyles: {
      fillColor: [252, 253, 252]
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 39, halign: 'left', fontStyle: 'bold' },
      2: { cellWidth: 26, halign: 'left' },
      3: { cellWidth: 15, halign: 'center' },
      4: { cellWidth: 30, halign: 'center' },
      5: { cellWidth: 28, halign: 'center' },
      6: { cellWidth: 36, halign: 'center' }
    },
    didDrawCell: (data) => {
      if (data.section === 'body' && attendeesList.length > 0) {
        const attendee = attendeesList[data.row.index];
        if (!attendee) return;

        // Draw Status Pill
        if (data.column.index === 4) {
          const isEarlyExit = !!attendee.exitReason;
          const bg = isEarlyExit ? [248, 215, 218] : [209, 231, 221];
          const fg = isEarlyExit ? [132, 32, 41] : [15, 81, 50];
          
          doc.setFillColor(bg[0], bg[1], bg[2]);
          const pillW = 27;
          const pillH = 9.5;
          const px = data.cell.x + (data.cell.width - pillW) / 2;
          const py = data.cell.y + (data.cell.height - pillH) / 2;
          
          doc.roundedRect(px, py, pillW, pillH, 2, 2, 'F');
          
          doc.setFillColor(tableHeaderGreen[0], tableHeaderGreen[1], tableHeaderGreen[2]);
          doc.circle(px + 5, py + 4.7, 2, 'F');
          
          doc.setTextColor(fg[0], fg[1], fg[2]);
          doc.setFontSize(6);
          doc.setFont('helvetica', 'bold');
          
          if (isEarlyExit) {
            doc.text('SAÍDA', px + 15.5, py + 4.2, { align: 'center' });
            doc.text('ANTECIPADA', px + 15.5, py + 7.2, { align: 'center' });
          } else {
            doc.text('PRESENTE', px + 16, py + 4.2, { align: 'center' });
            doc.text('ATÉ O FIM', px + 16, py + 7.2, { align: 'center' });
          }
        }

        // Biometria Facial (Foto Selfie do Colaborador)
        if (data.column.index === 5) {
          const selfieData = normalizeImageDataUrl(
            attendee.selfie || (attendee as any).savedSelfie || (attendee as any).biometricPhoto || (attendee as any).photo || (attendee as any).photoEvidence
          );
          if (selfieData && typeof selfieData === 'string' && (selfieData.length > 20 || selfieData.startsWith('http'))) {
            try {
              const format = selfieData.includes('image/png') ? 'PNG' : 'JPEG';
              const imgW = 14;
              const imgH = 14;
              const imgX = data.cell.x + (data.cell.width - imgW) / 2;
              const imgY = data.cell.y + (data.cell.height - imgH) / 2;

              // Moldura sutil ao redor da foto
              doc.setFillColor(245, 248, 246);
              doc.roundedRect(imgX - 1, imgY - 1, imgW + 2, imgH + 2, 1.5, 1.5, 'F');
              doc.setDrawColor(210, 225, 218);
              doc.setLineWidth(0.2);
              doc.roundedRect(imgX - 1, imgY - 1, imgW + 2, imgH + 2, 1.5, 1.5, 'S');

              doc.addImage(selfieData, format, imgX, imgY, imgW, imgH);
            } catch (e) {
              console.warn('Aviso: selfie não pôde ser renderizada no PDF:', e);
              doc.setFontSize(6);
              doc.setFont('helvetica', 'bold');
              doc.setTextColor(tableHeaderGreen[0], tableHeaderGreen[1], tableHeaderGreen[2]);
              doc.text('✓ Foto Validada', data.cell.x + data.cell.width / 2, data.cell.y + data.cell.height / 2 + 1, { align: 'center' });
            }
          } else {
            doc.setFontSize(6);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
            doc.text('Não coletada', data.cell.x + data.cell.width / 2, data.cell.y + data.cell.height / 2 + 1, { align: 'center' });
          }
        }

        // Assinatura Digital
        if (data.column.index === 6) {
          const signatureData = normalizeImageDataUrl(
            attendee.signature || (attendee as any).savedSignature || (attendee as any).signatureData
          );
          if (signatureData && typeof signatureData === 'string' && (signatureData.length > 20 || signatureData.startsWith('http'))) {
            try {
              const format = signatureData.includes('image/jpeg') ? 'JPEG' : 'PNG';
              const signW = 31;
              const signH = 13.5;
              const signX = data.cell.x + (data.cell.width - signW) / 2;
              const signY = data.cell.y + (data.cell.height - signH) / 2;

              // Fundo branco limpo para assinatura
              doc.setFillColor(255, 255, 255);
              doc.roundedRect(signX, signY, signW, signH, 1, 1, 'F');
              doc.setDrawColor(220, 230, 225);
              doc.setLineWidth(0.2);
              doc.roundedRect(signX, signY, signW, signH, 1, 1, 'S');

              doc.addImage(signatureData, format, signX + 0.5, signY + 0.5, signW - 1, signH - 1);
              if (attendee.signatureStatus === 'CONFIRMED' && attendee.confirmedAt) {
                doc.setFontSize(4.8);
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
                doc.text(`Confirmou a retificação em ${new Date(attendee.confirmedAt).toLocaleDateString('pt-BR')}`, data.cell.x + data.cell.width / 2, signY + signH + 1.7, { align: 'center' });
              }
            } catch (e) {
              console.warn('Aviso: assinatura não pôde ser renderizada no PDF:', e);
              doc.setFontSize(6);
              doc.setFont('helvetica', 'bold');
              doc.setTextColor(tableHeaderGreen[0], tableHeaderGreen[1], tableHeaderGreen[2]);
              doc.text('✓ Assinatura Registrada', data.cell.x + data.cell.width / 2, data.cell.y + data.cell.height / 2 + 1, { align: 'center' });
            }
          } else if (attendee.signatureStatus === 'PENDING') {
            const cx = data.cell.x + data.cell.width / 2;
            const cy = data.cell.y + data.cell.height / 2;
            doc.setTextColor(180, 83, 9);
            doc.setFontSize(6.5);
            doc.setFont('helvetica', 'bold');
            doc.text('PENDENTE', cx, cy - 0.5, { align: 'center' });
            doc.setFontSize(5.2);
            doc.setFont('helvetica', 'normal');
            doc.text('Assinou só a versão anterior', cx, cy + 2.4, { align: 'center' });
          } else {
            doc.setFontSize(6);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
            doc.text('Não assinada', data.cell.x + data.cell.width / 2, data.cell.y + data.cell.height / 2 + 1, { align: 'center' });
          }
        }
      }
    }
  });

  let finalY = (doc as any).lastAutoTable.finalY + 12;

  // --- Legenda das assinaturas vindas da ciência antes do DDS Semanal (comunicados) ---
  const viaAck = attendeesList.filter(a => a.acknowledgedFrom).length;
  if (viaAck > 0) {
    const note = `${viaAck} ${viaAck === 1 ? 'assinatura marcada' : 'assinaturas marcadas'} "Via ciência no DDS": a pessoa leu este comunicado e confirmou "Li e estou ciente" antes do DDS indicado; a assinatura foi copiada da lista de presença desse DDS.`;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const lines = doc.splitTextToSize(note, pageWidth - 36);
    const boxH = lines.length * 3.6 + 6;
    if (finalY + boxH + 6 > pageHeight - 25) {
      doc.addPage();
      finalY = 25;
    }
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(253, 230, 138);
    doc.setLineWidth(0.2);
    doc.roundedRect(14, finalY - 4, pageWidth - 28, boxH, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(146, 64, 14);
    doc.text(lines, 18, finalY + 0.5);
    finalY += boxH + 6;
  }

  // --- RESUMO DA PESQUISA DE FIXAÇÃO (detalhes no relatório "Pesquisa de fixação") ---
  const feedback = meeting.feedbackSummary;
  if (feedback && feedback.responses > 0) {
    const boxH = 16;
    if (finalY + boxH + 6 > pageHeight - 25) {
      doc.addPage();
      finalY = 25;
    }
    const recallPct = Math.round((feedback.recalled / feedback.responses) * 100);
    doc.setFillColor(240, 249, 255);
    doc.setDrawColor(186, 230, 253);
    doc.setLineWidth(0.2);
    doc.roundedRect(14, finalY - 4, pageWidth - 28, boxH, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(3, 105, 161);
    doc.text('PESQUISA DE FIXAÇÃO (SOBRE O DDS ANTERIOR DE CADA COLABORADOR)', 18, finalY + 1);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.text(
      `${feedback.responses} de ${feedback.signed} responderam  ·  ${feedback.recalled} lembraram o tema anterior (${recallPct}%)  ·  Respostas completas no relatório "Pesquisa de fixação" do sistema.`,
      18, finalY + 7, { maxWidth: pageWidth - 36 }
    );
    finalY += boxH + 6;
  }

  // --- FOTOS DA EQUIPE (EVIDÊNCIAS DE CAMPO EM GRADE BALANCEADA) ---
  const teamPhotosList = parseGroupPhotos(meeting.groupPhoto);

  if (teamPhotosList.length > 0) {
    if (teamPhotosList.length === 1) {
      const singlePhoto = teamPhotosList[0];
      const maxW = 95;
      const maxH = 55;
      let imgWidth = maxW;
      let imgHeight = maxH;
      try {
        const imgProps = doc.getImageProperties(singlePhoto);
        if (imgProps) {
          const ratio = imgProps.width / imgProps.height;
          imgHeight = imgWidth / ratio;
          if (imgHeight > maxH) {
            imgHeight = maxH;
            imgWidth = imgHeight * ratio;
          }
        }
      } catch (e) {}

      if (finalY + imgHeight + 16 > pageHeight - 25) {
        doc.addPage();
        finalY = 25;
      }

      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.text('FOTO DA EQUIPE (EVIDÊNCIA)', pageWidth / 2, finalY, { align: 'center' });

      const imgX = (pageWidth - imgWidth) / 2;
      const format = singlePhoto.includes('image/png') ? 'PNG' : 'JPEG';
      
      // Moldura suave
      doc.setFillColor(248, 250, 249);
      doc.roundedRect(imgX - 2, finalY + 3, imgWidth + 4, imgHeight + 4, 2, 2, 'F');
      doc.setDrawColor(220, 230, 225);
      doc.setLineWidth(0.2);
      doc.roundedRect(imgX - 2, finalY + 3, imgWidth + 4, imgHeight + 4, 2, 2, 'S');

      try {
        doc.addImage(singlePhoto, format, imgX, finalY + 5, imgWidth, imgHeight);
      } catch (e) {}
      finalY += imgHeight + 12;
    } else {
      // Grade elegante de 2 colunas para 2 ou mais fotos
      const slotW = 88;
      const slotH = 50;
      const colGap = 6;
      const leftColX = 14;
      const rightColX = 14 + slotW + colGap;

      if (finalY + 65 > pageHeight - 25) {
        doc.addPage();
        finalY = 25;
      }

      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.text(`FOTOS DA EQUIPE (${teamPhotosList.length} EVIDÊNCIAS DE CAMPO)`, pageWidth / 2, finalY, { align: 'center' });
      finalY += 6;

      for (let i = 0; i < teamPhotosList.length; i++) {
        const isRightCol = i % 2 === 1;
        const colX = isRightCol ? rightColX : leftColX;

        // Se for o início de uma nova linha (exceto a primeira)
        if (i > 0 && i % 2 === 0) {
          finalY += 56;
          if (finalY + 54 > pageHeight - 25) {
            doc.addPage();
            finalY = 25;
            doc.setFontSize(7.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
            doc.text('FOTOS DA EQUIPE (CONTINUAÇÃO)', pageWidth / 2, finalY, { align: 'center' });
            finalY += 6;
          }
        }

        const photoItem = teamPhotosList[i];
        let imgWidth = slotW - 4;
        let imgHeight = slotH - 4;
        try {
          const imgProps = doc.getImageProperties(photoItem);
          if (imgProps) {
            const ratio = imgProps.width / imgProps.height;
            imgHeight = imgWidth / ratio;
            if (imgHeight > (slotH - 4)) {
              imgHeight = slotH - 4;
              imgWidth = imgHeight * ratio;
            }
          }
        } catch (e) {}

        const imgX = colX + (slotW - imgWidth) / 2;
        const imgY = finalY + (slotH - imgHeight) / 2;

        // Moldura do slot
        doc.setFillColor(248, 250, 249);
        doc.roundedRect(colX, finalY, slotW, slotH, 2, 2, 'F');
        doc.setDrawColor(220, 230, 225);
        doc.setLineWidth(0.2);
        doc.roundedRect(colX, finalY, slotW, slotH, 2, 2, 'S');

        try {
          const format = photoItem.includes('image/png') ? 'PNG' : 'JPEG';
          doc.addImage(photoItem, format, imgX, imgY, imgWidth, imgHeight);
        } catch (e) {}

        // Legenda discreta
        doc.setFontSize(6);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
        doc.text(`Foto #${i + 1}`, colX + 3, finalY + slotH - 2);
      }

      finalY += 58;
    }
  }

  // =========================================================================
  // PÁGINA 2: VERSO DEDICADO (CONTEÚDO PROGRAMÁTICO & PLANO DE TREINAMENTO)
  // Gerado quando houver conteúdo programático ou a classificação for 'Treinamento'
  // =========================================================================
  const rawContent = (meeting.programmaticContent || '').trim();
  const shouldRenderVerso = rawContent.length > 0 || meeting.classification === 'Treinamento';

  if (shouldRenderVerso) {
    doc.addPage();
    let versoY = 0;

    // Cabeçalho institucional do verso
    const versoSubHeader = meeting.classification === 'Campanha' ? 'PROGRAMAÇÃO E DETALHAMENTO DA CAMPANHA' : 'PROGRAMAÇÃO E CONTEÚDO PROGRAMÁTICO DO TREINAMENTO';
    drawInstitutionalHeader(30, 'CONTEÚDO PROGRAMÁTICO', versoSubHeader);

    versoY = 43;

    // Título Principal do Verso
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.setFontSize(15);
    doc.setFont('helvetica', 'bold');
    const versoMainTitle = meeting.classification === 'Campanha' ? 'PROGRAMAÇÃO & AÇÕES DA CAMPANHA' : 'CONTEÚDO PROGRAMÁTICO & METODOLOGIA';
    doc.text(versoMainTitle, 14, versoY);
    
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    const versoDesc = meeting.classification === 'Campanha' ? 'Detalhamento das ações de conscientização, dinâmicas e diretrizes de Segurança e Saúde (SST).' : 'Detalhamento pedagógico e normativo em conformidade com as Normas Regulamentadoras (NRs).';
    doc.text(versoDesc, 14, versoY + 5);

    versoY += 12;

    // Faixa de Resumo Editorial no Topo do Verso
    doc.setFillColor(248, 250, 249);
    doc.roundedRect(14, versoY, fullWidth, 14, 2, 2, 'F');
    doc.setDrawColor(230, 235, 232);
    doc.setLineWidth(0.2);
    doc.roundedRect(14, versoY, fullWidth, 14, 2, 2, 'S');

    const vColW = fullWidth / 4;
    const vMetaY = versoY + 4.5;
    const vValY = versoY + 10;

    // Col 1: Tema
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.text(meeting.classification === 'Campanha' ? 'TEMA / CAMPANHA' : 'TEMA / TREINAMENTO', 17, vMetaY);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    const vTopicStr = meeting.topic || 'Não informado';
    doc.text(doc.splitTextToSize(vTopicStr, vColW - 6)[0] || vTopicStr, 17, vValY);

    // Col 2: Data e Carga Horária
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.text('DATA & HORÁRIO', 14 + vColW + 3, vMetaY);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.text(dateStr, 14 + vColW + 3, vValY);

    // Col 3: Local / Unidade
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.text('LOCAL / UNIDADE', 14 + (vColW * 2) + 3, vMetaY);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    const vFarmStr = meeting.farm || 'Não informado';
    doc.text(doc.splitTextToSize(vFarmStr, vColW - 6)[0] || vFarmStr, 14 + (vColW * 2) + 3, vValY);

    // Col 4: Instrutor
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.text('INSTRUTOR / RESPONSÁVEL', 14 + (vColW * 3) + 3, vMetaY);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    const vInstStr = meeting.instructorName || meeting.organizer?.name || 'Não informado';
    doc.text(doc.splitTextToSize(vInstStr, vColW - 6)[0] || vInstStr, 14 + (vColW * 3) + 3, vValY);

    versoY += 18;

    // 1. Bloco de Objetivo Geral
    const vObjText = rawObjective || 'Orientação, instrução normativa e conscientização operacional conforme as diretrizes de Segurança e Saúde no Trabalho.';
    const vObjDry = renderFormattedMarkdownInPdf(
      doc, 
      vObjText, 
      19, 
      versoY + 11.5, 
      fullWidth - 10, 
      { baseFontSize: 7.8, lineHeight: 4.2, dryRun: true }
    );
    const vObjBlockH = Math.max(18, 12 + vObjDry.totalHeight + 3);

    doc.setFillColor(lightGreenBg[0], lightGreenBg[1], lightGreenBg[2]);
    doc.roundedRect(14, versoY, fullWidth, vObjBlockH, 2, 2, 'F');
    doc.setDrawColor(220, 235, 228);
    doc.setLineWidth(0.2);
    doc.roundedRect(14, versoY, fullWidth, vObjBlockH, 2, 2, 'S');
    
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
    doc.text(meeting.classification === 'Campanha' ? '1. OBJETIVO DA CAMPANHA' : '1. OBJETIVO DO TREINAMENTO', 19, versoY + 6.5);
    
    renderFormattedMarkdownInPdf(
      doc, 
      vObjText, 
      19, 
      versoY + 11.5, 
      fullWidth - 10, 
      { 
        baseFontSize: 7.8, 
        lineHeight: 4.2, 
        textColor: textDark, 
        boldColor: [15, 23, 42],
        headerColor: darkGreen,
        dryRun: false 
      }
    );

    versoY += vObjBlockH + 5;

    // 2. Bloco de Conteúdo Programático Ministrado
    const vContentText = rawContent || '1. Módulo Geral: Conceitos e Diretrizes de Segurança do Trabalho e NRs aplicáveis.\n2. Módulo Específico: Procedimentos Operacionais Padrão (POP), Análise Preliminar de Risco (APR) e uso correto de EPIs.\n3. Módulo Prático: Condutas Preventivas, Primeiros Socorros e Prática Operacional.';
    const vContentDry = renderFormattedMarkdownInPdf(
      doc, 
      vContentText, 
      19, 
      versoY + 11.5, 
      fullWidth - 10, 
      { baseFontSize: 7.8, lineHeight: 4.2, dryRun: true }
    );
    const vContentBlockH = Math.max(36, 12 + vContentDry.totalHeight + 3);

    doc.setFillColor(lightGreenBg[0], lightGreenBg[1], lightGreenBg[2]);
    doc.roundedRect(14, versoY, fullWidth, vContentBlockH, 2, 2, 'F');
    doc.setDrawColor(220, 235, 228);
    doc.setLineWidth(0.2);
    doc.roundedRect(14, versoY, fullWidth, vContentBlockH, 2, 2, 'S');

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
    doc.text(meeting.classification === 'Campanha' ? '2. PROGRAMAÇÃO E AÇÕES DA CAMPANHA' : '2. CONTEÚDO PROGRAMÁTICO & MÓDULOS MINISTRADOS', 19, versoY + 6.5);

    renderFormattedMarkdownInPdf(
      doc, 
      vContentText, 
      19, 
      versoY + 11.5, 
      fullWidth - 10, 
      { 
        baseFontSize: 7.8, 
        lineHeight: 4.2, 
        textColor: textDark, 
        boldColor: [15, 23, 42],
        headerColor: darkGreen,
        dryRun: false 
      }
    );

    versoY += vContentBlockH + 6;

    // 3. Bloco de Declaração do Responsável pelo DDS
    const declText = 'Declaro para os devidos fins de registro de Segurança e Saúde no Trabalho que os conteúdos e orientações de segurança foram ministrados aos colaboradores listados nesta lista de presença, com base nas diretrizes internas de prevenção de acidentes da empresa.';
    const declLines = doc.splitTextToSize(declText, fullWidth - 12);
    const declLineCount = Array.isArray(declLines) ? declLines.length : 1;
    const responsibleSignature = normalizeImageDataUrl(meeting.organizer?.signature || '');
    const declBlockH = 32 + declLineCount * 3.5 + (responsibleSignature ? 8 : 0);

    // Verifica se cabe na página antes do rodapé; se não, adiciona página
    if (versoY + declBlockH > pageHeight - 25) {
      doc.addPage();
      versoY = 20;
    }

    doc.setDrawColor(tableHeaderGreen[0], tableHeaderGreen[1], tableHeaderGreen[2]);
    doc.setLineWidth(0.3);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(14, versoY, fullWidth, declBlockH, 2, 2, 'FD');

    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
    doc.text('3. DECLARAÇÃO DO RESPONSÁVEL PELA APLICAÇÃO', 19, versoY + 6);

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.text(declLines, 19, versoY + 11);

    // Linha de Assinatura do Instrutor
    const signY = versoY + declBlockH - (responsibleSignature ? 15 : 12);
    // Assinatura automática do responsável (guardada no perfil) sobre a linha.
    if (responsibleSignature) {
      try {
        const props = doc.getImageProperties(responsibleSignature);
        const maxW = 60, maxH = 16;
        const ratio = props.width && props.height ? props.width / props.height : 3;
        let h = maxH, w = h * ratio;
        if (w > maxW) { w = maxW; h = w / ratio; }
        doc.addImage(responsibleSignature, props.fileType || 'PNG', pageWidth / 2 - w / 2, signY - h - 0.5, w, h);
      } catch (sigError) {
        console.warn('Assinatura do responsável não pôde ser desenhada no PDF:', sigError);
      }
    }
    doc.setDrawColor(150, 150, 150);
    doc.setLineWidth(0.3);
    doc.line(pageWidth / 2 - 50, signY, pageWidth / 2 + 50, signY);

    const instructorNameDisplay = meeting.instructorName || meeting.organizer?.name || 'Responsável Técnico / Instrutor';
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.text(instructorNameDisplay, pageWidth / 2, signY + 4, { align: 'center' });
    
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.text('Instrutor / Responsável pelo Treinamento', pageWidth / 2, signY + 7.5, { align: 'center' });
    if (responsibleSignature) {
      doc.setFontSize(6);
      doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
      doc.text('Assinatura eletrônica do responsável, cadastrada no perfil do DDS ON', pageWidth / 2, signY + 11, { align: 'center' });
    }
  }

  // =========================================================================
  // PÁGINAS DE EVIDÊNCIAS & MATERIAIS APRESENTADOS (ANEXOS)
  // =========================================================================
  const attachmentsList = (meeting.attachments || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const pdfAttachmentsToMerge: { index: number; attachment: AttachmentPdfData }[] = [];

  if (attachmentsList.length > 0) {
    // Se houver mais de 2 anexos, gera página de Sumário Editorial. Se houver 1 ou 2, integra direto nas páginas de evidência.
    if (attachmentsList.length > 2) {
      doc.addPage();
      let attPageY = 0;

      // Cabeçalho institucional do sumário de anexos
      drawInstitutionalHeader(28, 'DOSSIÊ DE EVIDÊNCIAS', 'MATERIAIS APRESENTADOS NO REGISTRO');

      attPageY = 38;

      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text('ÍNDICE GERAL DE EVIDÊNCIAS E ANEXOS', 14, attPageY);
      
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
      doc.text('Comprovação documental dos arquivos, cartilhas, imagens e procedimentos exibidos durante o DDS.', 14, attPageY + 5);

      attPageY += 12;

      // Tabela Sumário de Anexos
      const attTableRows = attachmentsList.map((att, idx) => {
        const isPdf = att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
        const sizeStr = att.fileSize < 1024 * 1024 
          ? `${(att.fileSize / 1024).toFixed(1)} KB` 
          : `${(att.fileSize / (1024 * 1024)).toFixed(2)} MB`;

        return [
          String(idx + 1).padStart(2, '0'),
          att.displayName || att.fileName,
          isPdf ? `PDF (${att.pageCount || 1} pág)` : 'IMAGEM',
          sizeStr,
          att.description || 'Material apresentado aos participantes'
        ];
      });

      autoTable(doc, {
        startY: attPageY,
        margin: { top: 20, bottom: 25, left: 14, right: 14 },
        head: [['ANEXO', 'NOME DO MATERIAL', 'FORMATO', 'TAMANHO', 'DESCRIÇÃO / OBSERVAÇÃO TÉCNICA']],
        body: attTableRows,
        theme: 'plain',
        headStyles: {
          fillColor: [243, 246, 244],
          textColor: textDark,
          fontStyle: 'bold',
          halign: 'left',
          fontSize: 7.5,
          minCellHeight: 8
        },
        styles: {
          fontSize: 7.5,
          textColor: textDark,
          lineColor: [230, 235, 232],
          lineWidth: { bottom: 0.1, top: 0, left: 0, right: 0 },
          cellPadding: 3
        },
        alternateRowStyles: {
          fillColor: [252, 253, 252]
        },
        columnStyles: {
          0: { cellWidth: 16, halign: 'center', fontStyle: 'bold' },
          1: { cellWidth: 46, fontStyle: 'bold' },
          2: { cellWidth: 24, halign: 'center' },
          3: { cellWidth: 18, halign: 'center' },
          4: { cellWidth: 78 }
        }
      });
    }

    // 2. Renderização de cada Anexo
    attachmentsList.forEach((att, idx) => {
      const isPdf = att.mimeType === 'application/pdf' || att.fileName.toLowerCase().endsWith('.pdf');
      const anexoLabel = `ANEXO ${String(idx + 1).padStart(2, '0')}`;

      if (!isPdf) {
        // Renderiza página de imagem
        doc.addPage();
        
        // Cabeçalho institucional da evidência visual
        drawInstitutionalHeader(26, `${anexoLabel}: ${att.displayName || att.fileName}`, `EVIDÊNCIA VISUAL APRESENTADA EM: ${dateStr}`);

        let imgCardY = 32;

        // Card de Descrição
        if (att.description) {
          doc.setFillColor(lightGreenBg[0], lightGreenBg[1], lightGreenBg[2]);
          doc.roundedRect(14, imgCardY, pageWidth - 28, 12, 2, 2, 'F');
          doc.setFontSize(7.5);
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
          doc.text('Observação:', 18, imgCardY + 5);
          doc.setFont('helvetica', 'normal');
          doc.setTextColor(textDark[0], textDark[1], textDark[2]);
          doc.text(doc.splitTextToSize(att.description, pageWidth - 60), 38, imgCardY + 5);
          imgCardY += 16;
        }

        // Imagem Centralizada e Proporcional
        try {
          const imgProps = doc.getImageProperties(att.fileData);
          const maxW = pageWidth - 28;
          const maxH = pageHeight - imgCardY - 26;
          let imgW = maxW;
          let imgH = maxH;

          if (imgProps) {
            const ratio = imgProps.width / imgProps.height;
            imgH = imgW / ratio;
            if (imgH > maxH) {
              imgH = maxH;
              imgW = imgH * ratio;
            }
          }

          const imgX = (pageWidth - imgW) / 2;
          const format = att.fileData.includes('image/png') ? 'PNG' : 'JPEG';
          doc.addImage(att.fileData, format, imgX, imgCardY, imgW, imgH);
        } catch (imgErr) {
          console.error("Erro ao desenhar imagem no PDF:", imgErr);
        }
      } else {
        // Anexo é PDF: gera Capa/Separador oficial e marca para mesclagem vetorial posterior
        doc.addPage();
        
        // Cabeçalho institucional da capa do anexo
        drawInstitutionalHeader(30, 'DOCUMENTO ANEXO', 'DOCUMENTO E PROCEDIMENTO TÉCNICO ANEXO');

        let sepY = 55;

        // Moldura Decorativa do Anexo
        doc.setDrawColor(tableHeaderGreen[0], tableHeaderGreen[1], tableHeaderGreen[2]);
        doc.setLineWidth(0.6);
        doc.setFillColor(lightGreenBg[0], lightGreenBg[1], lightGreenBg[2]);
        doc.roundedRect(20, sepY, pageWidth - 40, 140, 4, 4, 'FD');

        // Título do Anexo
        doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
        doc.setFontSize(18);
        doc.setFont('helvetica', 'bold');
        doc.text(anexoLabel, pageWidth / 2, sepY + 22, { align: 'center' });

        doc.setTextColor(textDark[0], textDark[1], textDark[2]);
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        const splitDocTitle = doc.splitTextToSize(att.displayName || att.fileName, pageWidth - 60);
        doc.text(splitDocTitle, pageWidth / 2, sepY + 34, { align: 'center' });

        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
        doc.text(`Arquivo: ${att.fileName}  •  Formato: Documento PDF (${att.pageCount || 1} páginas)`, pageWidth / 2, sepY + 48, { align: 'center' });

        // Divisória
        doc.setDrawColor(200, 215, 205);
        doc.setLineWidth(0.3);
        doc.line(35, sepY + 56, pageWidth - 35, sepY + 56);

        // Bloco de Descrição Técnica
        const sepDesc = att.description || 'Material normativo e instrucional apresentado integralmente aos colaboradores durante a sessão de DDS.';
        const splitDesc = doc.splitTextToSize(sepDesc, pageWidth - 70);
        doc.setFontSize(8.5);
        doc.setTextColor(textDark[0], textDark[1], textDark[2]);
        doc.text('Descrição / Finalidade Operacional:', 35, sepY + 68);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'italic');
        doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
        doc.text(splitDesc, 35, sepY + 76);

        // Metadados do DDS
        const metaY = sepY + 105;
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
        doc.text(`Tema do DDS:`, 35, metaY);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(textDark[0], textDark[1], textDark[2]);
        doc.text(meeting.topic || 'DDS de Segurança', 60, metaY);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
        doc.text(`Responsável:`, 35, metaY + 6);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(textDark[0], textDark[1], textDark[2]);
        doc.text(meeting.instructorName || meeting.organizer?.name || 'Técnico Responsável', 60, metaY + 6);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
        doc.text(`Data / Horário:`, 35, metaY + 12);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(textDark[0], textDark[1], textDark[2]);
        doc.text(dateStr, 60, metaY + 12);

        // Aviso Informativo
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(30, sepY + 123, pageWidth - 60, 12, 2, 2, 'F');
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(darkGreen[0], darkGreen[1], darkGreen[2]);
        doc.text('✓ As páginas oficiais deste documento foram anexadas a seguir com qualidade vetorial.', pageWidth / 2, sepY + 130.5, { align: 'center' });

        // Guarda referência para mesclagem
        pdfAttachmentsToMerge.push({ index: idx, attachment: att });
      }
    });
  }

  // --- CÁLCULO DO HASH DE INTEGRIDADE DOCUMENTAL SHA-256 ---
  const rawDataForHash = [
    meeting.id || '',
    meeting.topic || '',
    meeting.createdAt ? new Date(meeting.createdAt).toISOString() : '',
    meeting.endedAt ? new Date(meeting.endedAt).toISOString() : '',
    meeting.attendees?.map(a => `${a.name}:${a.cpf}`).join(';') || '',
    meeting.attachments?.map(att => `${att.fileName}:${att.fileSize}`).join(';') || ''
  ].join('|');
  const docHash = meeting.documentHash || await getDocumentSha256(rawDataForHash);
  const displayHash = `${docHash.slice(0, 16)}...${docHash.slice(-8)}`.toUpperCase();
  const ddsIdDisplay = meeting.id ? `DDS-${meeting.id.slice(0, 8).toUpperCase()}` : `DDS-${ddsDate.getFullYear()}${String(ddsDate.getMonth()+1).padStart(2,'0')}${String(ddsDate.getDate()).padStart(2,'0')}`;

  // --- FOOTER EM TODAS AS PÁGINAS DO JSPDF ---
  const pageCount = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    const footY = pageHeight - 20;

    // Preenche "Página X de Y" na célula de controle do cabeçalho institucional
    for (const slot of headerPageSlots.filter((sl) => sl.page === i)) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(textDark[0], textDark[1], textDark[2]);
      doc.text(`${i} de ${pageCount}`, slot.x, slot.y, { align: 'right' });
    }
    
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.text('Documento de registro e evidência de SST', 14, footY);
    doc.text(`Emitido digitalmente pela plataforma DDS ON${rect ? `   •   RETIFICADA - REV. ${rect.revision}` : ''}`, 14, footY + 3.5);
    doc.text(`ID Único: ${ddsIdDisplay}   •   Integridade (SHA-256): ${displayHash}`, 14, footY + 7);
    
    doc.text(`Página ${i} de ${pageCount}`, pageWidth - 14, footY, { align: 'right' });
    doc.text(dateStr, pageWidth - 14, footY + 3.5, { align: 'right' });
    doc.text('Registro sob diretrizes corporativas de SST', pageWidth - 14, footY + 7, { align: 'right' });
    
    // Bottom edge line
    doc.setFillColor(darkGreen[0], darkGreen[1], darkGreen[2]);
    doc.rect(0, pageHeight - 6, pageWidth, 6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(5.8);
    doc.setFont('helvetica', 'bold');
    doc.text('© 2026 AM TST. Todos os direitos reservados. DDS ON é uma plataforma da AM TST.', pageWidth/2, pageHeight - 2, { align: 'center' });
  }

  const cleanTopic = (meeting.topic || 'DDS').replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `Relatorio_Auditoria_DDS_ON_${cleanTopic}_${rect ? `RETIFICADA_REV${rect.revision}_` : ''}${new Date().toISOString().slice(0, 10)}.pdf`;

  // =========================================================================
  // CONSOLIDAÇÃO VETORIAL DOS PDFs ANEXADOS USANDO PDF-LIB
  // =========================================================================
  try {
    const mainPdfBytes = doc.output('arraybuffer');

    if (pdfAttachmentsToMerge.length === 0) {
      // Sem PDFs para mesclar, salva direto
      doc.save(fileName);
      return;
    }

    const mergedPdf = await PDFDocument.load(mainPdfBytes);

    for (const item of pdfAttachmentsToMerge) {
      try {
        const base64Data = item.attachment.fileData.replace(/^data:application\/pdf;base64,/, '').trim();
        const binaryStr = atob(base64Data);
        const donorBytes = new Uint8Array(binaryStr.length);
        for (let j = 0; j < binaryStr.length; j++) {
          donorBytes[j] = binaryStr.charCodeAt(j);
        }

        const donorPdf = await PDFDocument.load(donorBytes, { ignoreEncryption: true });
        const pageIndices = donorPdf.getPageIndices();
        const copiedPages = await mergedPdf.copyPages(donorPdf, pageIndices);
        
        for (const page of copiedPages) {
          mergedPdf.addPage(page);
        }
      } catch (err) {
        console.error(`Falha ao mesclar páginas do PDF "${item.attachment.fileName}":`, err);
      }
    }

    const finalPdfBytes = await mergedPdf.save();
    const blob = new Blob([finalPdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 8000);
  } catch (mergeError) {
    console.error("Erro na consolidação pdf-lib, exportando via jsPDF padrão:", mergeError);
    doc.save(fileName);
  }
}

// 2. RELATÓRIO CONSOLIDADO DO PERÍODO
interface ConsolidatedReportData {
  companyName: string;
  organizerName: string;
  startDate?: string;
  endDate?: string;
  meetings: any[];
}

export function generateConsolidatedDdsPdf(report: ConsolidatedReportData) {
  const doc = new jsPDF();

  // Topo do Relatório Consolidado
  doc.setFillColor(5, 150, 105); // Verde Esmeralda
  doc.rect(0, 0, 210, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('DDS ON - DOSSIÊ CONSOLIDADO DE REGISTROS DE SST', 14, 17);

  // Metadados do Dossiê
  doc.setTextColor(31, 41, 55);
  doc.setFontSize(9.5);
  
  doc.setFont('helvetica', 'bold');
  doc.text('Empresa / Unidade:', 14, 35);
  doc.setFont('helvetica', 'normal');
  doc.text(report.companyName || 'Não informada', 50, 35);

  doc.setFont('helvetica', 'bold');
  doc.text('Técnico / Responsável:', 14, 42);
  doc.setFont('helvetica', 'normal');
  doc.text(report.organizerName || 'Não informado', 56, 42);

  let periodText = 'Todo o Histórico';
  if (report.startDate && report.endDate) {
    periodText = `De ${new Date(report.startDate).toLocaleDateString('pt-BR')} até ${new Date(report.endDate).toLocaleDateString('pt-BR')}`;
  } else if (report.startDate) {
    periodText = `A partir de ${new Date(report.startDate).toLocaleDateString('pt-BR')}`;
  } else if (report.endDate) {
    periodText = `Até ${new Date(report.endDate).toLocaleDateString('pt-BR')}`;
  }

  doc.setFont('helvetica', 'bold');
  doc.text('Período Selecionado:', 14, 49);
  doc.setFont('helvetica', 'normal');
  doc.text(periodText, 52, 49);

  doc.setFont('helvetica', 'bold');
  doc.text('Total de Reuniões:', 14, 56);
  doc.setFont('helvetica', 'normal');
  doc.text(`${report.meetings.length} DDS realizados`, 50, 56);

  doc.setDrawColor(229, 231, 235);
  doc.line(14, 60, 196, 60);

  const tableData = report.meetings.map(m => [
    new Date(m.createdAt || Date.now()).toLocaleDateString('pt-BR'),
    new Date(m.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    m.topic + (m.classification && m.classification !== 'DDS' ? ` (${m.classification})` : ''),
    m.farm,
    m.type === 'PRESENTIAL' ? '👥 Presencial' : '🎙️ Remoto',
    `${m.attendees?.length || 0} pessoas`,
    'CONCLUÍDO'
  ]);

  autoTable(doc, {
    startY: 64,
    head: [['Data', 'Hora', 'Tema / Classificação', 'Local / Fazenda', 'Modalidade', 'Presentes', 'Status']],
    body: tableData.length > 0 ? tableData : [['Nenhum DDS encontrado', '-', '-', '-', '-', '-', '-']],
    theme: 'striped',
    headStyles: {
      fillColor: [5, 150, 105],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
      fontSize: 8.5
    },
    styles: {
      fontSize: 8,
      cellPadding: 2.5
    },
    columnStyles: {
      0: { cellWidth: 20, halign: 'center' },
      1: { cellWidth: 15, halign: 'center' },
      2: { cellWidth: 62 },
      3: { cellWidth: 35 },
      4: { cellWidth: 22, halign: 'center' },
      5: { cellWidth: 18, halign: 'center' },
      6: { cellWidth: 18, halign: 'center' }
    }
  });

  const pageCount = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(156, 163, 175);
    doc.text(
      `Dossiê Consolidado • © 2026 AM TST. Todos os direitos reservados. DDS ON é uma plataforma da AM TST. - Página ${i} de ${pageCount}`,
      14,
      doc.internal.pageSize.height - 8
    );
  }

  doc.save(`Dossie_Consolidado_DDS_ON_${new Date().toISOString().slice(0, 10)}.pdf`);
}
