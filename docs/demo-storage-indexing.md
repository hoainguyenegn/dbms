# Kịch bản Demo Hoàn chỉnh: Data Management & Storage + Indexing (MySQL vs Redis & App)

Tài liệu này là kịch bản từng bước phục vụ bảo vệ cho thành viên phụ trách **Data Storage & Management** và phần bổ sung **Indexing** theo đúng [Assignment_HK261_A01.pdf](Assignment_HK261_A01.pdf): demo trực tiếp trên **cả 2 DBMS (MySQL vs Redis)**, so sánh kết quả, đối chiếu **ứng dụng (F01–F03, RBAC)**, minh chứng **8 loại thao tác SQL** và **đo hiệu suất cao**.

---

## 0. Kiểm tra trước khi bắt đầu (đã chuẩn bị sẵn)

- Docker containers: `eventbox-mysql` (cổng `3306`) và `eventbox-redis` (cổng `6379`) đang chạy.
- Backend REST API: `http://localhost:3000` (`/health` trả `healthy`).
- Frontend Web: `http://localhost:5173`.
- Tài khoản demo trên giao diện:
  - Quản lý (`MANAGER`): `demo.manager@example.test` / `DemoEventBox123!`
  - Khách hàng (`USER`): `demo.customer1@example.test` / `DemoEventBox123!`

Mở sẵn 2 cửa sổ thao tác trực tiếp với DBMS:
- **Terminal MySQL CLI** (hoặc MySQL Workbench nối `127.0.0.1:3306`, user `event_ticketing`, password `event_ticketing_password`, DB `event_ticketing`):
  ```sh
  docker exec -it eventbox-mysql mysql -u event_ticketing -pevent_ticketing_password event_ticketing
  ```
- **Terminal Redis CLI:**
  ```sh
  docker exec -it eventbox-redis redis-cli
  ```

---

## 1. Chủ đề 1 — Data Management & Storage (MySQL vs Redis)

### 1.1. Chạy tay trên MySQL (Terminal MySQL / Workbench)
1. **Kiểm tra Storage Engine & Charset:**
   ```sql
   SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
   FROM information_schema.TABLES
   WHERE TABLE_SCHEMA = DATABASE()
   ORDER BY TABLE_NAME;
   ```
   *Nói khi trình bày:* Toàn bộ 10 bảng dùng engine `InnoDB` (hỗ trợ ACID, khóa ngoại, khóa mức dòng) và collation `utf8mb4_unicode_ci` (lưu tiếng Việt đầy đủ).

2. **Xem cấu trúc chuẩn BCNF, UTC `DATETIME(3)` và cột sinh tự động:**
   ```sql
   SHOW CREATE TABLE event_showings\G
   SHOW CREATE TABLE booking_items\G
   ```
   *Nói khi trình bày:* `event_showings` có `UNIQUE(event_id, showing_code)` (mã suất duy nhất trong 1 sự kiện) và `CHECK` lịch bán; `booking_items` có cột sinh tự động `subtotal_vnd GENERATED ALWAYS AS (unit_price_vnd * quantity) STORED` cùng Composite FK `(ticket_type_id, showing_id)` chống ghép nhầm vé khác suất; không lưu `available_seats` để tránh dị thường cập nhật.

3. **Lưu UTF-8 và hoàn nguyên sạch bằng `ROLLBACK`:**
   ```sql
   START TRANSACTION;
   INSERT INTO events (event_code, title, category, status)
   VALUES ('TEST-STG-01', 'Hòa nhạc Đêm Sài Gòn', 'MUSIC', 'DRAFT');
   SELECT id, event_code, title, status FROM events WHERE id = LAST_INSERT_ID();
   ROLLBACK;
   ```

4. **Chứng minh MySQL tự chặn dữ liệu sai ở tầng DBMS (chạy từng câu):**
   ```sql
   -- Lỗi UNIQUE -> ERROR 1062 (ER_DUP_ENTRY)
   INSERT INTO events (event_code, title, category) VALUES ('DEMO-V1-01', 'Trùng mã', 'MUSIC');

   -- Lỗi FOREIGN KEY -> ERROR 1452 (ER_NO_REFERENCED_ROW_2)
   INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (4294967295, 'VeAo', 100000, 10);

   -- Lỗi ON DELETE RESTRICT -> ERROR 1451 (ER_ROW_IS_REFERENCED_2)
   DELETE FROM events WHERE event_code = 'DEMO-V1-01';

   -- Lỗi CHECK constraint -> ERROR 3819 (sales_end_at > starts_at)
   INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at)
   VALUES (16, 'BAD-CHK', 'Test', 'HCM', '2026-12-01 00:00:00', '2026-12-10 00:00:00', '2026-12-05 00:00:00', '2026-12-06 00:00:00');
   ```

