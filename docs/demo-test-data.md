# Bộ dữ liệu demo và kiểm thử EventBox

## Chạy và chia sẻ

Từ thư mục gốc repo, sau khi MySQL đã khởi tạo schema và `.env` đã cấu hình:

```sh
npm --prefix backend ci
npm --prefix backend run migrate
npm --prefix backend run seed:demo
```

Script bổ sung 5 tài khoản, 20 sự kiện, 40 buổi, 100 loại vé, 14 đơn và 39 mã vé. Dữ liệu có tiền tố `DEMO-V1-`, được ghi trong một transaction. Script dùng khóa theo database để tránh hai lần nạp đồng thời. Chạy lại khi bộ demo đã có sẽ bỏ qua, giữ nguyên dữ liệu và thao tác người dùng. Namespace chỉ có một phần sẽ báo lỗi để kiểm tra; script không tự xóa hoặc đặt lại database. Các trường hợp email/mã trùng cũng khiến transaction rollback.

Đây là dữ liệu giả lập. Đăng nhập quản lý bằng `demo.manager@example.test`, khách bằng `demo.customer1@example.test` đến `demo.customer4@example.test`. Mật khẩu demo là `DemoEventBox123!`. Không dùng các tài khoản demo để triển khai dịch vụ thật. Script không gửi email và không ghi dữ liệu vào Redis; ứng dụng vẫn đọc nghiệp vụ từ MySQL và các phiếu giữ mới qua ứng dụng sẽ được cache như bình thường.

Mỗi thành viên chạy script trên database riêng. Git chia sẻ script, không đồng bộ các đơn phát sinh trên máy thành viên. Mặc định lịch sự kiện tương đối với lúc nạp. Có thể cố định mốc bằng `DEMO_BASE_TIME=2026-11-15T07:00:00Z npm --prefix backend run seed:demo` để tái hiện dữ liệu. Ngày đã nạp không được tự gia hạn khi chạy lại. Phiếu ACTIVE chỉ còn hiệu lực trong 5 phút sau lúc nạp.

## Kịch bản demo

| Mã sự kiện | Tình huống |
|---|---|
| DEMO-V1-01 | Kết quả chuẩn: 3 vé CONFIRMED, tổng giá trị 500000 đồng; có đơn nhiều dòng, đơn hủy, phiếu ACTIVE/EXPIRED/RELEASED |
| DEMO-V1-02 | Loại Standard của buổi S1 chỉ còn đúng 1 vé |
| DEMO-V1-03 | Standard của S1 đã bán hết 2/2 vé |
| DEMO-V1-04 | Vé miễn phí và một đơn giá trị 0 |
| DEMO-V1-05 | S1 chỉ có đơn hủy, vẫn là buổi chưa có đơn xác nhận |
| DEMO-V1-06 | S1 chỉ có phiếu giữ, vẫn là buổi chưa có đơn xác nhận |
| DEMO-V1-07 đến 15 | Dữ liệu nhiều khách, nhiều dòng đơn, giá và danh mục khác nhau |
| DEMO-V1-16 | Chưa mở bán |
| DEMO-V1-17 | Đã hết bán nhưng chưa diễn ra |
| DEMO-V1-18 | Buổi đã diễn ra |
| DEMO-V1-19 | Sự kiện nháp để thử CRUD |
| DEMO-V1-20 | Sự kiện đóng bán |

Tất cả sự kiện có hai buổi ở HCM và HN. Buổi S1 có ba loại vé, S2 có hai loại. Trừ các tình huống đặc biệt, buổi S2 chưa có đơn. Bộ dữ liệu đủ để thử bộ lọc, trạng thái rỗng, phân trang và thống kê 0.

Trang `/admin/stats`: nhập ID sự kiện `DEMO-V1-01` do script in ra để thấy tổng chuẩn. Không dùng tổng toàn hệ thống làm oracle vì database có thể có các đơn người dùng khác. Nếu bạn sửa/hủy đơn trong bộ chuẩn, kết quả chuẩn cũng thay đổi; hãy dùng test tự động để tái tạo oracle.

## Kiểm thử tự động trên database riêng

