// POST /api/ao-vivo/[code]/responder { secret, questionId, optionId } — uma resposta por pergunta.

import { NextResponse } from 'next/server';
import { liveErrorResponse, submitAnswer } from '@/lib/liveQuizServer';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: { code: string } }) {
  try {
    const body = await req.json().catch(() => ({}));
    const result = await submitAnswer(params.code, body?.secret, body?.questionId, body?.optionId);
    return NextResponse.json({ success: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = liveErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
