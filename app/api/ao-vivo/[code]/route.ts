// GET /api/ao-vivo/[code] — estado público da sala (telão e celulares consultam a cada 1 s).
// Fica 1 s no cache da Vercel: com 300 celulares, o banco recebe cerca de 1 consulta por segundo.
// Por isso o horário que vem aqui pode estar atrasado: o relógio do celular é acertado por /api/ao-vivo/tempo.
// O telão do apresentador acrescenta ?t=<agora> para sempre receber o estado mais novo.

import { NextResponse } from 'next/server';
import { getPublicState, liveErrorResponse } from '@/lib/liveQuizServer';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: { code: string } }) {
  try {
    const state = await getPublicState(params.code);
    return NextResponse.json({ success: true, state }, {
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=1' }
    });
  } catch (error) {
    const { status, body } = liveErrorResponse(error);
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