### 1.2. Chạy tay trên Redis (Terminal Redis)
```redis
HSET demo:manual:res:1 user_id "2" showing_id "1" status "ACTIVE" price_vnd "350000" quantity "2"
HGETALL demo:manual:res:1
TYPE demo:manual:res:1
OBJECT ENCODING demo:manual:res:1
MEMORY USAGE demo:manual:res:1
PEXPIRE demo:manual:res:1 300000
PTTL demo:manual:res:1
CONFIG GET save
CONFIG GET appendonly

-- Redis không có Schema / FK / CHECK nên nhận luôn giá âm và ID không tồn tại
HSET demo:manual:res:bad showing_id "99999999" price_vnd "-500" status "GARBAGE"
HGETALL demo:manual:res:bad
DEL demo:manual:res:1 demo:manual:res:bad
```

### 1.3. Kết luận so sánh Storage
- **MySQL (InnoDB):** System of Record lưu bền vững trên đĩa, ràng buộc `PK`, `UNIQUE`, `FK (RESTRICT)`, `CHECK`, `GENERATED`, đạt BCNF.
- **Redis (In-Memory):** Lưu Hash (`listpack`) trên RAM cực nhanh và tự xóa qua **TTL 300s** (`PEXPIRE`/`PTTL`), phù hợp làm bộ đệm phiếu giữ vé tạm thời nhưng không thay thế được toàn vẹn dữ liệu của MySQL.

---

## 2. Minh chứng 8 loại thao tác & truy vấn SQL (`a`–`h`)

Chạy `database/mysql/queries/assignment-evidence.sql`:
```sh
docker exec -i eventbox-mysql mysql -u event_ticketing -pevent_ticketing_password event_ticketing < database/mysql/queries/assignment-evidence.sql
```
Kiểm chứng đủ 8 mục: `INSERT`, `UPDATE`, `DELETE` (trong `START TRANSACTION ... ROLLBACK`, `remaining = 0`), điều kiện đơn (`category = 'MUSIC'`), điều kiện kết hợp (`category = 'MUSIC' AND status = 'PUBLISHED'`), `JOIN` 3 bảng (5 loại vé của `DEMO-V1-01`), subquery `NOT EXISTS`, và aggregate `SUM` (`3` vé / `500000` đồng).

---

## 3. Chủ đề bổ sung — Indexing (MySQL vs Redis)

### 3.1. Chạy tay trên MySQL (Terminal MySQL)
1. Kiểm tra index đã tích hợp qua `004_catalog_indexes.sql`:
   ```sql
   SHOW INDEX FROM events;
   SHOW INDEX FROM event_showings;
   ```
2. Single-condition index (`idx_events_category`):
   ```sql
   EXPLAIN SELECT id, event_code, title FROM events WHERE category = 'MUSIC' ORDER BY id;
   ```
3. Leftmost Prefix Rule (`idx_showings_sales_window(sales_start_at, sales_end_at)`):
   ```sql
   EXPLAIN SELECT id, showing_code, sales_end_at FROM event_showings WHERE sales_end_at > UTC_TIMESTAMP(3);
   EXPLAIN SELECT id, showing_code, sales_start_at FROM event_showings WHERE sales_start_at > UTC_TIMESTAMP(3);
   ```
4. Loại bỏ `Using filesort` ở truy vấn F03 (`idx_showings_city_starts`):
   ```sql
   EXPLAIN SELECT e.id, e.title, s.starts_at FROM events e
   JOIN event_showings s IGNORE INDEX (idx_showings_city_starts, idx_showings_starts) ON s.event_id = e.id
   WHERE e.status = 'PUBLISHED' AND s.city_code = 'HCM' AND s.starts_at > UTC_TIMESTAMP(3) ORDER BY s.starts_at;

   EXPLAIN SELECT e.id, e.title, s.starts_at FROM events e
   JOIN event_showings s ON s.event_id = e.id
   WHERE e.status = 'PUBLISHED' AND s.city_code = 'HCM' AND s.starts_at > UTC_TIMESTAMP(3) ORDER BY s.starts_at;
   ```
