BEGIN;
ALTER TABLE payment_schedules
  ADD COLUMN IF NOT EXISTS "penaltyWaived" NUMERIC(14,2) NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedules_nonnegative_waiver' AND conrelid = 'payment_schedules'::regclass) THEN
    ALTER TABLE payment_schedules ADD CONSTRAINT schedules_nonnegative_waiver CHECK ("penaltyWaived" >= 0);
  END IF;
END $$;
COMMIT;
