-- The existing ledger and check names come from 001 and 002.
ALTER TABLE orders DROP CONSTRAINT orders_status_check,
 ADD CONSTRAINT orders_status_check CHECK (status IN ('Processing','Out for Delivery','Shipped','Delivered','Cancelled')),
 ADD COLUMN payment text CHECK (payment IN ('Prepaid','COD')),
 ADD COLUMN delivery_note text,
 ADD COLUMN assessment_fixture boolean NOT NULL DEFAULT false;
-- Unknown purchase times are not the time of importing a fixture.
ALTER TABLE orders ALTER COLUMN ordered_at DROP NOT NULL;

ALTER TABLE tool_execution_logs ALTER COLUMN call_id DROP NOT NULL,
 ADD COLUMN session_id uuid,
 ADD COLUMN correlation_id uuid UNIQUE,
 ADD COLUMN outcome text,
 ADD COLUMN error_category text,
 ADD COLUMN handoff_reason text CHECK (handoff_reason IN ('damaged','requested','uncovered')),
 ADD CONSTRAINT execution_association CHECK (call_id IS NOT NULL OR
   (session_id IS NOT NULL AND correlation_id IS NOT NULL AND outcome IS NOT NULL));
CREATE INDEX tools_by_session ON tool_execution_logs(session_id,created_at);
CREATE UNIQUE INDEX one_handoff_per_session ON tool_execution_logs(session_id)
 WHERE outcome='handoff_recorded';
