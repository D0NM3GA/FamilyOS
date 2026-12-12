
-- CreateTable
CREATE TABLE "dose_undo" (
    "id" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "instanceId" TEXT,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL,
    "takenById" TEXT,
    "quantity" DOUBLE PRECISION,
    "undoneAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneById" TEXT,

    CONSTRAINT "dose_undo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dose_undo_definitionId_dueDate_idx" ON "dose_undo"("definitionId", "dueDate");

-- AddForeignKey
ALTER TABLE "dose_undo" ADD CONSTRAINT "dose_undo_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "task_definition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dose_undo" ADD CONSTRAINT "dose_undo_takenById_fkey" FOREIGN KEY ("takenById") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dose_undo" ADD CONSTRAINT "dose_undo_undoneById_fkey" FOREIGN KEY ("undoneById") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- In the change record, like every table (20261212120000_change_record).
SELECT attach_change_record('"dose_undo"');
