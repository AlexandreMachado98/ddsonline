-- Alerta zebrado piscante nos temas do DDS Semanal
ALTER TABLE "DdsScheduleTheme" ADD COLUMN IF NOT EXISTS "highlight" BOOLEAN NOT NULL DEFAULT false;
