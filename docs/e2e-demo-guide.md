# Kịch bản Kiểm thử End-to-End (E2E) & Demo Trực tiếp EventBox

Tài liệu này mô tả kịch bản kiểm thử đầu–cuối (End-to-End) và trình tự demo trực tiếp trên ứng dụng web **EventBox** (`http://localhost:5173`).

---

## 0. Điều kiện tiên quyết & Tài khoản Demo

- **Dịch vụ nền:** MySQL 8.0 (`127.0.0.1:3306`, DB `dbms`) và Redis (`127.0.0.1:6379`) đang chạy.
- **Backend API:** `http://localhost:3000` (`npm --prefix backend run dev` hoặc `start`)
- **Frontend SPA:** `http://localhost:5173` (`npm --prefix frontend run dev`)

| Vai trò | Email / Username | Mật khẩu | Mục đích |
| :--- | :--- | :--- | :--- |
| **`MANAGER`** | `manager@eventbox.vn` / `manager1` | `password123` | Tạo & quản lý sự kiện, suất diễn, loại vé, xem thống kê doanh thu (F01, F02, F07) |
| **`USER`** | `customer1@gmail.com` / `customer1` | `password123` | Tìm kiếm, giữ vé, xác nhận đơn, xem/hủy vé, gửi lại email vé (F03–F06, F08) |

---

## Kịch bản 1: Kiểm tra sức khỏe hệ thống (`/system`)
1. Mở trình duyệt tại `http://localhost:5173/system`.
2. **Kỳ vọng:**
   - Trạng thái tổng quan hiển thị **Hệ thống sẵn sàng** (`03/03 dịch vụ`).
   - Cả 3 thẻ **Node.js API**, **MySQL**, **Redis** đều báo **Đã kết nối** (tương ứng `GET /health` trả về `200 healthy`).

---

## Kịch bản 2: Quản lý sự kiện, suất diễn & mở bán (`MANAGER` — F01, F02)
1. Truy cập `http://localhost:5173/account` (hoặc bấm **Đăng nhập** trên thanh điều hướng).
2. Đăng nhập bằng tài khoản `manager@eventbox.vn` / `password123`.
3. Truy cập `http://localhost:5173/admin/events`:
   - Tạo sự kiện mới ở trạng thái `DRAFT` (ví dụ: Mã `EVT-E2E-2026`, Tên `Đêm nhạc E2E Live`, Thể loại `MUSIC`).
   - Thêm suất diễn (`SHW-E2E-01`, Thành phố `HCM`, lịch mở bán bắt đầu từ hôm qua đến +5 ngày, giờ diễn +6 ngày).
   - Thêm 2 hạng vé: `Standard` (giá `250000`, sức chứa `20`) và `VIP` (giá `500000`, sức chứa `5`).
   - Thử xóa/sửa khi còn `DRAFT` để kiểm tra thao tác CRUD.
   - Bấm **Mở bán (Publish)** để chuyển sự kiện từ `DRAFT` → `PUBLISHED`.
4. **Kỳ vọng:** Sự kiện chuyển sang `PUBLISHED`; hệ thống chặn chỉnh sửa thông tin sự kiện đã publish (`409`).

---

## Kịch bản 3: Khám phá sự kiện & Đăng ký OTP (`Public` / `USER` — F03, Auth)
1. Đăng xuất tài khoản `MANAGER`.
2. Truy cập trang chủ `http://localhost:5173/`:
   - Kiểm tra sự kiện `EventBox Demo: Đêm nhạc mùa thu` và `Đêm nhạc E2E Live` hiển thị trên danh sách công khai.
   - Thử tìm kiếm theo từ khóa, lọc theo thể loại `MUSIC` / thành phố `HCM`.
   - Bấm xem chi tiết sự kiện để kiểm tra tồn vé khả dụng theo thời gian thực.
