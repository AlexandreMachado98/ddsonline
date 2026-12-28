-- Cópia da lista antes de cada edição (a do 1º registro é a original, guardada intacta)
ALTER TABLE "MeetingEditLog" ADD COLUMN IF NOT EXISTS "snapshot" JSONB;
