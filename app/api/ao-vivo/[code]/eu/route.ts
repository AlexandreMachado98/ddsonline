// POST /api/ao-vivo/[code]/eu { secret } — pontos, posição e resultado da pergunta do próprio participante.
// POST (e não GET) para o segredo do aparelho não aparecer em endereços nem em caches.

import { NextResponse } from 'next/server';
import { liveErrorResponse, playerStatus } from '@/lib/liveQuizServer';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: { code: string } }) {
  try {
    const body = await req.json().catch(() => ({}));
    const me = await playerStatus(params.code, body?.secret);
    return NextResponse.json({ success: true, me }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = liveErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
