-- A company can go back to the official rate of its country from a day on. That decision has a first day like any other,
-- and no rate.
ALTER TABLE app.mileage_rate ALTER COLUMN per_km DROP NOT NULL;
