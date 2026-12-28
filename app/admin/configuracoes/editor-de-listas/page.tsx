'use client';

import React from 'react';
import AppShell from '@/components/layout/AppShell';
import AttendanceListEditor from '@/components/AttendanceListEditor';

function EditorContent() {
  return (
    <AppShell breadcrumbs={[{ label: 'Painel Geral', href: '/admin' }, { label: 'Configurações', href: '/admin/configuracoes' }, { label: 'Retificar lista de presença' }]}>
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Retificar lista de presença</h1>
          <p className="text-sm text-slate-500">Corrija uma lista já assinada. A original fica guardada e os participantes confirmam a nova versão.</p>
        </div>
        <AttendanceListEditor />
      </div>
    </AppShell>
  );
}

export default function ListEditorPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-[#F5F7FB] p-8 text-sm text-slate-600" role="status">Carregando editor...</div>}>
      <EditorContent />
    </React.Suspense>
  );
}
