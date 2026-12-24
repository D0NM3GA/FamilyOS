-- The zone an undone dose's "dueDate" is a clock time in. Null for as-needed doses (an instant) and older rows.
ALTER TABLE "dose_undo" ADD COLUMN "dueZone" TEXT;
