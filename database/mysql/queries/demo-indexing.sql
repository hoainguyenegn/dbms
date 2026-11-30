SET NAMES utf8mb4;

-- ============================================================================
-- Demo Topic: Indexing & Query Execution Plans (MySQL 8.0 InnoDB)
-- Safe read-only script: inspects indexes and EXPLAIN plans on current schema.
-- ============================================================================

-- 1. List B-Tree and FULLTEXT indexes across core tables.
SHOW INDEX FROM events;
SHOW INDEX FROM event_showings;
SHOW INDEX FROM bookings;

-- 2. Single-condition filter: uses idx_events_category (type = ref).
EXPLAIN
SELECT id, event_code, title
FROM events
WHERE category = 'MUSIC'
ORDER BY id;

-- 3. Composite index (status, category): uses idx_events_status_cat (type = ref).
EXPLAIN
SELECT id, event_code, title
FROM events
WHERE status = 'PUBLISHED' AND category = 'MUSIC'
ORDER BY id;

-- 4. Leftmost Prefix Rule on idx_showings_sales_window (sales_start_at, sales_end_at):
-- 4a. Filtering ONLY on trailing column sales_end_at cannot use idx_showings_sales_window.
EXPLAIN
SELECT id, showing_code, sales_end_at
FROM event_showings
WHERE sales_end_at > UTC_TIMESTAMP(3);

-- 4b. Filtering on leading column sales_start_at CAN use idx_showings_sales_window.
EXPLAIN
SELECT id, showing_code, sales_start_at
FROM event_showings
WHERE sales_start_at > UTC_TIMESTAMP(3);

-- 5. Composite index (city_code, starts_at) for F03 search + ORDER BY without filesort:
-- 5a. Compare without idx_showings_city_starts (forces Using filesort).
EXPLAIN
SELECT e.id, e.title, s.starts_at
FROM events e
JOIN event_showings s IGNORE INDEX (idx_showings_city_starts, idx_showings_starts) ON s.event_id = e.id
WHERE e.status = 'PUBLISHED'
  AND s.city_code = 'HCM'
  AND s.starts_at > UTC_TIMESTAMP(3)
ORDER BY s.starts_at;

-- 5b. With idx_showings_city_starts (type = range, no Using filesort).
EXPLAIN
SELECT e.id, e.title, s.starts_at
FROM events e
JOIN event_showings s ON s.event_id = e.id
WHERE e.status = 'PUBLISHED'
  AND s.city_code = 'HCM'
  AND s.starts_at > UTC_TIMESTAMP(3)
ORDER BY s.starts_at;

-- 6. Text search: leading-wildcard LIKE cannot use B-Tree vs FULLTEXT ftx_events_search.
EXPLAIN
SELECT id, event_code, title
FROM events
WHERE title LIKE '%nhạc%' OR description LIKE '%nhạc%';

EXPLAIN
SELECT id, event_code, title
FROM events
WHERE MATCH(title, description) AGAINST('nhạc' IN NATURAL LANGUAGE MODE);

-- 7. Subquery NOT EXISTS using idx_bookings_showing_status (F07 unbooked showings).
EXPLAIN
SELECT s.id, e.event_code, s.showing_code
FROM event_showings s
JOIN events e ON e.id = s.event_id
WHERE NOT EXISTS (
  SELECT 1 FROM bookings b
  WHERE b.showing_id = s.id AND b.status = 'CONFIRMED'
);
