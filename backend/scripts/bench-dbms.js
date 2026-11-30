import { performance } from 'node:perf_hooks';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import {
  cleanupIsolatedContext,
  createIsolatedContext,
  seedRedisCatalogWithManualIndexes,
  seedScaleMysqlCatalog,
} from './lib/demoHarness.js';

dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true });

function summarizeLatencies(samplesMs, totalElapsedMs) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  return {
    ops: samplesMs.length,
    qps: Number(((samplesMs.length / totalElapsedMs) * 1000).toFixed(1)),
    p50Ms: Number(pick(0.50).toFixed(2)),
    p95Ms: Number(pick(0.95).toFixed(2)),
    p99Ms: Number(pick(0.99).toFixed(2)),
    totalMs: Number(totalElapsedMs.toFixed(1)),
  };
}

async function runConcurrentLoad(totalRequests, concurrency, fn) {
  for (let i = 0; i < Math.min(10, totalRequests); i += 1) await fn(i);

  const latencies = [];
  let cursor = 0;
  const startedAt = performance.now();

  async function worker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= totalRequests) break;
      const t0 = performance.now();
      await fn(idx);
      latencies.push(performance.now() - t0);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return summarizeLatencies(latencies, performance.now() - startedAt);
}

const totalEvents = Number(process.env.BENCH_EVENTS || 25000);
const mysqlConcurrency = Number(process.env.BENCH_MYSQL_CONCURRENCY || 20);
const mysqlRequests = Number(process.env.BENCH_MYSQL_REQUESTS || 200);
const redisRequests = Number(process.env.BENCH_REDIS_REQUESTS || 2000);
const redisConcurrency = Number(process.env.BENCH_REDIS_CONCURRENCY || 50);

const ctx = await createIsolatedContext('bench');
let pool;

try {
  pool = mysql.createPool({
    ...ctx.adminCfg,
    database: ctx.schema,
    charset: 'utf8mb4',
    timezone: 'Z',
    waitForConnections: true,
    connectionLimit: mysqlConcurrency,
  });
  pool.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'"));

  const seedStart = performance.now();
  const { baseMs } = await seedScaleMysqlCatalog(pool, totalEvents, 'BCH', 1000);
  console.log(`Seeded MySQL: ${totalEvents.toLocaleString('en-US')} events & ${(totalEvents * 2).toLocaleString('en-US')} showings in ${((performance.now() - seedStart) / 1000).toFixed(2)}s`);

  const windowFrom = new Date(baseMs + 30 * 86400000);
  const windowTo = new Date(baseMs + 35 * 86400000);

  const sqlRangeNoIdx = `
    SELECT e.id, e.title, s.starts_at
    FROM event_showings s IGNORE INDEX (idx_showings_city_starts, idx_showings_starts)
    JOIN events e ON e.id = s.event_id
    WHERE s.city_code = 'HCM' AND s.starts_at >= ? AND s.starts_at < ? AND e.status = 'PUBLISHED'
    ORDER BY s.starts_at LIMIT 20`;
  const sqlRangeWithIdx = `
    SELECT e.id, e.title, s.starts_at
    FROM event_showings s
    JOIN events e ON e.id = s.event_id
    WHERE s.city_code = 'HCM' AND s.starts_at >= ? AND s.starts_at < ? AND e.status = 'PUBLISHED'
    ORDER BY s.starts_at LIMIT 20`;

  const [[planNoIdx]] = await pool.query(`EXPLAIN ANALYZE ${sqlRangeNoIdx}`, [windowFrom, windowTo]);
  const [[planWithIdx]] = await pool.query(`EXPLAIN ANALYZE ${sqlRangeWithIdx}`, [windowFrom, windowTo]);

  const mysqlResults = [
    {
      target: 'MySQL: City+Date+Sort (NO composite idx)',
      ...await runConcurrentLoad(mysqlRequests, mysqlConcurrency, () => pool.query(sqlRangeNoIdx, [windowFrom, windowTo])),
    },
    {
      target: 'MySQL: City+Date+Sort (idx_showings_city_starts)',
      ...await runConcurrentLoad(mysqlRequests, mysqlConcurrency, () => pool.query(sqlRangeWithIdx, [windowFrom, windowTo])),
    },
    {
      target: 'MySQL: Category 2% (IGNORE INDEX)',
      ...await runConcurrentLoad(mysqlRequests, mysqlConcurrency, () =>
        pool.query("SELECT id, title FROM events IGNORE INDEX (idx_events_category) WHERE category = 'SPECIAL' LIMIT 50")),
    },
    {
      target: 'MySQL: Category 2% (idx_events_category)',
      ...await runConcurrentLoad(mysqlRequests, mysqlConcurrency, () =>
        pool.query("SELECT id, title FROM events WHERE category = 'SPECIAL' LIMIT 50")),
    },
    {
      target: 'MySQL: Text LIKE "%Giao hưởng%" (NO index)',
      ...await runConcurrentLoad(mysqlRequests, mysqlConcurrency, () =>
        pool.query("SELECT id, title FROM events WHERE title LIKE '%Giao hưởng%' LIMIT 50")),
    },
    {
      target: 'MySQL: Text FULLTEXT (ftx_events_search)',
      ...await runConcurrentLoad(mysqlRequests, mysqlConcurrency, () =>
        pool.query("SELECT id, title FROM events WHERE MATCH(title, description) AGAINST('+Giao +hưởng' IN BOOLEAN MODE) LIMIT 50")),
    },
  ];

  const redisSeedCount = 5000;
  await seedRedisCatalogWithManualIndexes(ctx.redis, ctx.redisPrefix, redisSeedCount, baseMs, 'BCH');

  const redisResults = [
    {
      target: 'Redis: Direct Key HGETALL O(1)',
      ...await runConcurrentLoad(redisRequests, redisConcurrency, (i) => ctx.redis.hGetAll(`${ctx.redisPrefix}evt:${i % redisSeedCount}`)),
    },
    {
      target: 'Redis: Manual SET SINTER (city+cat)',
      ...await runConcurrentLoad(redisRequests, redisConcurrency, () => ctx.redis.sInter([`${ctx.redisPrefix}idx:city:HCM`, `${ctx.redisPrefix}idx:cat:SPECIAL`])),
    },
    {
      target: 'Redis: Manual ZSET ZRANGEBYSCORE',
      ...await runConcurrentLoad(redisRequests, redisConcurrency, () =>
        ctx.redis.zRangeByScore(`${ctx.redisPrefix}idx:starts`, Math.floor(windowFrom.getTime() / 1000), Math.floor(windowTo.getTime() / 1000))),
    },
  ];

  console.log(`\n=== CONCURRENT BENCHMARK (MySQL: c=${mysqlConcurrency}, n=${mysqlRequests} | Redis: c=${redisConcurrency}, n=${redisRequests}) ===`);
  console.table([...mysqlResults, ...redisResults]);
  console.log('\n--- EXPLAIN ANALYZE (No Composite Index) ---\n' + planNoIdx.EXPLAIN);
  console.log('\n--- EXPLAIN ANALYZE (With idx_showings_city_starts) ---\n' + planWithIdx.EXPLAIN);
} finally {
  await cleanupIsolatedContext({ ...ctx, pool });
}
