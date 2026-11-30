# Báo cáo phần Data Management & Storage và Indexing — Hệ thống EventBox

## 1. Quản lý và Lưu trữ dữ liệu (Data Management & Storage)

### 1.1. Đặt vấn đề trong bài toán bán vé sự kiện EventBox

Khi xây dựng ứng dụng đặt vé trực tuyến EventBox, dữ liệu phát sinh không đồng nhất về bản chất mà tách thành hai nhóm rất rõ:

- **Nhóm dữ liệu nghiệp vụ dài hạn:** tài khoản người dùng, danh mục sự kiện, lịch các suất diễn, cơ cấu hạng vé, đơn đặt vé đã chốt, chi tiết đơn kèm đơn giá tại thời điểm mua và mã từng vé điện tử phát hành. Dữ liệu này đòi hỏi cấu trúc chặt chẽ, quan hệ cha–con rõ ràng, lưu trữ lâu dài và tuyệt đối không được sai lệch số liệu tài chính hay mất dấu lịch sử khi sự kiện đóng bán hoặc khách hủy vé.
- **Nhóm dữ liệu trạng thái tạm thời:** phiếu giữ vé trong thời gian chờ khách xác nhận (tối đa 300 giây) hoặc các phiên đọc nhanh cần tự giải phóng ngay khi quá hạn. Dữ liệu này có vòng đời ngắn, tần suất ghi/xóa cao nhưng không cần giữ vĩnh viễn trên RAM.

Nếu ép toàn bộ hai nhóm này vào một hệ quản trị cơ sở dữ liệu (DBMS) duy nhất mà không đánh giá đặc thù lưu trữ, hệ thống sẽ gặp một trong hai bất cập: hoặc thiếu ràng buộc toàn vẹn ở tầng cơ sở dữ liệu (nếu dùng thuần NoSQL Key-Value), hoặc lãng phí tài nguyên xử lý cho dữ liệu tạm thời hết hạn liên tục. Vì vậy, nhóm thực nghiệm song song **MySQL 8.0 (InnoDB)** và **Redis 7.0** để đối chiếu trực tiếp trước khi chốt kiến trúc lưu trữ cho từng chức năng.

---

### 1.2. Thiết kế lưu trữ trên MySQL 8.0 (InnoDB)

#### Cơ chế lưu trữ vật lý và cấu hình chuẩn hóa
Toàn bộ 10 bảng của EventBox (`users`, `events`, `event_showings`, `ticket_types`, `reservations`, `reservation_items`, `bookings`, `booking_items`, `tickets`, `registration_otps`) được khởi tạo với engine **InnoDB**, bộ ký tự `utf8mb4` cùng collation `utf8mb4_unicode_ci`. Lựa chọn này giải quyết hai bài toán thực tế ngay từ đầu: InnoDB hỗ trợ khóa ngoại, khóa mức dòng và phục hồi sau sự cố qua Redo/Undo Log, còn `utf8mb4` đảm bảo tên sự kiện, địa điểm và họ tên tiếng Việt có dấu không bị lỗi mã hóa. Mọi cột thời gian dùng `DATETIME(3)` lưu theo chuẩn **UTC** (`+00:00`) để tránh sai lệch múi giờ giữa server và trình duyệt khi so sánh lịch mở bán hoặc thời điểm hết hạn phiếu giữ.

Về tổ chức vật lý, mỗi bảng InnoDB lưu dữ liệu theo cấu trúc **Clustered Index (B+Tree)** sắp xếp theo khóa chính (`PRIMARY KEY`). Nhờ vậy các phép tra cứu theo `id` hoặc quét theo khóa chính có chi phí truy cập trang đĩa thấp.

#### Chuẩn hóa lược đồ đạt BCNF và loại bỏ dị thường dữ liệu
Lược đồ quan hệ được tách theo đúng vòng đời nghiệp vụ (`events` -> `event_showings` -> `ticket_types`, tách riêng `reservations`/`reservation_items` khỏi `bookings`/`booking_items`, và tách mã từng vé lẻ ra bảng `tickets`):

