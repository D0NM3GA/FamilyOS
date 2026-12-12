-- An adult's medicine can be seen only by them and the admins (owner's call, after Phase 70).
ALTER TABLE "medication" ADD COLUMN "private" BOOLEAN NOT NULL DEFAULT false;
