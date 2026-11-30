# Kịch bản SQL minh chứng và demo trên MySQL

- `assignment-evidence.sql`: Minh chứng đủ 8 loại thao tác và truy vấn theo đề bài (`INSERT`, `UPDATE`, `DELETE` trong `START TRANSACTION ... ROLLBACK`, điều kiện đơn, điều kiện kết hợp, `JOIN`, subquery `NOT EXISTS`, hàm tổng hợp `SUM`).
- `demo-storage.sql`: Minh chứng chủ đề **Data Storage & Management** (InnoDB, `utf8mb4`, cột sinh tự động `subtotal_vnd`, `SHOW CREATE TABLE`, kiểm tra ràng buộc `UNIQUE`, `FK`, `ON DELETE RESTRICT`, `CHECK`).
- `demo-indexing.sql`: Minh chứng chủ đề **Indexing** (`SHOW INDEX`, `EXPLAIN` cho truy vấn đơn, composite index, quy tắc Leftmost Prefix, `idx_showings_city_starts` loại bỏ `Using filesort`, `LIKE '%...'` so với `FULLTEXT`).

Chạy kiểm chứng tổng hợp + benchmark 2 DBMS (MySQL vs Redis) trên schema cô lập bằng:

```sh
npm --prefix backend run demo:storage-indexing
```
