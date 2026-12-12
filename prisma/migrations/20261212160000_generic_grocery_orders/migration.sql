-- The grocery store whose order emails are read is the family's own setting now (GROCERY_ORDER_*),
-- so the value names no store.
ALTER TYPE "MailRetailer" RENAME VALUE 'PUBLIX' TO 'GROCERY';
