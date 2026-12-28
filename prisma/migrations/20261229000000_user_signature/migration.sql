-- Assinatura do responsável guardada no perfil (sai automaticamente na lista de presença em PDF)
CREATE TABLE IF NOT EXISTS "UserSignature" (
    "userId" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "autoSign" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserSignature_pkey" PRIMARY KEY ("userId")
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserSignature_userId_fkey') THEN
    ALTER TABLE "UserSignature" ADD CONSTRAINT "UserSignature_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