```sh
npm --prefix backend test
npm --prefix backend run test:integration:docker
```

Runner đọc cấu hình container `eventbox-mysql`, tạo schema ngẫu nhiên `eventbox_integration_*`, chạy nâng cấp schema hai lần và hai bộ test lần lượt, cuối cùng xóa schema thử. Cần Redis ở `127.0.0.1:6379`. Redis của bài tích hợp chỉ tạo key phiếu giữ riêng rồi dọn các key đó.

Các kiểm tra mới:

- Seed chạy lại không nhân đôi dữ liệu.
- Thống kê đúng 3 vé / 500000 đồng, loại đơn hủy và phiếu giữ.
- Giá hiện tại thay đổi không làm đổi giá trị đơn đã chốt.
- Buổi chỉ có đơn hủy/phiếu giữ vẫn xuất hiện trong danh sách chưa có đơn xác nhận.
- Bộ lọc theo ngày Việt Nam và các dòng số liệu 0.
- INSERT, UPDATE, DELETE; từ chối mã trùng và khóa ngoại không tồn tại.
- 100 khách riêng biệt gửi đồng thời yêu cầu giữ 1 vé, pool tối đa 10 kết nối, tồn ban đầu 10: đúng 10 thành công, 90 lỗi hết vé, tổng giữ 10.
- Cố ý gây lỗi lúc INSERT mã vé sau khi đã INSERT đơn: MySQL rollback thật, phiếu giữ vẫn ACTIVE, không có đơn dở dang; thử lại thành công và không tạo trùng.

Đây là kiểm thử tính đúng của ứng dụng, chưa phải phép đo hiệu năng hoặc so sánh MySQL–Redis độc lập. Không dùng thời gian của cả bộ test để kết luận DBMS nào nhanh hơn. Chưa kiểm thử phục hồi sau mất điện/crash.

## Minh chứng tám loại thao tác/truy vấn

Mở `database/mysql/queries/assignment-evidence.sql` trong Workbench, chọn database thử đã được nạp demo và chạy. Phần ghi dữ liệu nằm trong transaction rồi rollback. Các truy vấn còn lại chỉ đọc. Runner tích hợp cũng tự chạy file này và kiểm tra aggregate cuối cùng bằng oracle.

| Loại | Nghiệp vụ liên quan | Bằng chứng |
|---|---|---|
| INSERT | F01 tạo sự kiện nháp | Dòng vừa tạo |
| UPDATE | F01 sửa tên nháp | Tên mới |
| DELETE | F01 xóa nháp không có con | Số dòng còn lại bằng 0 |
| Điều kiện đơn | F03 danh mục MUSIC | Danh sách phù hợp |
| Điều kiện kết hợp | F03 MUSIC và PUBLISHED | Danh sách thỏa cả hai |
| JOIN | F02/F03 sự kiện, buổi, loại vé | Năm loại vé của DEMO-V1-01 |
| Subquery | F07 buổi chưa có đơn xác nhận | Có cả buổi chỉ giữ/hủy |
| Aggregate | F07 tổng đơn xác nhận | 3 vé / 500000 đồng |

## Checklist kiểm tra giao diện của nhóm

- Đăng nhập khách/quản lý; kiểm tra khách không truy cập được báo cáo và sửa sự kiện.
- Lọc danh mục/thành phố, đổi trang, xem chi tiết sự kiện có hai buổi.
- Thêm/sửa/xóa dữ liệu nháp của riêng bạn; tránh xóa oracle trước khi chụp minh chứng.
- Thử vé miễn phí, hết vé, còn một vé, chưa mở bán và hết bán.
- Giữ vé rồi đợi hết 5 phút, thử xác nhận; mở lại trang giữ vé để quan sát trạng thái.
- Xác nhận/hủy đơn của mình; thử tài khoản khác truy cập mã đơn đó.
- Xem thống kê theo ngày/sự kiện/buổi/loại vé; kiểm tra đơn hủy không được tính.

Ghi người kiểm tra, ngày, commit, dữ liệu đầu vào, kết quả mong đợi/thực tế và ảnh màn hình. Bộ dữ liệu không tự chứng minh các thao tác giao diện đã được kiểm tra.
