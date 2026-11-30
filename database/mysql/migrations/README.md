# MySQL migrations

- `001_init_schema.sql`: file khởi tạo schema hợp nhất cho toàn bộ 10 bảng quan hệ (`users`, `events`, `event_showings`, `ticket_types`, `reservations`, `reservation_items`, `bookings`, `booking_items`, `tickets`, `registration_otps`), bao gồm cả ràng buộc `uq_showings_event_code` (showing_code duy nhất trong từng event).
- `004_catalog_indexes.sql`: bổ sung chỉ mục B-Tree (`idx_events_category`, `idx_showings_city_starts`, `idx_showings_starts`) và `FULLTEXT` (`ftx_events_search`) tối ưu lọc sự kiện F03, thống kê F07 và truy vấn theo thể loại.

Với database đã tồn tại, chạy từ thư mục gốc:

```sh
npm --prefix backend run migrate
```

Runner nâng cấp schema hiện có (mở rộng `username`, đảm bảo bảng `registration_otps`, chuẩn hóa `uq_showings_event_code`, áp dụng `004_catalog_indexes.sql`, và chuyển `subtotal_vnd` sang cột tự tính khi cần). Chỉ chuyển khi tất cả subtotal hiện có bằng `unit_price_vnd × quantity`; nếu lệch, dừng để kiểm tra. Chạy lại an toàn. DDL MySQL tự commit, nên cần sao lưu trước khi nâng cấp database có dữ liệu quan trọng.

Database mới qua Docker Compose tự khởi tạo từ `001_init_schema.sql`, `004_catalog_indexes.sql` và `001_seed_fixture.sql`. Không xóa volume hoặc chạy lại seed để nâng cấp. Kết nối ứng dụng dùng UTF-8 và UTC.