5. `LIKE '%...'` (full scan `ALL`) vs `FULLTEXT` (`ftx_events_search`):
   ```sql
   EXPLAIN SELECT id, event_code, title FROM events WHERE title LIKE '%nhạc%' OR description LIKE '%nhạc%';
   EXPLAIN SELECT id, event_code, title FROM events WHERE MATCH(title, description) AGAINST('nhạc' IN NATURAL LANGUAGE MODE);
   ```

### 3.2. Chạy tay trên Redis (Terminal Redis)
```redis
HSET demo:manual:evt:101 title "Hoa nhac dem" city "HCM" category "MUSIC"
HSET demo:manual:evt:102 title "Kich mua thu" city "HCM" category "THEATER"
HSET demo:manual:evt:103 title "Rock dem" city "HN" category "MUSIC"
HGETALL demo:manual:evt:101

SADD demo:manual:idx:city:HCM "101" "102"
SADD demo:manual:idx:cat:MUSIC "101" "103"
ZADD demo:manual:idx:starts_at 1796000000 "101" 1796100000 "102" 1796200000 "103"

SINTER demo:manual:idx:city:HCM demo:manual:idx:cat:MUSIC
ZRANGEBYSCORE demo:manual:idx:starts_at 1795900000 1796150000 WITHSCORES

DEL demo:manual:evt:101 demo:manual:evt:102 demo:manual:evt:103 demo:manual:idx:city:HCM demo:manual:idx:cat:MUSIC demo:manual:idx:starts_at
```
*Kết luận so sánh Indexing:* MySQL có sẵn B-Tree, FULLTEXT và Query Optimizer tự chọn kế hoạch thực thi; Redis Core chỉ $O(1)$ theo key chính, muốn tìm theo thuộc tính phụ phải tự quản lý `SET`/`ZSET` thủ công (nếu không phải `SCAN` $O(N)$).

---

## 4. Đo hiệu suất cao (High-Performance Benchmarking)

1. **Chạy kiểm chứng tổng hợp + benchmark 10.000 events / 20.000 showings:**
   ```sh
   npm --prefix backend run demo:storage-indexing
   ```
2. **Chạy benchmark tải đồng thời (`QPS`, `p50`, `p95`, `p99`, `EXPLAIN ANALYZE`) trên 25.000 events / 50.000 showings (MySQL `c=20`) và 5.000 hashes (Redis `c=50`):**
   ```sh
   npm --prefix backend run bench:dbms
   ```
   *(Có thể tăng tải qua biến môi trường: `BENCH_EVENTS=50000 BENCH_MYSQL_CONCURRENCY=40 BENCH_MYSQL_REQUESTS=500 npm --prefix backend run bench:dbms`.)*
3. **Đo giới hạn thô của Redis bằng `redis-benchmark` trên DB phụ `--dbnum 1` (rồi dọn DB 1):**
   ```sh
   docker exec eventbox-redis redis-benchmark -t set,get,hset -n 10000 -c 50 --dbnum 1 -q
   docker exec eventbox-redis redis-cli -n 1 FLUSHDB
   ```

---

## 5. Đối chiếu trên Ứng dụng (F01, F02, F03 & RBAC)

Mở `http://localhost:5173`:
1. **`/system`**: Kiểm tra `3/3 dịch vụ đã kết nối` (`Node.js API`, `MySQL`, `Redis`).
2. **RBAC**: Đăng nhập khách hàng (`demo.customer1@example.test`) vào `/admin/events` bị chặn; đăng nhập quản lý (`demo.manager@example.test`) vào được.
3. **F01 & F02 (`/admin/events`)**: Tạo 1 sự kiện nháp (`DRAFT`) với lịch diễn còn hiệu lực trong tương lai → mở `Chi tiết / Chỉnh sửa` thêm suất diễn/loại vé (có vé `0 đ`) → đối chiếu trong Terminal MySQL (`SELECT id, event_code, status FROM events ORDER BY id DESC LIMIT 3;`) → công bố (`PUBLISHED`) → tạo thêm 1 nháp khác rồi bấm **Xóa** để đối chiếu xóa sạch.
4. **F03 (`/`)**: Lọc kết hợp **Từ khóa + Thành phố + Thể loại + Khoảng ngày Việt Nam**, mở modal chi tiết sự kiện có 2 suất để xem giá và số vé khả dụng tính động.
