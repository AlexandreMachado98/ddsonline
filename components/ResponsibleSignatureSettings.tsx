'use client';

// Assinatura do responsável no perfil: desenhada uma vez (ou enviada como imagem) e
// colocada automaticamente na declaração da lista de presença em PDF.

import React, { useEffect, useRef, useState } from 'react';
import SignatureCanvas from 'react-signature-canvas';
import { Check, Loader2, PenTool, Trash2, Upload } from 'lucide-react';

type Saved = { image: string; autoSign: boolean; updatedAt: string } | null;

const API = '/api/usuario/assinatura';

async function call(method: string, body?: unknown) {
  const res = await fetch(API, {
    method, cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error || 'Não foi possível concluir.');
  return data;
}

/** Recorta o espaço vazio em volta do traço e devolve PNG. */
function trimmedPng(canvas: SignatureCanvas): string | null {
  try {
    const c = canvas.getTrimmedCanvas();
    if (c.width > 0 && c.height > 0) return c.toDataURL('image/png');
  } catch { /* usa o quadro inteiro */ }
  try { return canvas.getCanvas().toDataURL('image/png'); } catch { return null; }
}

/** Reduz imagens enviadas para no máximo 900 px de largura (PNG com fundo transparente preservado). */
function shrinkImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
      img.onload = () => {
        const scale = Math.min(1, 900 / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export default function ResponsibleSignatureSettings() {
  const [saved, setSaved] = useState<Saved>(null);
  const [loading, setLoading] = useState(true);
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const padRef = useRef<SignatureCanvas>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    call('GET').then(d => { setSaved(d.signature); setDrawing(!d.signature); }).catch(e => setMessage({ ok: false, text: e.message })).finally(() => setLoading(false));
  }, []);

  const save = async (patch: { image?: string; autoSign?: boolean }, okText: string) => {
    setBusy(true); setMessage(null);
    try {
      const d = await call('PUT', patch);
      setSaved(d.signature); setDrawing(false); setDraft(null);
      setMessage({ ok: true, text: okText });
    } catch (e: any) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!window.confirm('Remover a sua assinatura? As próximas listas em PDF voltam a sair com a linha em branco.')) return;
    setBusy(true); setMessage(null);
    try { await call('DELETE'); setSaved(null); setDrawing(true); setMessage({ ok: true, text: 'Assinatura removida.' }); }
    catch (e: any) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };

  const onFile = async (file?: File) => {
    if (!file) return;
    try { setDraft(await shrinkImage(file)); setDrawing(true); }
    catch (e: any) { setMessage({ ok: false, text: e.message }); }
    finally { if (fileRef.current) fileRef.current.value = ''; }
  };

  return (
    <section className="border-t border-slate-800/80 pt-4 space-y-3" aria-labelledby="resp-sig-title">
      <div>
        <h3 id="resp-sig-title" className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5"><PenTool size={13} className="text-emerald-400"/> Assinatura do responsável</h3>
        <p className="text-[10px] text-slate-500 mt-1">Sai automaticamente na declaração do responsável da lista de presença em PDF dos DDS que você conduz.</p>
      </div>

      {loading ? (
        <p className="text-xs text-slate-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin"/> Carregando...</p>
      ) : (
        <>
          {saved && !drawing && (
            <div className="space-y-3">
              <div className="rounded-xl bg-white p-3 flex items-center justify-center">
                <img src={saved.image} alt="Sua assinatura" className="max-h-20 max-w-full object-contain"/>
              </div>
              <label className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2.5 cursor-pointer">
                <input type="checkbox" checked={saved.autoSign} disabled={busy}
                  onChange={e => save({ autoSign: e.target.checked }, e.target.checked ? 'Assinatura automática ligada.' : 'Assinatura automática desligada.')}
                  className="mt-0.5 h-4 w-4 accent-emerald-500"/>
                <span className="text-xs text-slate-200 font-semibold">Assinar automaticamente as listas de presença
                  <span className="block text-[10px] text-slate-500 font-normal">Só vale quando o instrutor do DDS é você (ou não foi informado).</span>
                </span>
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => { setDrawing(true); setDraft(null); }} className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800 min-h-[40px]">Trocar assinatura</button>
                <button type="button" disabled={busy} onClick={remove} className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300 hover:bg-red-500/20 inline-flex items-center gap-1.5 min-h-[40px]"><Trash2 size={13}/> Remover</button>
              </div>
            </div>
          )}

          {drawing && (
            <div className="space-y-2.5">
              {draft ? (
                <div className="rounded-xl bg-white p-3 flex items-center justify-center"><img src={draft} alt="Prévia da assinatura" className="max-h-24 max-w-full object-contain"/></div>
              ) : (
                <div className="relative rounded-xl bg-white overflow-hidden touch-none">
                  <SignatureCanvas ref={padRef} penColor="#1e3a8a" onEnd={() => { if (padRef.current && !padRef.current.isEmpty()) setDraft(trimmedPng(padRef.current)); }}
                    canvasProps={{ className: 'w-full h-36 touch-none cursor-crosshair', 'aria-label': 'Área para desenhar a assinatura' } as any}/>
                  <div className="absolute bottom-5 left-6 right-6 border-b border-slate-300 pointer-events-none"/>
                  <span className="absolute top-2 left-3 text-[10px] font-semibold text-slate-400 pointer-events-none">Assine aqui com o dedo ou o mouse</span>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || !draft} onClick={() => draft && save({ image: draft, autoSign: saved?.autoSign ?? true }, 'Assinatura salva. Ela vai sair nas próximas listas em PDF.')}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-black text-white inline-flex items-center gap-1.5 disabled:opacity-40 min-h-[40px]">
                  {busy ? <Loader2 size={13} className="animate-spin"/> : <Check size={13}/>} Salvar assinatura
                </button>
                <button type="button" disabled={busy} onClick={() => { setDraft(null); padRef.current?.clear(); }} className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800 min-h-[40px]">Limpar</button>
                <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5 min-h-[40px]"><Upload size={13}/> Enviar imagem</button>
                {saved && <button type="button" disabled={busy} onClick={() => { setDrawing(false); setDraft(null); }} className="rounded-xl px-3 py-2 text-xs font-bold text-slate-400 hover:text-slate-200 min-h-[40px]">Cancelar</button>}
                <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={e => onFile(e.target.files?.[0])}/>
              </div>
            </div>
          )}
        </>
      )}

      {message && <p role="status" className={`text-[11px] font-semibold ${message.ok ? 'text-emerald-400' : 'text-rose-300'}`}>{message.text}</p>}
    </section>
  );
}
