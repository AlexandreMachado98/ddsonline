// POST /api/ao-vivo/[code]/entrar { name, company } — entrada pública na sala (sem matrícula, foto ou assinatura).

import { NextResponse } from 'next/server';
import { joinSession, liveErrorResponse } from '@/lib/liveQuizServer';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: { code: string } }) {
  try {
    const body = await req.json().catch(() => ({}));
    const player = await joinSession(params.code, body?.name, body?.company);
    return NextResponse.json({ success: true, player }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = liveErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
