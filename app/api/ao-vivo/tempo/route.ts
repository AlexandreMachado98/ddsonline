// GET /api/ao-vivo/tempo — horário do servidor, nunca em cache.
// O celular mede o próprio atraso de relógio com algumas chamadas e usa a de menor ida-e-volta.

import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json({ now: Date.now() }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
}
