SET NAMES utf8mb4;

-- ============================================================================
-- Minh chứng 8 loại thao tác và truy vấn DBMS (a -> h) - Hệ thống EventBox
-- ============================================================================

-- (a) INSERT: Thêm sự kiện nháp mới (chạy trong transaction hoặc dữ liệu demo)
INSERT INTO events (event_code, title, category, status, description)
VALUES ('EVT-DEMO-QUERY', 'Sự kiện Minh họa Truy vấn DBMS', 'WORKSHOP', 'DRAFT', 'Dữ liệu minh họa thao tác INSERT.');

-- (c) UPDATE: Cập nhật tiêu đề sự kiện nháp vừa tạo
UPDATE events
   SET title = 'Sự kiện Minh họa Truy vấn DBMS (Đã cập nhật)',
       updated_at = UTC_TIMESTAMP(3)
 WHERE event_code = 'EVT-DEMO-QUERY'
   AND status = 'DRAFT';

-- (b) DELETE: Xóa sự kiện nháp chưa phát sinh suất diễn/đơn hàng
DELETE FROM events
 WHERE event_code = 'EVT-DEMO-QUERY'
   AND status = 'DRAFT';

-- (d) Query with a single condition: Lọc suất diễn theo thành phố HCM
-- Tận dụng index: idx_showings_city (city_code)
SELECT id, event_id, showing_code, venue_name, city_code, starts_at
  FROM event_showings
 WHERE city_code = 'HCM'
 ORDER BY starts_at ASC;

-- (e) Query with a composite condition: Lọc sự kiện công khai thuộc thể loại MUSIC có suất diễn chưa bắt đầu
-- Tận dụng index: idx_events_status_cat (status, category)
SELECT DISTINCT e.id, e.event_code, e.title, e.category, s.city_code, s.starts_at
  FROM events e
  JOIN event_showings s ON s.event_id = e.id
 WHERE e.status = 'PUBLISHED'
   AND e.category = 'MUSIC'
   AND s.starts_at > UTC_TIMESTAMP(3)
 ORDER BY s.starts_at ASC, e.id ASC;

-- (f) Query with a join: Tra cứu chi tiết đơn hàng (JOIN 4 bảng bookings, booking_items, ticket_types, tickets)
-- Tận dụng index: uq_bookings_code, idx_tickets_booking
SELECT b.booking_code,
       b.status AS booking_status,
       b.booked_at,
       tt.type_name,
       bi.unit_price_vnd,
       bi.quantity,
       bi.subtotal_vnd,
       t.ticket_code,
       t.ordinal
  FROM bookings b
  JOIN booking_items bi ON bi.booking_id = b.id
  JOIN ticket_types tt ON tt.id = bi.ticket_type_id AND tt.showing_id = bi.showing_id
  JOIN tickets t ON t.booking_id = bi.booking_id AND t.ticket_type_id = bi.ticket_type_id
 ORDER BY b.booked_at DESC, tt.id ASC, t.ordinal ASC;

-- (g) Query with a subquery: Tìm các suất diễn chưa phát sinh đơn hàng CONFIRMED nào
-- Tận dụng index: idx_bookings_showing_status (showing_id, status)
SELECT s.id, s.showing_code, s.venue_name, s.city_code, s.starts_at
  FROM event_showings s
 WHERE NOT EXISTS (
   SELECT 1
     FROM bookings b
    WHERE b.showing_id = s.id
      AND b.status = 'CONFIRMED'
 )
 ORDER BY s.starts_at ASC;

-- (h) Query with aggregate functions: Thống kê tổng vé bán và tổng doanh thu theo từng sự kiện
-- Tận dụng index: idx_bookings_showing_status, idx_booking_items_type
SELECT e.id AS event_id,
       e.event_code,
       e.title,
       COUNT(DISTINCT b.id) AS confirmed_bookings,
       COALESCE(SUM(bi.quantity), 0) AS total_tickets_sold,
       COALESCE(SUM(bi.subtotal_vnd), 0) AS total_revenue_vnd
  FROM events e
  LEFT JOIN event_showings s ON s.event_id = e.id
  LEFT JOIN bookings b ON b.showing_id = s.id AND b.status = 'CONFIRMED'
  LEFT JOIN booking_items bi ON bi.booking_id = b.id
 GROUP BY e.id, e.event_code, e.title
 ORDER BY total_revenue_vnd DESC, e.id ASC;