3. *(Tùy chọn test SMTP thật)* Vào `/account` → chuyển sang tab **Đăng ký**:
   - Nhập email thật của bạn, họ tên, mật khẩu (`>= 8` ký tự) → bấm **Gửi mã xác minh**.
   - Kiểm tra hộp thư Gmail nhận OTP 6 số (hiệu lực 10 phút) → nhập mã để kích hoạt tài khoản `USER` mới.

---

## Kịch bản 4: Giữ vé tạm thời 300s & Redis TTL (`USER` — F04)
1. Đăng nhập bằng tài khoản khách hàng `customer1@gmail.com` / `password123`.
2. Vào `http://localhost:5173/reserve`:
   - Chọn suất diễn `SHW-DEMO-TRANSACTION` (hoặc `SHW-E2E-01`).
   - Chọn số lượng vé (từ `1` đến `6` vé; kiểm tra nút `+` bị khóa khi đạt tổng 6 vé).
   - Bấm **Giữ vé trong 5 phút**.
3. **Kỳ vọng:**
   - Giao diện chuyển sang trạng thái **PHIẾU ĐANG GIỮ** kèm đồng hồ đếm ngược từ `05:00` và hiển thị `Mã phiếu` (UUID).
   - Tồn vé khả dụng bị trừ tạm thời trong thời gian giữ.
   - *(Kiểm tra phụ)* Thử bấm **Bỏ giữ vé** trên 1 lần khác để xác nhận trạng thái chuyển `RELEASED` và hoàn lại tồn vé.

---

## Kịch bản 5: Xác nhận đặt vé ACID Transaction & Email vé (`USER` — F05, F08)
1. Từ màn hình đang giữ vé ở Kịch bản 4, bấm **Tiếp tục xác nhận** (chuyển sang `/checkout?reservation=<id>`).
2. Kiểm tra lại thông tin suất diễn, hạng vé, tổng tiền và bấm **Xác nhận đặt vé**.
3. **Kỳ vọng:**
   - Hệ thống commit ACID transaction trên MySQL: chuyển `reservations.status` thành `CONSUMED`, xóa key giữ vé khỏi Redis, sinh 1 bản ghi `bookings` (`CONFIRMED`), `booking_items` (lưu giá snapshot) và từng mã vé `TCK-...` trong bảng `tickets`.
   - Hiển thị màn hình **Đặt vé thành công** kèm mã đơn `BK-...` và danh sách mã vé điện tử.
   - Hệ thống tự động gửi email chứa danh sách mã vé nếu tài khoản có email hợp lệ.

---

## Kịch bản 6: Lịch sử vé, Gửi lại Email & Hủy đơn (`USER` — F06, F05, F08)
1. Truy cập `http://localhost:5173/my-tickets`.
2. Tìm đơn `BK-...` vừa tạo, bấm **Xem vé**:
   - Kiểm tra danh sách vé hiển thị nhãn **Còn hiệu lực**.
   - Bấm nút **Gửi email vé** để kiểm tra tính năng gửi lại email vé điện tử (F08).
3. Kiểm tra chức năng **Hủy đơn**:
   - Bấm **Hủy đơn** → xác nhận trong modal.
   - **Kỳ vọng:** Trạng thái đơn đổi sang **Đã hủy**, các mã vé chuyển sang **Đã hủy**, tồn vé khả dụng được hoàn lại.

---

## Kịch bản 7: Báo cáo thống kê doanh thu (`MANAGER` — F07)
1. Đăng xuất `USER`, đăng nhập lại bằng `manager@eventbox.vn` / `password123`.
2. Truy cập `http://localhost:5173/admin/stats`:
   - Kiểm tra tổng số vé đã xác nhận (`confirmedTickets`) và tổng doanh thu (`totalRevenueVnd`) chỉ tính các đơn `CONFIRMED` (không tính đơn `CANCELLED` và không tính phiếu đang giữ).
   - Kiểm tra bảng **Suất diễn chưa có đơn hàng** (`unbookedShowings`).
   - Thử lọc theo sự kiện hoặc khoảng ngày (`from` / `to`).
