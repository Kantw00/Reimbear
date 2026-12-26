-- What was reserved for the requests of a reading that no complete answer came back to. The provider may have billed
-- them, so they stay in the budget of the month, beside what the last request reserves or used.
ALTER TABLE app.reading_use ADD COLUMN unanswered_tokens integer NOT NULL DEFAULT 0 CHECK (unanswered_tokens >= 0);
GRANT UPDATE (unanswered_tokens) ON app.reading_use TO reimbear_app;