- **1NF:** Không cột nào chứa danh sách hoặc mảng giá trị (chẳng hạn danh sách suất diễn hay nhiều mã vé trong một đơn đều được tách thành các dòng ở bảng con).
- **2NF:** Ở các bảng có khóa chính phức hợp như `reservation_items(reservation_id, ticket_type_id)` và `booking_items(booking_id, ticket_type_id)`, các thuộc tính như `quantity`, `unit_price_vnd`, `subtotal_vnd` phụ thuộc đầy đủ vào cả hai thành phần khóa.
- **3NF và BCNF:** Không có thuộc tính không khóa nào phụ thuộc bắc cầu vào thuộc tính không khóa khác. Ví dụ bảng `bookings` không lưu lặp `event_id` hay `title` vì các thông tin này xác định duy nhất qua `showing_id`. Mọi vế trái của phụ thuộc hàm không tầm thường trong hệ thống đều là khóa chính hoặc khóa ứng viên (`event_code`, `email`, `(event_id, showing_code)`, `(showing_id, type_name)`).

Cách tách bảng này giúp tránh được ba loại dị thường phổ biến:
1. **Dị thường thêm:** Quản lý có thể tạo sự kiện ở trạng thái `DRAFT` trước mà chưa cần nhập ngay suất diễn hay loại vé; khách hàng tạo tài khoản mà chưa cần có đơn đặt vé.
2. **Dị thường xóa:** Xóa một suất diễn nháp không ảnh hưởng đến sự kiện cha; hủy một đơn hàng chỉ đổi trạng thái sang `CANCELLED` chứ không làm mất lịch sử khách hàng hay bảng giá.
3. **Dị thường cập nhật:** Nhóm chủ động **không lưu cột `available_seats`** trong `ticket_types`. Số vé còn lại luôn được tính động từ công thức:

$$\text{Available} = \text{capacity} - \sum \text{quantity}_{\text{CONFIRMED}} - \sum \text{quantity}_{\text{ACTIVE},\, \text{expires\_at} > \text{now}}$$

Riêng cột thành tiền `subtotal_vnd` trong `booking_items` được khai báo là cột sinh tự động `GENERATED ALWAYS AS (unit_price_vnd * quantity) STORED`. Nhờ MySQL tự tính và lưu sẵn, giá trị thành tiền không thể bị lệch với đơn giá và số lượng ngay cả khi có thao tác ghi trực tiếp xuống database.

#### Ràng buộc toàn vẹn khai báo ngay tại tầng DBMS
Thay vì chỉ kiểm tra dữ liệu ở tầng Node.js, nhóm đặt các ràng buộc quan trọng trực tiếp trong DDL (`001_init_schema.sql` và `002_showing_code_scope.sql`):

- **Ràng buộc duy nhất (`UNIQUE`):** `uq_events_code(event_code)` đảm bảo mã sự kiện không trùng toàn hệ thống; `uq_showings_event_code(event_id, showing_code)` cho phép hai sự kiện khác nhau cùng dùng mã suất `S1` nhưng chặn trùng trong cùng một sự kiện; `uq_ticket_types_showing_name(showing_id, type_name)` tránh trùng tên hạng vé trong cùng suất diễn.
- **Khóa ngoại phân cấp & `ON DELETE RESTRICT`:** Mọi quan hệ cha–con đều dùng `ON DELETE RESTRICT` để ngăn việc xóa nhầm sự kiện hoặc loại vé đã có đơn hàng/phiếu giữ phụ thuộc. Đáng chú ý, hai bảng chi tiết dùng **khóa ngoại phức hợp** `(ticket_type_id, showing_id)` và `(booking_id, showing_id)` nhằm đảm bảo một đơn hàng của suất A không bao giờ chèn nhầm loại vé thuộc suất B.
- **Ràng buộc kiểm tra (`CHECK`):** MySQL 8.0 trực tiếp thực thi `chk_showings_schedule` (`sales_start_at < sales_end_at AND sales_end_at <= starts_at AND starts_at < ends_at`), giới hạn giá vé `0..1.000.000.000` VND, sức chứa `1..100.000` và miền trạng thái hợp lệ (`DRAFT`/`PUBLISHED`/`CLOSED`, `CONFIRMED`/`CANCELLED`).

