-- Legacy calls and session-only audits remain unchanged.
ALTER TABLE call_records
 ADD COLUMN session_id uuid UNIQUE,
 ADD COLUMN termination text,
 ADD COLUMN voice_snapshot jsonb CHECK (jsonb_typeof(voice_snapshot)='object'),
 ADD COLUMN intent text,
 ADD COLUMN analysis text CHECK (analysis IN ('pending','completed','failed')),
 ADD COLUMN truncated boolean NOT NULL DEFAULT false;
CREATE INDEX history_recent ON call_records(started_at DESC,id DESC) WHERE session_id IS NOT NULL;
ALTER TABLE transcripts ADD COLUMN interrupted boolean NOT NULL DEFAULT false;
ALTER TABLE tool_execution_logs
 ADD COLUMN verified_order text CHECK (verified_order ~ '^ORD-[0-9]{3,12}$'),
 ADD COLUMN order_status text CHECK (order_status IN ('Processing','Shipped','Delivered','Out for Delivery','Cancelled'));
