
-- CreateEnum
CREATE TYPE "JarRequestKind" AS ENUM ('DELETE', 'STOP_APPROVALS');

-- AlterEnum


ALTER TYPE "JarEventKind" ADD VALUE 'APPROVAL_SET';
ALTER TYPE "JarEventKind" ADD VALUE 'APPROVAL_ASKED';
ALTER TYPE "JarEventKind" ADD VALUE 'APPROVAL_ANSWERED';

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'MONEY_APPROVAL_ASKED';

-- AlterTable
ALTER TABLE "money_jar" ADD COLUMN     "deleteNeedsApproval" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "jar_request" (
    "id" TEXT NOT NULL,
    "jarId" TEXT NOT NULL,
    "kind" "JarRequestKind" NOT NULL,
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "jar_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "jar_request_jarId_kind_key" ON "jar_request"("jarId", "kind");

-- AddForeignKey
ALTER TABLE "jar_request" ADD CONSTRAINT "jar_request_jarId_fkey" FOREIGN KEY ("jarId") REFERENCES "money_jar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jar_request" ADD CONSTRAINT "jar_request_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- In the change record, like every table (20261212120000_change_record).
SELECT attach_change_record('"jar_request"');
