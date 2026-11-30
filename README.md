# EventBox — Hệ thống Đặt vé Sự kiện Trực tuyến

> **Đồ án môn học:** Hệ quản trị Cơ sở dữ liệu (DBMS)  
> **Kiến trúc:** N-tier Web Application  
> **Công nghệ:** React 19 + Vite (SPA) · Node.js & Express 5 (REST API) · MySQL 8.0 (InnoDB) · Redis 7.0 (In-memory)

---

## 1. Giới thiệu tổng quan

**EventBox** là ứng dụng web đặt vé sự kiện trực tuyến được thiết kế để minh họa và thực nghiệm 4 chủ đề DBMS cốt lõi:

1. **Data Storage & Management:** Lược đồ quan hệ 10 bảng chuẩn hóa trên MySQL 8.0 (`InnoDB`, `utf8mb4_unicode_ci`, chuẩn UTC), ràng buộc khai báo (`PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY ... ON DELETE RESTRICT`, `CHECK`, cột sinh tự động `subtotal_vnd`).
2. **Indexing:** Chỉ mục B-Tree đơn, composite index (Leftmost Prefix, loại bỏ `Using filesort`), `FULLTEXT` index (`004_catalog_indexes.sql`), kèm script `EXPLAIN` và benchmark so sánh MySQL 8.0 vs Redis 7.0.
3. **Transaction Processing:** Giao dịch ACID (`READ COMMITTED` + `SELECT ... FOR UPDATE`) cho giữ vé, xác nhận đơn, hủy đơn và đăng ký OTP; đảm bảo lưu giá snapshot và rollback toàn vẹn khi có lỗi.
4. **Concurrency Control:** Khóa thứ tự chống deadlock trên MySQL kết hợp write-through cache & Lua script nguyên tử (`reserve.lua`, `release.lua`) với TTL tối đa 300 giây trên Redis 7.0.

---

## 2. Phân quyền (RBAC) & 8 Chức năng Nghiệp vụ (F01 – F08)

| Mã | Chức năng | Vai trò | Mô tả nghiệp vụ |
| :---: | :--- | :---: | :--- |
| **F01** | Quản lý sự kiện | `MANAGER` | Tạo, sửa, xóa sự kiện `DRAFT`; chuyển vòng đời `DRAFT` → `PUBLISHED` → `CLOSED` (chặn sửa sau khi mở bán). |
| **F02** | Quản lý suất diễn & loại vé | `MANAGER` | Cấu hình địa điểm, thành phố, khung giờ mở bán/biểu diễn, hạng vé, đơn giá VND và sức chứa (`capacity`). |
| **F03** | Khám phá & xem chi tiết | Public / `USER` | Tìm kiếm theo từ khóa, thể loại, thành phố; xem chi tiết suất diễn và tồn vé khả dụng thời gian thực. |
| **F04** | Giữ vé tạm thời (300s) | `USER` | Giữ tối đa 6 vé/lần trong 300s (TTL Redis + nguồn chân lý MySQL), chống trùng qua `request_key`, hỗ trợ bỏ giữ. |
| **F05** | Xác nhận & hủy đặt vé | `USER` | Chốt đơn qua ACID transaction (sinh mã `BK-...`, mã vé `TCK-...`, xóa cache giữ vé); hủy đơn trước giờ diễn và hoàn tồn. |
| **F06** | Lịch sử đơn vé | `USER` | Xem danh sách đơn hàng đã đặt (`CONFIRMED`, `CANCELLED`), chi tiết hạng vé và mã vé điện tử. |
| **F07** | Thống kê & báo cáo | `MANAGER` | Tổng hợp số vé xác nhận, tổng doanh thu theo giá snapshot, tỷ lệ lấp đầy, lọc theo sự kiện/suất diễn/ngày và danh sách suất chưa có đơn. |
| **F08** | Email vé điện tử & OTP | `USER` / Hệ thống | Gửi OTP xác minh khi đăng ký tài khoản; gửi email vé điện tử tự động khi chốt đơn và hỗ trợ gửi lại từ trang lịch sử đơn. |

---

## 3. Cấu trúc thư mục

