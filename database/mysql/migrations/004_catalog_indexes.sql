-- Idempotent catalog and schedule indexes for F03 search, F07 stats, and single-condition queries.
-- Select the target database before running this migration.

SET @has_idx_events_category = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'events' AND index_name = 'idx_events_category'
);
SET @ddl = IF(
  @has_idx_events_category = 0,
  'ALTER TABLE events ADD KEY idx_events_category (category)',
  'SELECT 1'
);
PREPARE catalog_idx_stmt FROM @ddl;
EXECUTE catalog_idx_stmt;
DEALLOCATE PREPARE catalog_idx_stmt;

SET @has_ftx_events_search = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'events' AND index_name = 'ftx_events_search'
);
SET @ddl = IF(
  @has_ftx_events_search = 0,
  'ALTER TABLE events ADD FULLTEXT KEY ftx_events_search (title, description)',
  'SELECT 1'
);
PREPARE catalog_idx_stmt FROM @ddl;
EXECUTE catalog_idx_stmt;
DEALLOCATE PREPARE catalog_idx_stmt;

SET @has_idx_showings_city_starts = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'event_showings' AND index_name = 'idx_showings_city_starts'
);
SET @ddl = IF(
  @has_idx_showings_city_starts = 0,
  'ALTER TABLE event_showings ADD KEY idx_showings_city_starts (city_code, starts_at)',
  'SELECT 1'
);
PREPARE catalog_idx_stmt FROM @ddl;
EXECUTE catalog_idx_stmt;
DEALLOCATE PREPARE catalog_idx_stmt;

SET @has_idx_showings_starts = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'event_showings' AND index_name = 'idx_showings_starts'
);
SET @ddl = IF(
  @has_idx_showings_starts = 0,
  'ALTER TABLE event_showings ADD KEY idx_showings_starts (starts_at)',
  'SELECT 1'
);
PREPARE catalog_idx_stmt FROM @ddl;
EXECUTE catalog_idx_stmt;
DEALLOCATE PREPARE catalog_idx_stmt;
