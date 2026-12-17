-- Modo Ao Vivo (partida conduzida pelo apresentador)
CREATE TABLE IF NOT EXISTS "LiveSession" (
  "id" TEXT NOT NULL,
  "quizId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "createdById" TEXT,
  "phase" TEXT NOT NULL DEFAULT 'LOBBY',
  "questionIndex" INTEGER NOT NULL DEFAULT -1,
  "phaseStartedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "phaseEndsAt" TIMESTAMP(3),
  "questionSeconds" INTEGER NOT NULL DEFAULT 20,
  "version" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "LiveSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LiveSession_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "Quiz"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );

CREATE UNIQUE INDEX IF NOT EXISTS "LiveSession_code_key" ON "LiveSession"("code");

CREATE INDEX IF NOT EXISTS "LiveSession_quizId_idx" ON "LiveSession"("quizId");

CREATE TABLE IF NOT EXISTS "LivePlayer" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "company" TEXT NOT NULL,
  "playerKey" TEXT NOT NULL,
  "secret" TEXT NOT NULL,
  "score" INTEGER NOT NULL DEFAULT 0,
  "correctCount" INTEGER NOT NULL DEFAULT 0,
  "streak" INTEGER NOT NULL DEFAULT 0,
  "correctTimeMs" INTEGER NOT NULL DEFAULT 0,
  "removed" BOOLEAN NOT NULL DEFAULT false,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LivePlayer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LivePlayer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LiveSession"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );

CREATE UNIQUE INDEX IF NOT EXISTS "LivePlayer_sessionId_playerKey_key" ON "LivePlayer"("sessionId", "playerKey");

CREATE INDEX IF NOT EXISTS "LivePlayer_sessionId_score_idx" ON "LivePlayer"("sessionId", "score");

CREATE TABLE IF NOT EXISTS "LiveAnswer" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "playerId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "questionIndex" INTEGER NOT NULL,
  "optionId" TEXT NOT NULL,
  "correct" BOOLEAN NOT NULL,
  "elapsedMs" INTEGER NOT NULL,
  "points" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LiveAnswer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LiveAnswer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LiveSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "LiveAnswer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "LivePlayer"("id") ON DELETE CASCADE ON UPDATE CASCADE
  );

CREATE UNIQUE INDEX IF NOT EXISTS "LiveAnswer_playerId_questionId_key" ON "LiveAnswer"("playerId", "questionId");

CREATE INDEX IF NOT EXISTS "LiveAnswer_sessionId_questionIndex_idx" ON "LiveAnswer"("sessionId", "questionIndex");