```text
.
├── README.md
├── .env.example
├── docker-compose.yml
├── backend/
│   ├── Dockerfile
│   ├── package.json
│   ├── scripts/
│   │   ├── bench-dbms.js                 # Benchmark hiệu năng MySQL vs Redis
│   │   ├── demo-storage-indexing.js      # Kiểm chứng Storage, Indexing & EXPLAIN (cô lập)
│   │   ├── migrate.js                    # Nâng cấp schema & index an toàn (idempotent)
│   │   ├── migrate-showing-scope.js      # Chuẩn hóa unique (event_id, showing_code)
│   │   ├── repair-catalog-encoding.js    # Sửa lỗi encoding dữ liệu danh mục
│   │   ├── run-integration-docker.js     # Bộ integration test đầy đủ trên Docker MySQL/Redis
│   │   ├── seed-demo.js                  # Nạp dữ liệu demo chuẩn
│   │   ├── data/demoDataset.js
│   │   └── lib/demoHarness.js
│   ├── src/
│   │   ├── app.js, server.js
│   │   ├── config/database.js
│   │   ├── controllers/                  # Admin, Public, Auth/OTP, Reservation, Booking, Stats
│   │   ├── middlewares/                  # JWT auth, RBAC, error handler
│   │   ├── routes/                       # /api/auth, /api/events, /api/admin, /api/reservations, /api/bookings
│   │   └── services/                     # Business logic, ACID transactions, email
│   └── test/                             # Unit tests & MySQL/Redis integration tests
├── database/
│   ├── mysql/
│   │   ├── migrations/
│   │   │   ├── 001_init_schema.sql       # Schema hợp nhất 10 bảng (InnoDB, utf8mb4, constraints)
│   │   │   ├── 002_showing_code_scope.sql
│   │   │   ├── 003_registration_otps.sql
│   │   │   └── 004_catalog_indexes.sql   # B-Tree & FULLTEXT indexes tối ưu truy vấn
│   │   ├── queries/
│   │   │   ├── 001_dbms_operations_demo.sql  # 8 nhóm thao tác/truy vấn DBMS (a–h)
│   │   │   ├── assignment-evidence.sql       # Kịch bản kiểm chứng 8 loại truy vấn + oracle
│   │   │   ├── demo-storage.sql              # Minh chứng Storage & constraints
│   │   │   └── demo-indexing.sql             # Minh chứng Indexing & EXPLAIN
│   │   └── seeds/
│   │       └── 001_seed_fixture.sql          # Dữ liệu mẫu khởi tạo
│   └── redis/
│       ├── demo-storage-indexing.redis       # Minh chứng cấu trúc dữ liệu & TTL Redis
│       └── lua/
│           ├── reserve.lua                   # Ghi cache giữ vé nguyên tử kèm PEXPIRE
│           └── release.lua                   # Xóa cache giữ vé an toàn theo user_id
└── frontend/
    ├── package.json
    ├── vite.config.js
    └── src/
        ├── App.jsx, main.jsx
        ├── components/                   # Header, Footer, AuthModal, EventDetailModal, Editor
        ├── context/                      # AuthContext
        └── pages/                        # Home, AdminEvents, Reservation, Booking/Checkout, Stats, Auth, SystemStatus
```

---

## 4. Hướng dẫn cài đặt & khởi chạy

### Yêu cầu hệ thống
- **Node.js** 20+ (khuyến nghị Node 22 LTS)
- **Docker & Docker Compose** (chạy MySQL 8.0 và Redis 7.0)

### Các bước chạy ứng dụng

```bash
# 1. Tạo file biến môi trường từ mẫu
cp .env.example .env

# 2. Khởi chạy MySQL 8.0 và Redis 7.0 (tự khởi tạo 001_init_schema, 004_catalog_indexes, 001_seed_fixture)
docker compose up -d mysql redis

# 3. Cài đặt dependencies
npm --prefix backend install
npm --prefix frontend install

# 4. (Với DB đã tồn tại từ trước) Chạy migration nâng cấp an toàn
npm --prefix backend run migrate

# 5. Khởi chạy Backend API (Terminal 1 -> http://localhost:3000)
npm --prefix backend run dev

# 6. Khởi chạy Frontend SPA (Terminal 2 -> http://localhost:5173)
npm --prefix frontend run dev
```

### Tài khoản demo mặc định (từ `001_seed_fixture.sql`)

