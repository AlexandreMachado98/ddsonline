'use client';

import React from 'react';
import Link from 'next/link';
import AppShell from '@/components/layout/AppShell';
import DdsNoticesManager from '@/components/DdsNoticesManager';

function NoticesPageContent() {
  return (
    <AppShell breadcrumbs={[{ label: 'Painel Geral', href: '/admin' }, { label: 'DDS Semanal', href: '/admin/dds-semanal' }, { label: 'Comunicados' }]}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Comunicados</h1>
          <p className="text-sm text-slate-500">
            Avisos urgentes, comunicados e treinamentos que aparecem no link do <Link href="/admin/dds-semanal" className="font-semibold text-emerald-700 hover:underline">DDS Semanal</Link>, junto com o tema do dia.
            Cada comunicado tem a própria lista de assinatura e não ocupa vaga nas salas de DDS.
          </p>
        </div>
        <DdsNoticesManager />
      </div>
    </AppShell>
  );
}

export default function NoticesPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-[#F5F7FB] p-8 text-sm text-slate-600" role="status">Carregando comunicados...</div>}>
      <NoticesPageContent />
    </React.Suspense>
  );
}
