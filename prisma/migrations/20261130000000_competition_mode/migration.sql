-- Modo da competição: GERAL (DDS + questionários + extras) ou QUIZ_PONTOS_CORRIDOS
-- (somente questionários, pontos por acerto, desempate por tempo).
ALTER TABLE "Competition" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'GERAL';
