-- #1407 (RR-10) FR2 — the kit, hull and blades a crew joined with (the
-- presence wire shape as JSON, validated by the Worker), so the other crews
-- draw it in the race. NULL: the hashed fallback kit.
ALTER TABLE race_entries ADD COLUMN appearance TEXT;