---

### 1.3. Cơ chế lưu trữ trên Redis 7.0 và thực nghiệm đối chiếu với MySQL

Trên **Redis 7.0**, dữ liệu được lưu trực tiếp trong bộ nhớ RAM theo mô hình Key-Value và các kiểu cấu trúc dữ liệu (trong EventBox dùng kiểu `Hash` với key dạng `eventbox:reservation:<uuid>`). Khi kiểm tra thực tế bằng `TYPE`, `OBJECT ENCODING` và `MEMORY USAGE`, một phiếu giữ vé lưu bằng `HSET` được Redis nén dưới dạng `listpack` chỉ tốn **168 bytes** trên RAM, kèm `PEXPIRE 300000` giúp key tự động hết hạn và giải phóng bộ nhớ sau đúng 300 giây mà không cần tác vụ nền dọn bảng.

Tuy nhiên, quá trình thực nghiệm cho thấy rõ giới hạn của Redis về quản lý dữ liệu có cấu trúc:
- Redis **không có lược đồ cố định (schema-less)**, không có `FOREIGN KEY` và không có `CHECK constraint`. Khi thử ghi một phiếu giữ chứa `showing_id = 99999999` (không tồn tại) và `price_vnd = -500`, Redis vẫn chấp nhận lưu bình thường.
- Độ bền dữ liệu của Redis phụ thuộc cấu hình snapshot **RDB** (`save 3600 1 300 100 60 10000`) hoặc ghi log **AOF** (`appendonly` mặc định đang là `no` trong container). Nếu máy chủ mất điện giữa hai chu kỳ snapshot, dữ liệu vừa ghi trên RAM có thể bị mất.

Kết quả chạy kiểm chứng tự động giữa hai hệ DBMS (MySQL bắt đủ 7 nhóm lỗi toàn vẹn và tự tính `subtotal_vnd = 1.050.000`, trong khi Redis chấp nhận giá `-500` nhưng có `listpack` 168 bytes và `PTTL` tự đếm ngược) cùng kết quả 8 thao tác SQL trong `assignment-evidence.sql` được ghi nhận ở hình dưới đây:

![Minh chứng kiểm tra Storage, ràng buộc toàn vẹn MySQL vs Redis và 8 thao tác SQL](./evidence/evidence_01_storage_constraints.png)

#### Bảng so sánh Data Management & Storage giữa MySQL 8.0 và Redis 7.0

| Tiêu chí so sánh | MySQL 8.0 (InnoDB) | Redis 7.0 (In-Memory) |
| :--- | :--- | :--- |
| **Mô hình dữ liệu** | Quan hệ dạng bảng, lược đồ chặt đạt chuẩn BCNF | Key-Value / cấu trúc dữ liệu (`Hash`, `Set`, `ZSet`), không ràng buộc schema |
| **Môi trường lưu trữ & độ bền** | Lưu bền vững trên đĩa kết hợp Buffer Pool và Redo/Undo Log | Lưu chủ yếu trên RAM; bền vững qua RDB/AOF nhưng dễ mất dữ liệu mới khi sập nguồn nếu không bật `appendfsync always` |
| **Toàn vẹn dữ liệu ở DBMS** | Hỗ trợ đầy đủ `PK`, `UNIQUE`, `FK (RESTRICT)`, Composite FK, `CHECK`, `GENERATED` | Không có khóa ngoại, không có `CHECK`; toàn bộ kiểm tra phải viết ở tầng ứng dụng hoặc Lua script |
| **Tự động hết hạn (TTL)** | Không tự xóa dòng khi hết giờ; phải kiểm tra `expires_at > UTC_TIMESTAMP(3)` hoặc chạy cron | Hỗ trợ sẵn `PEXPIRE` / `PTTL` ở mức mili-giây, tự giải phóng RAM khi quá hạn |
| **Khả năng tổng hợp & liên kết** | Hỗ trợ đầy đủ SQL (`JOIN` nhiều bảng, subquery `NOT EXISTS`, `SUM`, `COUNT`) | Không có `JOIN` và không có ngôn ngữ truy vấn ad-hoc |

