'use client';

// Entrada pública do Modo Ao Vivo: o participante digita o código de 6 dígitos mostrado no telão.

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';

export default function LiveEnterCodePage() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const digits = code.replace(/\D/g, '').slice(0, 6);
  return (
    <main className="min-h-screen bg-gradient-to-b from-indigo-950 to-slate-950 text-white grid place-items-center p-6">
      <form className="w-full max-w-sm text-center space-y-5" onSubmit={e => { e.preventDefault(); if (digits.length === 6) router.push('/ao-vivo/' + digits); }}>
        <div>
          <p className="text-xs font-black uppercase tracking-[0.3em] text-amber-300">DDS ON · Ao vivo</p>
          <h1 className="mt-2 text-3xl font-black">Entrar na partida</h1>
          <p className="mt-1 text-sm text-slate-300">Digite o código que aparece no telão.</p>
        </div>
        <label className="block">
          <span className="sr-only">Código da sala</span>
          <input value={digits} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus placeholder="000000"
            className="w-full rounded-2xl bg-white text-slate-900 text-center text-4xl font-black tracking-[0.3em] py-4 outline-none focus:ring-4 focus:ring-amber-400"/>
        </label>
        <button type="submit" disabled={digits.length !== 6} className="w-full rounded-2xl bg-amber-400 disabled:opacity-40 text-slate-900 py-4 text-lg font-black inline-flex items-center justify-center gap-2">Entrar <ArrowRight size={20}/></button>
      </form>
    </main>
  );
}