| Vai trò | Email / Username | Mật khẩu |
| :---: | :--- | :--- |
| `MANAGER` | `manager@eventbox.vn` / `manager1` | `password123` |
| `USER` | `customer1@gmail.com` / `customer1` | `password123` |
| `USER` | `customer2@gmail.com` / `customer2` | `password123` |

---

## 5. Kiểm thử & Thực nghiệm DBMS

```bash
# 1. Unit tests Backend (Auth, OTP, F01–F08, Policy, Stats)
npm --prefix backend test

# 2. Integration test đầy đủ trên Docker MySQL + Redis (schema cô lập, tự dọn dẹp)
#    Bao gồm: migrate x2, F01–F07 lifecycle, 100 concurrent holds, rollback, 8 SQL evidence queries
npm --prefix backend run test:integration:docker

# 3. Kiểm thử vòng đời danh mục F01–F03 trên MySQL (tự rollback)
npm --prefix backend run test:catalog:mysql

# 4. Kiểm chứng Storage & Indexing + EXPLAIN + Benchmark 10.000 sự kiện (MySQL vs Redis, cô lập)
npm --prefix backend run demo:storage-indexing

# 5. Benchmark hiệu năng mở rộng
npm --prefix backend run bench:dbms

# 6. Kiểm tra lint và production build của Frontend
npm --prefix frontend run lint
npm --prefix frontend run build
```

---

## 6. Tóm tắt API chính

| Nhóm | Method | Endpoint | Quyền | Mô tả |
| :--- | :---: | :--- | :---: | :--- |
| **Hệ thống** | `GET` | `/health` | Public | Kiểm tra trạng thái API, MySQL và Redis |
| **Auth** | `POST` | `/api/auth/register` | Public | Gửi mã OTP 6 số qua email để đăng ký |
| **Auth** | `POST` | `/api/auth/verify-registration` | Public | Xác minh OTP, tạo tài khoản `USER` và trả JWT |
| **Auth** | `POST` | `/api/auth/login` | Public | Đăng nhập bằng email hoặc username |
| **Auth** | `GET` / `POST` | `/api/auth/me`, `/api/auth/logout` | Auth | Lấy thông tin người dùng / đăng xuất |
| **F03** | `GET` | `/api/events`, `/api/events/:id` | Public | Tìm kiếm sự kiện công khai & xem chi tiết tồn vé |
| **F03/F04** | `GET` | `/api/showings/on-sale` | Public | Danh sách suất diễn đang mở bán |
| **F01** | `GET/POST/PATCH/DELETE` | `/api/admin/events`, `/api/admin/events/:id` | `MANAGER` | CRUD sự kiện |
| **F01** | `POST` | `/api/admin/events/:id/publish`, `.../close` | `MANAGER` | Công bố mở bán / đóng sự kiện |
| **F02** | `POST/PATCH/DELETE` | `/api/admin/events/:id/showings`, `/api/admin/showings/:id` | `MANAGER` | Quản lý suất diễn |
| **F02** | `POST/PATCH/DELETE` | `/api/admin/showings/:id/ticket-types`, `/api/admin/ticket-types/:id` | `MANAGER` | Quản lý hạng vé, đơn giá, sức chứa |
| **F07** | `GET` | `/api/admin/stats` | `MANAGER` | Thống kê vé xác nhận, doanh thu & suất chưa có đơn |
| **F04** | `POST/GET` | `/api/reservations`, `/api/reservations/:id` | `USER` | Giữ vé tạm thời (TTL 300s) & xem phiếu giữ |
| **F04** | `POST` | `/api/reservations/:id/release` | `USER` | Giải phóng phiếu giữ vé |
| **F05** | `POST` | `/api/bookings/confirm` | `USER` | Xác nhận đơn vé qua ACID transaction |
| **F05** | `POST` | `/api/bookings/:code/cancel` | `USER` | Hủy đơn trước giờ diễn và hoàn tồn vé |
| **F06** | `GET` | `/api/bookings/my`, `/api/bookings/:code` | `USER` | Lịch sử đơn hàng và chi tiết vé điện tử |
| **F08** | `POST` | `/api/bookings/:code/send-email` | `USER` | Gửi lại email chứa danh sách mã vé điện tử |
