// app/api/usuario/assinatura/route.ts
// Assinatura do responsável (do próprio usuário logado) para a lista de presença em PDF.
// GET → { signature: { image, autoSign, updatedAt } | null }
// PUT { image?, autoSign? } → grava ou atualiza
// DELETE → remove
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUser } from '@/lib/auth';
import { validateBase64Image } from '@/lib/fileValidation';
import { ensureUserSignatureTable, getUserSignature } from '@/lib/userSignature';

export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'no-store, max-age=0' };
const json = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: noStore });

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão expirada. Faça login novamente.', 401);
  const sig = await getUserSignature(user.id);
  return NextResponse.json({ success: true, signature: sig ? { image: sig.image, autoSign: sig.autoSign, updatedAt: sig.updatedAt } : null }, { headers: noStore });
}

export async function PUT(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão expirada. Faça login novamente.', 401);
  if (!(await ensureUserSignatureTable())) return json('Não foi possível salvar a assinatura agora. Tente de novo.', 503);
  const body = await req.json().catch(() => ({}));
  const data: { image?: string; autoSign?: boolean } = {};
  if (body.image !== undefined) {
    if (typeof body.image !== 'string' || !body.image.startsWith('data:image/')) return json('Assinatura inválida.', 400);
    const check = validateBase64Image(body.image, 500 * 1024);
    if (!check.valid) return json(check.error || 'Assinatura inválida.', 400);
    data.image = body.image;
  }
  if (body.autoSign !== undefined) data.autoSign = body.autoSign === true;
  if (!Object.keys(data).length) return json('Nada para salvar.', 400);
  const existing = await prisma.userSignature.findUnique({ where: { userId: user.id }, select: { userId: true } });
  if (!existing && !data.image) return json('Desenhe a assinatura antes de salvar.', 400);
  const sig = existing
    ? await prisma.userSignature.update({ where: { userId: user.id }, data: { ...data, updatedAt: new Date() } })
    : await prisma.userSignature.create({ data: { userId: user.id, image: data.image!, autoSign: data.autoSign ?? true } });
  return NextResponse.json({ success: true, signature: { image: sig.image, autoSign: sig.autoSign, updatedAt: sig.updatedAt } }, { headers: noStore });
}

export async function DELETE(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) return json('Sessão expirada. Faça login novamente.', 401);
  if (!(await ensureUserSignatureTable())) return json('Não foi possível remover a assinatura agora. Tente de novo.', 503);
  await prisma.userSignature.deleteMany({ where: { userId: user.id } });
  return NextResponse.json({ success: true }, { headers: noStore });
}
