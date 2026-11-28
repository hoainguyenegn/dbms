import { mysqlPool, redisClient } from '../config/database.js';

export async function getAdminStats(pool = mysqlPool) {
  const cacheKey = 'eventbox:stats:dashboard';
  const startedAt = Date.now();

  // 1. Kiểm tra Redis 7.0 Cache trước (Cache Hit)
  if (redisClient?.isReady) {
    try {
      const cached = await redisClient.get(cacheKey);
      if (cached) {
        console.log(`[F07] CACHE HIT (Redis 7.0) - ${Date.now() - startedAt}ms`);
        return { source: 'redis_cache', data: JSON.parse(cached) };
      }
    } catch (err) {
      console.warn('Redis read stats warning:', err.message);
    }
  }

  // 2. Cache Miss -> Truy vấn MySQL 8.0 (JOIN + Aggregate SUM/COALESCE)
  const [salesRows] = await pool.query(`
    SELECT
      COALESCE(SUM(bi.quantity), 0) AS total_confirmed_tickets,
      COALESCE(SUM(bi.subtotal_vnd), 0) AS total_revenue_vnd
    FROM bookings b
    JOIN booking_items bi ON bi.booking_id = b.id
    WHERE b.status = 'CONFIRMED'
  `);

  // 3. Truy vấn các suất diễn chưa có đơn xác nhận (JOIN + Subquery NOT IN)
  const [showingRows] = await pool.query(`
    SELECT
      s.id AS showing_id,
      s.showing_code,
      e.title AS event_title,
      s.venue_name,
      DATE_FORMAT(s.starts_at, '%Y-%m-%d %H:%i') AS starts_at
    FROM event_showings s
    JOIN events e ON e.id = s.event_id
    WHERE s.id NOT IN (
      SELECT DISTINCT tt.showing_id
      FROM booking_items bi
      JOIN bookings b ON b.id = bi.booking_id
      JOIN ticket_types tt ON tt.id = bi.ticket_type_id
      WHERE b.status = 'CONFIRMED'
    )
    ORDER BY s.starts_at ASC
  `);

  const resultData = {
    confirmedTickets: Number(salesRows[0]?.total_confirmed_tickets || 0),
    totalRevenueVnd: Number(salesRows[0]?.total_revenue_vnd || 0),
    unbookedShowings: (showingRows || []).map((row) => ({
      showingId: Number(row.showing_id),
      showingCode: row.showing_code || '',
      eventTitle: row.event_title || '',
      venueName: row.venue_name || '',
      startsAt: row.starts_at || '',
    })),
  };

  // 4. Lưu kết quả vào Redis 7.0 với TTL 30 giây
  if (redisClient?.isReady) {
    try {
      await redisClient.set(cacheKey, JSON.stringify(resultData), { EX: 30 });
    } catch (err) {
      console.warn('Redis write stats warning:', err.message);
    }
  }

  console.log(`[F07] CACHE MISS (MySQL 8.0) - ${Date.now() - startedAt}ms`);
  return { source: 'mysql_database', data: resultData };
}