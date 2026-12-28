'use client';

import React from 'react';
import Link from 'next/link';
import { ChevronRight, FilePenLine, PenTool } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';

const tools = [
  {
    href: '/admin/configuracoes/editor-de-listas',
    icon: FilePenLine,
    title: 'Editor de listas de presença',
    text: 'Abra uma lista já preenchida e corrija o tema, o local, as datas, o objetivo, o conteúdo da apresentação e os anexos. As assinaturas ficam como estão e cada edição fica no histórico.'
  }
];

function SettingsContent() {
  return (
    <AppShell breadcrumbs={[{ label: 'Painel Geral', href: '/admin' }, { label: 'Configurações' }]}>
      <div className="max-w-4xl mx-auto space-y-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Configurações</h1>
          <p className="text-sm text-slate-500">Ferramentas de manutenção do DDS ON.</p>
        </div>
        <ul className="grid gap-3">
          {tools.map(t => (
            <li key={t.href}>
              <Link href={t.href} className="group flex items-start gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:shadow-md transition">
                <span className="shrink-0 rounded-xl bg-blue-50 p-2.5 text-blue-700"><t.icon size={22}/></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-black text-slate-900">{t.title}</span>
                  <span className="block text-sm text-slate-600 mt-0.5">{t.text}</span>
                </span>
                <ChevronRight className="shrink-0 self-center text-slate-400 group-hover:text-blue-600" size={18}/>
              </Link>
            </li>
          ))}
          <li className="flex items-start gap-4 rounded-2xl border border-slate-200 bg-white p-4">
            <span className="shrink-0 rounded-xl bg-emerald-50 p-2.5 text-emerald-700"><PenTool size={22}/></span>
            <span className="min-w-0 flex-1">
              <span className="block font-black text-slate-900">Assinatura do responsável</span>
              <span className="block text-sm text-slate-600 mt-0.5">Fica em <strong>Meu Perfil</strong> (seu nome no topo da tela): cadastre a assinatura que sai sozinha na declaração das listas em PDF.</span>
            </span>
          </li>
        </ul>
      </div>
    </AppShell>
  );
}

export default function SettingsPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-[#F5F7FB] p-8 text-sm text-slate-600" role="status">Carregando configurações...</div>}>
      <SettingsContent />
    </React.Suspense>
  );
}