---

### 1.4. Phân tích lý do chọn DBMS cho từng chức năng trong EventBox

Từ kết quả so sánh trên, nhóm không cố dùng một DBMS duy nhất mà phân vai cụ thể theo bản chất từng chức năng nghiệp vụ:

| Chức năng | DBMS được chọn | Lý do lựa chọn dựa trên đặc thù nghiệp vụ & thực nghiệm |
| :--- | :--- | :--- |
| **F01 & F02** (Quản lý sự kiện, suất diễn, loại vé) | **MySQL 8.0** | Dữ liệu có quan hệ phân cấp 3 tầng (`events` -> `event_showings` -> `ticket_types`), yêu cầu chặt chẽ về `UNIQUE(event_id, showing_code)`, lịch thời gian `CHECK` và `ON DELETE RESTRICT` để tránh xóa nhầm danh mục đã bán vé. Redis không kiểm soát được các ràng buộc này. |
| **F03** (Tìm kiếm công khai & xem tồn vé khả dụng) | **MySQL 8.0** | Người dùng lọc kết hợp nhiều tiêu chí (từ khóa, thể loại, thành phố, khoảng ngày UTC, phân trang không trùng sự kiện bằng `ROW_NUMBER()`). Tồn vé khả dụng phải cộng trừ chính xác từ đơn `CONFIRMED` và phiếu `ACTIVE` còn hạn. |
| **F04** (Giữ vé tạm thời — TTL 300s) | **MySQL 8.0 (SoR) + Redis 7.0 (Cache TTL)** | MySQL chịu trách nhiệm khóa dòng và xác nhận nguồn sự thật duy nhất (theo quy tắc BR-21 để khi Redis gặp sự cố ứng dụng vẫn giữ vé an toàn, không bị bán lố). Sau khi commit, hệ thống ghi bản đệm vào Redis qua Lua script `reserve.lua` kèm `PEXPIRE 300000` để tận dụng tốc độ RAM và vòng đời TTL tự hủy, đồng thời dọn key qua `release.lua` khi khách bỏ giữ hoặc chốt đơn. |
| **F05 & F06** (Xác nhận/hủy đơn & lịch sử vé) | **MySQL 8.0** | Cần giao dịch ACID tạo đồng thời bản ghi `bookings`, `booking_items` (chốt đơn giá lịch sử và cột `subtotal_vnd` tự tính), phát hành đủ số mã `tickets` và đổi trạng thái `reservations` sang `CONSUMED`. Lỗi ở bất kỳ bước nào đều phải `ROLLBACK` hoàn toàn; Redis không có rollback kiểu ACID và dữ liệu đơn cần lưu dài hạn. |
| **F07** (Thống kê doanh thu & suất chưa có đơn) | **MySQL 8.0** | Báo cáo dùng `JOIN` 4 bảng, hàm tổng hợp `SUM(quantity)`, `SUM(subtotal_vnd)` loại trừ đơn hủy/phiếu giữ, và truy vấn con `NOT EXISTS` tìm suất diễn chưa phát sinh đơn xác nhận. |
| **Auth & Đăng ký OTP** | **MySQL 8.0** | Lưu tài khoản RBAC (`USER`/`MANAGER`), ràng buộc `UNIQUE(email)` và `registration_otps` kèm `CHECK (attempts <= 5)` trong cùng giao dịch tạo tài khoản. |

---

## 2. Chỉ mục và Tối ưu truy vấn (Indexing — Phần bổ sung)

### 2.1. Vấn đề truy vấn thực tế và thiết kế chỉ mục trên MySQL

Trong quá trình rà soát các truy vấn của F03, F07 và file minh chứng `assignment-evidence.sql` bằng lệnh `EXPLAIN`, nhóm phát hiện ba điểm nghẽn cụ thể dù schema ban đầu (`001_init_schema.sql`) đã tạo sẵn một số khóa phụ:

1. **Bỏ sót quy tắc tiền tố trái nhất (Leftmost Prefix Rule):** Bảng `events` ban đầu chỉ có composite index `idx_events_status_cat(status, category)`. Khi chạy truy vấn lọc một điều kiện `WHERE category = 'MUSIC'`, MySQL không thể sử dụng `idx_events_status_cat` vì điều kiện thiếu cột đứng đầu `status`, buộc phải quét toàn bộ chỉ mục chính.
2. **Phát sinh `Using filesort` khi tìm và sắp xếp suất diễn (F03):** Bảng `event_showings` ban đầu chỉ có `idx_showings_city(city_code)` và `idx_showings_sales_window(sales_start_at, sales_end_at)`. Khi truy vấn lọc theo thành phố kết hợp khoảng thời gian `starts_at` và sắp xếp `ORDER BY s.starts_at`, MySQL phải lấy hết các suất của thành phố đó rồi chạy thêm bước `Sort` tốn tài nguyên.
3. **Giới hạn của B-Tree với tìm kiếm văn bản `LIKE '%...%'`:** Ký tự đại diện `%` ở đầu chuỗi phá vỡ thứ tự sắp xếp của cây B+Tree, khiến truy vấn tìm kiếm từ khóa trên `title` và `description` luôn rơi về `type = ALL` (Full Table Scan).

Để khắc phục và tích hợp trực tiếp vào ứng dụng, nhóm bổ sung migration idempotent `database/mysql/migrations/004_catalog_indexes.sql` thêm 4 chỉ mục mới:
- `idx_events_category (category)` trên `events`: phục vụ lọc một điều kiện theo thể loại.
- `idx_showings_city_starts (city_code, starts_at)` trên `event_showings`: vừa lọc phạm vi theo thành phố và thời gian bắt đầu, vừa trả kết quả đã sắp thứ tự `starts_at`, triệt tiêu `Using filesort`.
- `idx_showings_starts (starts_at)` trên `event_showings`: hỗ trợ lọc theo khoảng ngày ở F03 (khi không chọn thành phố) và bộ lọc ngày của báo cáo F07 (`statsService.js`).
- `ftx_events_search (title, description)` (`FULLTEXT`) trên `events`: chỉ mục toàn văn (Inverted Index) để thực nghiệm so sánh với `LIKE '%...'`. *(Trên API tìm kiếm F03, nhóm vẫn giữ `LIKE '%...%'` nhằm đảm bảo tìm khớp cả chuỗi con ngắn và từ khóa tiếng Việt 2 ký tự mà không bị ngưỡng độ dài tối thiểu của token FULLTEXT bỏ sót.)*

Hình dưới ghi nhận trực tiếp kế hoạch thực thi `EXPLAIN` trên database `event_ticketing` sau khi chạy `004_catalog_indexes.sql`: `WHERE category = 'MUSIC'` chuyển sang `type = ref` (`idx_events_category`); `idx_showings_sales_window` thể hiện rõ sự khác biệt giữa bỏ qua cột đầu (`type = ALL`) và lọc từ cột đầu (`type = range`); `idx_showings_city_starts` loại bỏ hoàn toàn `Using filesort`; và `MATCH(...) AGAINST(...)` dùng `type = fulltext`.

![Kế hoạch thực thi EXPLAIN trực tiếp trên schema MySQL của EventBox](./evidence/evidence_04_mysql_explain_live.png)

---

### 2.2. Indexing trên Redis 7.0 và so sánh với MySQL

Khác với MySQL, **Redis Core** lưu trữ dựa trên bảng băm toàn cục nên chỉ hỗ trợ tra cứu $O(1)$ theo **đúng tên khóa chính** (ví dụ `HGETALL eventbox:reservation:<id>`). Redis Core **không có Secondary B-Tree Index và không có Query Optimizer tự động** (muốn có chỉ mục phụ/toàn văn tự động phải cài module bổ sung như RediSearch/Redis Stack).

