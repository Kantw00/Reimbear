-- A file that waits for its removal still takes room on the disk, so it counts in the storage of its company. The size is
-- 0 where it is not known, as for the rows that are here already.
ALTER TABLE app.file_removal ADD COLUMN byte_size bigint NOT NULL DEFAULT 0 CHECK (byte_size >= 0);
