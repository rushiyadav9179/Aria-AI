CREATE TABLE call_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at timestamptz,
  duration_ms bigint GENERATED ALWAYS AS
    (floor(extract(epoch FROM (ended_at - started_at)) * 1000)::bigint) STORED,
  status text NOT NULL CHECK (status IN ('idle','listening','thinking','speaking','ended','failed')),
  language text CHECK (language IN ('English','Hindi','Hinglish')),
  sentiment text,
  summary text,
  outcome text,
  latency_metrics jsonb CHECK (jsonb_typeof(latency_metrics) = 'object'),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK ((status IN ('ended','failed')) = (ended_at IS NOT NULL))
);
CREATE INDEX calls_by_start ON call_records (started_at DESC);

CREATE TABLE transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  speaker text NOT NULL CHECK (speaker IN ('customer','aria')),
  content text NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 16000),
  sequence_no integer NOT NULL CHECK (sequence_no >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (call_id, sequence_no)
);

CREATE TABLE tool_execution_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  tool_name text NOT NULL CHECK (tool_name ~ '^[a-z][a-z0-9_]{0,63}$'),
  sanitized_arguments jsonb NOT NULL CHECK (
    jsonb_typeof(sanitized_arguments) = 'object'
    AND (sanitized_arguments - 'hasOrderId' - 'hasPhoneDigits') = '{}'::jsonb
    AND jsonb_typeof(sanitized_arguments->'hasOrderId') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(sanitized_arguments->'hasPhoneDigits') IS NOT DISTINCT FROM 'boolean'
  ),
  sanitized_result jsonb NOT NULL CHECK (
    jsonb_typeof(sanitized_result) = 'object'
    AND (sanitized_result - 'verified') = '{}'::jsonb
    AND jsonb_typeof(sanitized_result->'verified') IS NOT DISTINCT FROM 'boolean'
  ),
  status text NOT NULL CHECK (status IN ('success','failure','cancelled')),
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tools_by_call ON tool_execution_logs (call_id, created_at);
REVOKE ALL ON call_records, transcripts, tool_execution_logs FROM PUBLIC;