-- Add onboarding_step column to track which step the user stopped at.
-- Values: 'step-1' (business identity), 'step-2' (documents), 'step-3' (complete).
-- Null means either never started or the field wasn't set yet.
--
-- The previous version of this file accidentally had the ALTER TABLE appended to
-- the trailing comment line, so the whole statement was commented out and the
-- column was never created. Keep the statement on its own line.
ALTER TABLE company ADD COLUMN IF NOT EXISTS onboarding_step text;
