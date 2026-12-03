-- The AI helper beside the explanations on an exam's results: one site-wide setting an
-- administrator chooses (which AI, which model, its API key), and how many questions each
-- account has asked on a day (Korean time), for the daily limit.
CREATE TABLE ai_settings (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    enabled boolean NOT NULL DEFAULT false,
    provider text NOT NULL DEFAULT 'anthropic' CHECK (provider IN ('anthropic', 'openai', 'gemini', 'compatible')),
    model text NOT NULL DEFAULT '',
    base_url text NOT NULL DEFAULT '',
    api_key text NOT NULL DEFAULT '',
    daily_limit integer NOT NULL DEFAULT 30 CHECK (daily_limit BETWEEN 1 AND 1000),
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_usage (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day date NOT NULL,
    messages integer NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);
