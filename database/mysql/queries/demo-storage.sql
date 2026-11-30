SET NAMES utf8mb4;

-- ============================================================================
-- Demo Topic: Data Storage & Management (MySQL 8.0 InnoDB)
-- Safe to run in MySQL Workbench / CLI on a schema seeded with seed:demo.
-- All write examples below use START TRANSACTION ... ROLLBACK.
-- ============================================================================

-- 1. Inspect storage engine, row format, collation (utf8mb4), and table sizes.
SELECT TABLE_NAME, ENGINE, ROW_FORMAT, TABLE_COLLATION, TABLE_ROWS,
       ROUND((DATA_LENGTH + INDEX_LENGTH) / 1024, 2) AS total_kb
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME;

-- 2. Inspect generated column (subtotal_vnd), UTC DATETIME(3), Composite FKs, CHECKs.
SHOW CREATE TABLE events;
SHOW CREATE TABLE event_showings;
SHOW CREATE TABLE ticket_types;
SHOW CREATE TABLE booking_items;

-- 3. Positive storage proof: UTF-8 Vietnamese + GENERATED ALWAYS AS (unit_price_vnd * quantity) STORED.
START TRANSACTION;
SET @s_code = CONCAT('STG-', LEFT(UUID(), 28));
INSERT INTO events (event_code, title, category, status, description)
VALUES (@s_code, 'Hòa nhạc Đêm Sài Gòn (UTF-8 Tiếng Việt)', 'MUSIC', 'DRAFT', 'Kiểm tra lưu trữ InnoDB + utf8mb4');
SET @e_id = LAST_INSERT_ID();

INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at)
VALUES (@e_id, 'S1', 'Nhà hát Thành Phố', 'HCM',
        DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 DAY),
        DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 5 DAY),
        DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 6 DAY),
        DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 7 DAY));
SET @s_id = LAST_INSERT_ID();

INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity)
VALUES (@s_id, 'VIP', 350000, 100);
SET @t_id = LAST_INSERT_ID();

-- Simulate a stored booking row to show subtotal_vnd auto-computed by MySQL.
SELECT id INTO @u_id FROM users ORDER BY id LIMIT 1;
SET @r_id = UUID();
INSERT INTO reservations (id, user_id, showing_id, request_key, status, expires_at)
VALUES (@r_id, @u_id, @s_id, UUID(), 'CONSUMED', DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 5 MINUTE));
INSERT INTO reservation_items (reservation_id, ticket_type_id, showing_id, quantity)
VALUES (@r_id, @t_id, @s_id, 3);
INSERT INTO bookings (booking_code, reservation_id, user_id, showing_id, status)
VALUES (CONCAT('BK-STG-', LEFT(UUID(), 12)), @r_id, @u_id, @s_id, 'CONFIRMED');
SET @b_id = LAST_INSERT_ID();
INSERT INTO booking_items (booking_id, ticket_type_id, showing_id, unit_price_vnd, quantity)
VALUES (@b_id, @t_id, @s_id, 350000, 3);

SELECT booking_id, ticket_type_id, unit_price_vnd, quantity, subtotal_vnd
FROM booking_items WHERE booking_id = @b_id;
ROLLBACK;

-- 4. Negative integrity proofs (uncomment ONE block at a time in Workbench to observe DBMS rejection):
-- 4a. UNIQUE constraint -> ER_DUP_ENTRY (1062)
-- INSERT INTO events (event_code, title, category) VALUES ('DEMO-V1-01', 'Trùng mã sự kiện', 'MUSIC');

-- 4b. FOREIGN KEY constraint -> ER_NO_REFERENCED_ROW_2 (1452)
-- INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (4294967295, 'InvalidFK', 100000, 10);

-- 4c. ON DELETE RESTRICT -> ER_ROW_IS_REFERENCED_2 (1451)
-- DELETE FROM events WHERE event_code = 'DEMO-V1-01';

-- 4d. CHECK constraint (sales_end_at <= starts_at violated) -> ER_CHECK_CONSTRAINT_VIOLATED (3819)
-- INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at)
-- VALUES ((SELECT id FROM events WHERE event_code = 'DEMO-V1-01'), 'BAD-CHK', 'Test', 'HCM',
--         '2026-12-01 00:00:00', '2026-12-10 00:00:00', '2026-12-05 00:00:00', '2026-12-06 00:00:00');