Vì vậy, nếu muốn truy vấn sự kiện theo thành phố, thể loại hoặc khoảng thời gian trên Redis Core mà không phải quét tuần tự `SCAN` toàn bộ key ($O(N)$), lập trình viên phải tự xây dựng và tự đồng bộ **chỉ mục phụ thủ công**:
- Dùng `SET` cho điều kiện bằng (`SADD idx:city:HCM <id>`, `SADD idx:cat:SPECIAL <id>`) và dùng `SINTER` để giao hai tập hợp khi lọc điều kiện `AND`.
- Dùng `Sorted Set (ZSET)` cho lọc khoảng và sắp xếp (`ZADD idx:starts <timestamp> <id>` và truy vấn bằng `ZRANGEBYSCORE`).

Cách làm thủ công này đạt tốc độ rất cao vì chạy hoàn toàn trong RAM, nhưng đánh đổi bằng hai chi phí lớn: tiêu tốn thêm bộ nhớ RAM để nhân bản ID vào nhiều tập hợp, và mã nguồn ứng dụng phải tự cập nhật/xóa đồng bộ tất cả các key `SET`/`ZSET` mỗi khi dữ liệu gốc thay đổi (nếu sót một nhánh sẽ sinh dữ liệu index sai lệch).

---

### 2.3. Thực nghiệm đo hiệu suất cao (MySQL vs Redis)

Vì dữ liệu mẫu hiển thị trên giao diện chỉ có hơn 20 sự kiện (mọi truy vấn đều dưới 1 ms nên khó thấy sự chênh lệch), nhóm tách riêng hai bài đo độc lập trên schema cô lập và prefix Redis riêng (tự dọn sạch sau khi chạy để không ảnh hưởng database ứng dụng):

1. **Bài đo kế hoạch thực thi & so sánh độ trễ đơn luồng (`npm --prefix backend run demo:storage-indexing`):** nạp **10.000 sự kiện / 20.000 suất diễn** vào MySQL và **2.000 bản ghi Hash + index `SET`/`ZSET`** vào Redis.
2. **Bài đo tải đồng thời hiệu suất cao (`npm --prefix backend run bench:dbms`):** nạp **25.000 sự kiện / 50.000 suất diễn** vào MySQL (chạy `ANALYZE TABLE` và warm-up 10 lượt trước khi bấm giờ), sau đó gửi đồng thời `n = 200` truy vấn qua pool `c = 20` kết nối MySQL và `n = 2.000` lệnh qua `c = 50` worker Redis để ghi nhận **QPS**, phân vị độ trễ **`p50`, `p95`, `p99`** và **`EXPLAIN ANALYZE`**. Kết hợp đo giới hạn thô của Redis bằng `redis-benchmark` trên DB phụ `--dbnum 1` (`10.000` lệnh, `50` client đồng thời).

#### Kết quả thực nghiệm trên 10.000 sự kiện / 20.000 suất diễn (đơn luồng)

![So sánh EXPLAIN và thời gian thực thi MySQL (20.000 suất) vs Redis (2.000 bản ghi)](./evidence/evidence_02_indexing_explain.png)

- Trên MySQL, lọc `category = 'SPECIAL'` (độ chọn lọc 2%) giảm từ **3.80 ms** (`ALL`) xuống **0.64 ms** (`ref`, `idx_events_category`); lọc Thành phố + Khoảng ngày + `ORDER BY starts_at` giảm từ **3.64 ms** (`Using filesort`) xuống **1.35 ms** (`range`, `idx_showings_city_starts`); tìm chuỗi `LIKE '%Giao hưởng%'` giảm từ **4.37 ms** (`ALL`) xuống **1.05 ms** khi dùng `FULLTEXT`.
- Trên Redis (2.000 bản ghi), tra cứu trực tiếp `HGETALL` mất **0.66 ms**, dùng index thủ công `SET SINTER + HGETALL` mất **2.18 ms**, `ZRANGEBYSCORE` mất **0.51 ms**, còn nếu không dựng index mà quét `SCAN + HGETALL` ($O(N)$) tốn tới **24.30 ms** (chậm hơn gần 37 lần so với đọc trực tiếp theo khóa).

#### Kết quả benchmark tải đồng thời trên 25.000 sự kiện / 50.000 suất diễn và `EXPLAIN ANALYZE`

