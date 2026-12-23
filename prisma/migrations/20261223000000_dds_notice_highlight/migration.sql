-- Alerta piscante dos comunicados no link do DDS Semanal (vazio = padrão do tipo)
ALTER TABLE "DdsNotice" ADD COLUMN IF NOT EXISTS "highlight" BOOLEAN;
