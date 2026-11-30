SET NAMES utf8mb4;

-- Run in a disposable test schema populated by seed:demo.
-- INSERT / UPDATE / DELETE are enclosed in a transaction and rolled back.
START TRANSACTION;
-- 1. INSERT: create a draft.
SET @evidence_code = CONCAT('SQL-', LEFT(UUID(), 28));
INSERT INTO events (event_code, title, category, status)
VALUES (@evidence_code, 'Minh chứng SQL', 'MUSIC', 'DRAFT');
SET @evidence_id = LAST_INSERT_ID();
SELECT 'INSERT' AS operation, id, title FROM events WHERE id = @evidence_id;
-- 2. UPDATE: change the draft title.
UPDATE events SET title = 'Minh chứng đã cập nhật' WHERE id = @evidence_id;
SELECT 'UPDATE' AS operation, id, title FROM events WHERE id = @evidence_id;
-- 3. DELETE: remove the draft (no child records).
DELETE FROM events WHERE id = @evidence_id;
SELECT 'DELETE' AS operation, COUNT(*) AS remaining FROM events WHERE id = @evidence_id;
ROLLBACK;
-- 4. Single condition.
SELECT id, event_code, title FROM events WHERE category = 'MUSIC' ORDER BY id;
-- 5. Composite condition.
SELECT id, event_code, title FROM events
WHERE category = 'MUSIC' AND status = 'PUBLISHED' ORDER BY id;
-- 6. JOIN: event / showing / ticket type.
SELECT e.event_code, s.showing_code, s.city_code, tt.type_name, tt.price_vnd, tt.capacity
FROM events e JOIN event_showings s ON s.event_id = e.id
JOIN ticket_types tt ON tt.showing_id = s.id
WHERE e.event_code = 'DEMO-V1-01' ORDER BY s.id, tt.id;
-- 7. Subquery: holds and cancelled bookings do not remove a showing from this list.
SELECT s.id, e.event_code, s.showing_code FROM event_showings s
JOIN events e ON e.id = s.event_id
WHERE e.event_code LIKE 'DEMO-V1-%'
AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.showing_id = s.id AND b.status = 'CONFIRMED')
ORDER BY s.id;
-- 8. Aggregates: expected 3 confirmed tickets, VND 500000 for the untouched demo fixture.
SELECT COALESCE(SUM(bi.quantity), 0) AS confirmed_tickets,
       COALESCE(SUM(bi.subtotal_vnd), 0) AS total_value_vnd
FROM booking_items bi JOIN bookings b ON b.id = bi.booking_id
JOIN event_showings s ON s.id = b.showing_id JOIN events e ON e.id = s.event_id
WHERE e.event_code = 'DEMO-V1-01' AND b.status = 'CONFIRMED';