![Kết quả benchmark tải đồng thời QPS, p50, p95, p99 và EXPLAIN ANALYZE trên MySQL vs Redis](./evidence/evidence_03_high_perf_benchmark.png)

| Kịch bản đo (Tải đồng thời) | QPS | p50 (ms) | p95 (ms) | p99 (ms) | Nhận xét kế hoạch thực thi |
| :--- | :---: | :---: | :---: | :---: | :--- |
| MySQL: City + Date + Sort (không composite index, `c=20`) | 252.9 | 46.78 | 160.68 | 563.13 | Quét 10.000 dòng `HCM` rồi `Sort: s.starts_at` (`cost=1606`, `actual time=10.0–10.2 ms`) |
| MySQL: City + Date + Sort (`idx_showings_city_starts`, `c=20`) | **10,387.5** | **1.58** | **3.91** | **4.31** | `Index range scan` chỉ đọc 39 dòng, không còn `Sort` (`cost=110`, `actual time=0.06–0.16 ms`) — tăng **~41 lần QPS** |
| MySQL: Category 2% (`IGNORE INDEX`, `c=20`) | 4,910.4 | 3.02 | 12.82 | 16.76 | Full Table Scan (`ALL`) |
| MySQL: Category 2% (`idx_events_category`, `c=20`) | **12,080.8** | **1.38** | **2.97** | **3.90** | Secondary B-Tree Index lookup (`ref`) — tăng **~2.5 lần QPS** |
| MySQL: Text `LIKE '%Giao hưởng%'` (`c=20`) | 3,115.0 | 4.79 | 17.52 | 21.49 | Full Table Scan (`ALL`) |
| MySQL: Text `FULLTEXT` (`ftx_events_search`, `c=20`) | **7,760.3** | **2.14** | **5.71** | **8.44** | Inverted Index (`fulltext`) — tăng **~2.5 lần QPS** |
| Redis: Direct Key `HGETALL O(1)` (`c=50`) | **73,407.3** | **0.62** | **1.00** | **1.22** | Tra bảng băm trên RAM theo khóa chính |
| Redis: Manual `SET SINTER` (`c=50`) | 41,198.5 | 1.12 | 1.92 | 3.22 | Giao hai tập chỉ mục phụ tự quản lý |
| Redis: Manual `ZSET ZRANGEBYSCORE` (`c=50`) | 55,723.0 | 0.78 | 1.25 | 3.99 | Skip-list trên RAM lọc theo khoảng timestamp |
| Redis thô (`redis-benchmark`, `c=50`, `n=10.000`, DB 1) | **151k–175k** | **0.12–0.17** | — | — | `SET`: 151,515 req/s; `GET`: 166,667 req/s; `HSET`: 175,439 req/s |

#### Đánh giá tổng kết phần Indexing
- **Với MySQL:** Chỉ mục đúng (đặc biệt là composite index khớp thứ tự lọc và sắp xếp như `idx_showings_city_starts`) tạo ra mức cải thiện mang tính quyết định khi dữ liệu lớn và có nhiều người dùng đồng thời — không chỉ giảm độ trễ trung vị `p50` gần 30 lần mà còn kéo độ trễ đuôi `p99` từ **563.13 ms** xuống còn **4.31 ms**, đồng thời MySQL tự động cập nhật chỉ mục khi ghi dữ liệu. Đổi lại, không nên tạo tràn lan quá nhiều index không dùng đến vì mỗi index đều chiếm thêm dung lượng đĩa/Buffer Pool và làm tăng chi phí cho lệnh `INSERT`/`UPDATE`/`DELETE`.
- **Với Redis:** Tốc độ truy xuất theo khóa chính và tập hợp nhỏ trên RAM vượt xa MySQL (đạt hơn 73.000 QPS qua Node client và trên 150.000 req/s ở mức benchmark thô). Tuy nhiên do thiếu cơ chế đánh chỉ mục thứ cấp tự động, Redis không phù hợp để gánh vai trò tìm kiếm, lọc tổ hợp và sắp xếp danh mục sự kiện; vai trò hợp lý nhất trong EventBox vẫn là tra cứu trực tiếp theo key `eventbox:reservation:<id>` kèm TTL tự hủy.
