# MySQL Queries (DBMS Operations, Storage, Indexing & Benchmarks)

Thư mục này chứa các script SQL độc lập phục vụ minh chứng và kiểm thử 8 loại thao tác/truy vấn cốt lõi, lưu trữ dữ liệu và chỉ mục theo yêu cầu đồ án DBMS (`docs/database-design.md` §7):

- `001_dbms_operations_demo.sql`: Minh họa đầy đủ 8 nhóm thao tác (`a`–`h`: Insert, Delete, Update, Single condition, Composite condition, Join, Subquery, Aggregate functions).
- `assignment-evidence.sql`: Minh chứng đủ 8 loại thao tác và truy vấn theo đề bài (`INSERT`, `UPDATE`, `DELETE` trong `START TRANSACTION ... ROLLBACK`, điều kiện đơn, điều kiện kết hợp, `JOIN`, subquery `NOT EXISTS`, hàm tổng hợp `SUM`) dùng trong automated integration check.
- `demo-storage.sql`: Minh chứng chủ đề **Data Storage & Management** (InnoDB, `utf8mb4`, cột sinh tự động `subtotal_vnd`, `SHOW CREATE TABLE`, kiểm tra ràng buộc `UNIQUE`, `FK`, `ON DELETE RESTRICT`, `CHECK`).
- `demo-indexing.sql`: Minh chứng chủ đề **Indexing** (`SHOW INDEX`, `EXPLAIN` cho truy vấn đơn, composite index, quy tắc Leftmost Prefix, `idx_showings_city_starts` loại bỏ `Using filesort`, `LIKE '%...'` so với `FULLTEXT`).

Chạy kiểm chứng tổng hợp + benchmark 2 DBMS (MySQL vs Redis) trên schema cô lập bằng:

```sh
npm --prefix backend run demo:storage-indexing
```
