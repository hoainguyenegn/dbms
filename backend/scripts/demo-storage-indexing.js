import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import {
  cleanupIsolatedContext,
  createIsolatedContext,
  seedRedisCatalogWithManualIndexes,
  seedScaleMysqlCatalog,
} from './lib/demoHarness.js';

dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true });

async function expectMysqlError(promise, expectedCode, label) {
  let caught = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `Expected ${expectedCode} for ${label}, but statement succeeded.`);
  assert.equal(caught.code, expectedCode, `Expected ${expectedCode} for ${label}, got ${caught.code}: ${caught.message}`);
  return caught.code;
}

async function timeQuery(connection, sql, params = [], runs = 5) {
  const [explain] = await connection.query(`EXPLAIN ${sql}`, params);
  const start = performance.now();
  let lastRows = [];
  for (let i = 0; i < runs; i += 1) {
    const [rows] = await connection.query(sql, params);
    lastRows = rows;
  }
  const avgMs = (performance.now() - start) / runs;
  return {
    avgMs: Number(avgMs.toFixed(2)),
    rowCount: lastRows.length,
    plan: explain.map((r) => ({
      table: r.table,
      type: r.type,
      key: r.key,
      rows: r.rows,
      extra: r.Extra,
    })),
  };
}

async function verifyStorageAndIntegrity(db, redis, prefix) {
  console.log('\n=== 1. DATA STORAGE & MANAGEMENT (MySQL vs Redis) ===');

  const [tables] = await db.query(
    `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_NAME`,
  );
  assert.equal(tables.length, 10);
  assert.ok(tables.every((t) => t.ENGINE === 'InnoDB' && t.TABLE_COLLATION === 'utf8mb4_unicode_ci'));
  console.log(`MySQL tables verified: ${tables.length} tables (InnoDB, utf8mb4_unicode_ci).`);

  await db.beginTransaction();
  const [u] = await db.execute(
    "INSERT INTO users (username, password_hash, full_name, email, role) VALUES ('stg_user', 'hash', 'Nguyễn Văn A', 'stg@example.test', 'USER')",
  );
  const [e1] = await db.execute(
    "INSERT INTO events (event_code, title, category, status) VALUES ('STG-EVT-1', 'Hòa nhạc Đêm Sài Gòn', 'MUSIC', 'PUBLISHED')",
  );
  const [e2] = await db.execute(
    "INSERT INTO events (event_code, title, category, status) VALUES ('STG-EVT-2', 'Kịch Đêm Sài Gòn', 'THEATER', 'DRAFT')",
  );
  const base = Date.now() + 86400000;
  const dt = (offsetMs) => new Date(base + offsetMs);
  const [s1] = await db.execute(
    'INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [e1.insertId, 'S1', 'Nhà hát Hòa Bình', 'HCM', dt(0), dt(3600000), dt(7200000), dt(10800000)],
  );
  const [s2] = await db.execute(
    'INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [e2.insertId, 'S1', 'Nhà hát Lớn', 'HN', dt(0), dt(3600000), dt(7200000), dt(10800000)],
  );
  const [tt1] = await db.execute(
    'INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (?, ?, ?, ?)',
    [s1.insertId, 'VIP', 350000, 50],
  );
  const [tt2] = await db.execute(
    'INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (?, ?, ?, ?)',
    [s2.insertId, 'Standard', 150000, 50],
  );
  const resId = randomUUID();
  await db.execute(
    "INSERT INTO reservations (id, user_id, showing_id, request_key, status, expires_at) VALUES (?, ?, ?, ?, 'CONSUMED', ?)",
    [resId, u.insertId, s1.insertId, randomUUID(), dt(300000)],
  );
  await db.execute(
    'INSERT INTO reservation_items (reservation_id, ticket_type_id, showing_id, quantity) VALUES (?, ?, ?, ?)',
    [resId, tt1.insertId, s1.insertId, 3],
  );
  const [bk] = await db.execute(
    "INSERT INTO bookings (booking_code, reservation_id, user_id, showing_id, status) VALUES ('BK-STG-1', ?, ?, ?, 'CONFIRMED')",
    [resId, u.insertId, s1.insertId],
  );
  await db.execute(
    'INSERT INTO booking_items (booking_id, ticket_type_id, showing_id, unit_price_vnd, quantity) VALUES (?, ?, ?, ?, ?)',
    [bk.insertId, tt1.insertId, s1.insertId, 350000, 3],
  );
  const [[storedItem]] = await db.execute('SELECT subtotal_vnd FROM booking_items WHERE booking_id = ?', [bk.insertId]);
  assert.equal(Number(storedItem.subtotal_vnd), 1050000);
  console.log(`Generated column subtotal_vnd verified: 350,000 * 3 = ${storedItem.subtotal_vnd}`);

  const dupEvent = await expectMysqlError(
    db.execute("INSERT INTO events (event_code, title, category) VALUES ('STG-EVT-1', 'Duplicate', 'MUSIC')"),
    'ER_DUP_ENTRY',
    'duplicate event_code',
  );
  const dupShowing = await expectMysqlError(
    db.execute(
      'INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [e1.insertId, 'S1', 'Other', 'HCM', dt(0), dt(3600000), dt(7200000), dt(10800000)],
    ),
    'ER_DUP_ENTRY',
    'duplicate showing_code within same event',
  );
  const badFk = await expectMysqlError(
    db.execute("INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (4294967295, 'BadFK', 1000, 1)"),
    'ER_NO_REFERENCED_ROW_2',
    'nonexistent showing_id FK',
  );
  const crossShowingFk = await expectMysqlError(
    db.execute(
      'INSERT INTO booking_items (booking_id, ticket_type_id, showing_id, unit_price_vnd, quantity) VALUES (?, ?, ?, ?, ?)',
      [bk.insertId, tt2.insertId, s1.insertId, 150000, 1],
    ),
    'ER_NO_REFERENCED_ROW_2',
    'composite FK blocking cross-showing ticket type',
  );
  const restrictDel = await expectMysqlError(
    db.execute('DELETE FROM events WHERE id = ?', [e1.insertId]),
    'ER_ROW_IS_REFERENCED_2',
    'ON DELETE RESTRICT on referenced event',
  );
  const badCheckSchedule = await expectMysqlError(
    db.execute(
      'INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [e1.insertId, 'BAD-TIME', 'Venue', 'HCM', dt(0), dt(9000000), dt(7200000), dt(10800000)],
    ),
    'ER_CHECK_CONSTRAINT_VIOLATED',
    'CHECK sales_end_at <= starts_at',
  );
  const badCheckCapacity = await expectMysqlError(
    db.execute("INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (?, 'ZeroCap', 1000, 0)", [s1.insertId]),
    'ER_CHECK_CONSTRAINT_VIOLATED',
    'CHECK capacity >= 1',
  );
  await db.rollback();
  const [[afterRollback]] = await db.execute("SELECT COUNT(*) AS cnt FROM events WHERE event_code = 'STG-EVT-1'");
  assert.equal(afterRollback.cnt, 0);
  console.log('MySQL declarative constraints verified:', {
    dupEvent,
    dupShowing,
    badFk,
    crossShowingFk,
    restrictDel,
    badCheckSchedule,
    badCheckCapacity,
    rolledBackCleanly: true,
  });

  const holdKey = `${prefix}res:sample`;
  const badKey = `${prefix}res:unvalidated`;
  await redis.hSet(holdKey, { user_id: '1', showing_id: '10', status: 'ACTIVE', price_vnd: '350000', quantity: '2' });
  await redis.pExpire(holdKey, 300000);
  const keyType = await redis.type(holdKey);
  const encoding = await redis.sendCommand(['OBJECT', 'ENCODING', holdKey]);
  const memoryBytes = await redis.sendCommand(['MEMORY', 'USAGE', holdKey]);
  const pttl = await redis.pTTL(holdKey);
  await redis.hSet(badKey, { showing_id: '99999999', price_vnd: '-500', status: 'GARBAGE' });
  const badHash = await redis.hGetAll(badKey);
  assert.equal(keyType, 'hash');
  assert.ok(pttl > 0 && pttl <= 300000);
  assert.equal(badHash.price_vnd, '-500');
  console.log('Redis Hash/TTL/Schema-less verified:', {
    type: keyType,
    encoding,
    memoryBytes,
    pttlMs: pttl,
    acceptsInvalidPriceWithoutSchema: badHash.price_vnd,
  });
}

async function verifyIndexingBenchmark(db, redis, prefix) {
  const totalEvents = 10000;
  console.log(`\n=== 2. INDEXING & QUERY PERFORMANCE (${totalEvents.toLocaleString('en-US')} events / ${(totalEvents * 2).toLocaleString('en-US')} showings) ===`);
  const { baseMs } = await seedScaleMysqlCatalog(db, totalEvents, 'IDX', 500);

  const mysqlSingleNoIdx = await timeQuery(
    db,
    "SELECT id, event_code, title FROM events IGNORE INDEX (idx_events_category) WHERE category = 'SPECIAL'",
  );
  const mysqlSingleWithIdx = await timeQuery(
    db,
    "SELECT id, event_code, title FROM events WHERE category = 'SPECIAL'",
  );

  const windowFrom = new Date(baseMs + 30 * 86400000);
  const windowTo = new Date(baseMs + 35 * 86400000);
  const mysqlRangeNoIdx = await timeQuery(
    db,
    `SELECT e.id, e.title, s.starts_at
       FROM event_showings s IGNORE INDEX (idx_showings_city_starts, idx_showings_starts)
       JOIN events e ON e.id = s.event_id
      WHERE s.city_code = 'HCM' AND s.starts_at >= ? AND s.starts_at < ? AND e.status = 'PUBLISHED'
      ORDER BY s.starts_at LIMIT 20`,
    [windowFrom, windowTo],
  );
  const mysqlRangeWithIdx = await timeQuery(
    db,
    `SELECT e.id, e.title, s.starts_at
       FROM event_showings s
       JOIN events e ON e.id = s.event_id
      WHERE s.city_code = 'HCM' AND s.starts_at >= ? AND s.starts_at < ? AND e.status = 'PUBLISHED'
      ORDER BY s.starts_at LIMIT 20`,
    [windowFrom, windowTo],
  );

  const mysqlTextLike = await timeQuery(
    db,
    "SELECT id, event_code, title FROM events WHERE title LIKE '%Giao hưởng%'",
  );
  const mysqlTextFulltext = await timeQuery(
    db,
    "SELECT id, event_code, title FROM events WHERE MATCH(title, description) AGAINST('+Giao +hưởng' IN BOOLEAN MODE)",
  );

  assert.equal(mysqlSingleWithIdx.plan[0].key, 'idx_events_category');
  assert.equal(mysqlRangeWithIdx.plan[0].key, 'idx_showings_city_starts');
  assert.ok(!String(mysqlRangeWithIdx.plan[0].extra).includes('Using filesort'));
  assert.equal(mysqlTextFulltext.plan[0].key, 'ftx_events_search');

  console.table([
    { query: '1) Category (2% selectivity)', mode: 'IGNORE INDEX', avgMs: mysqlSingleNoIdx.avgMs, rowsReturned: mysqlSingleNoIdx.rowCount, planType: mysqlSingleNoIdx.plan[0].type, keyUsed: mysqlSingleNoIdx.plan[0].key || 'NONE', extra: mysqlSingleNoIdx.plan[0].extra || '' },
    { query: '1) Category (2% selectivity)', mode: 'idx_events_category', avgMs: mysqlSingleWithIdx.avgMs, rowsReturned: mysqlSingleWithIdx.rowCount, planType: mysqlSingleWithIdx.plan[0].type, keyUsed: mysqlSingleWithIdx.plan[0].key, extra: mysqlSingleWithIdx.plan[0].extra || '' },
    { query: '2) City + StartsAt + Sort', mode: 'IGNORE city_starts/starts', avgMs: mysqlRangeNoIdx.avgMs, rowsReturned: mysqlRangeNoIdx.rowCount, planType: mysqlRangeNoIdx.plan[0].type, keyUsed: mysqlRangeNoIdx.plan[0].key || 'NONE', extra: mysqlRangeNoIdx.plan[0].extra || '' },
    { query: '2) City + StartsAt + Sort', mode: 'idx_showings_city_starts', avgMs: mysqlRangeWithIdx.avgMs, rowsReturned: mysqlRangeWithIdx.rowCount, planType: mysqlRangeWithIdx.plan[0].type, keyUsed: mysqlRangeWithIdx.plan[0].key, extra: mysqlRangeWithIdx.plan[0].extra || '' },
    { query: '3) Text search', mode: "LIKE '%Giao hưởng%'", avgMs: mysqlTextLike.avgMs, rowsReturned: mysqlTextLike.rowCount, planType: mysqlTextLike.plan[0].type, keyUsed: mysqlTextLike.plan[0].key || 'NONE', extra: mysqlTextLike.plan[0].extra || '' },
    { query: '3) Text search', mode: 'FULLTEXT ftx_events_search', avgMs: mysqlTextFulltext.avgMs, rowsReturned: mysqlTextFulltext.rowCount, planType: mysqlTextFulltext.plan[0].type, keyUsed: mysqlTextFulltext.plan[0].key, extra: mysqlTextFulltext.plan[0].extra || '' },
  ]);

  await seedRedisCatalogWithManualIndexes(redis, prefix, 2000, baseMs, 'IDX');

  const t1 = performance.now();
  const direct = await redis.hGetAll(`${prefix}evt:100`);
  const directMs = Number((performance.now() - t1).toFixed(2));
  assert.equal(direct.event_code, 'IDX-000100');

  const t2 = performance.now();
  const matchedIds = await redis.sInter([`${prefix}idx:city:HCM`, `${prefix}idx:cat:SPECIAL`]);
  const indexedPipe = redis.multi();
  for (const id of matchedIds) indexedPipe.hGetAll(`${prefix}evt:${id}`);
  await indexedPipe.exec();
  const manualIdxMs = Number((performance.now() - t2).toFixed(2));

  const t3 = performance.now();
  const rangeIds = await redis.zRangeByScore(
    `${prefix}idx:starts`,
    Math.floor(windowFrom.getTime() / 1000),
    Math.floor(windowTo.getTime() / 1000),
  );
  const zsetMs = Number((performance.now() - t3).toFixed(2));

  const t4 = performance.now();
  let scanMatches = 0;
  for await (const batch of redis.scanIterator({ MATCH: `${prefix}evt:*`, COUNT: 500 })) {
    const keys = Array.isArray(batch) ? batch : [batch];
    if (!keys.length) continue;
    const scanPipe = redis.multi();
    for (const key of keys) scanPipe.hGetAll(key);
    const rows = await scanPipe.exec();
    for (const row of rows) {
      if (row?.city === 'HCM' && row?.category === 'SPECIAL') scanMatches += 1;
    }
  }
  const scanMs = Number((performance.now() - t4).toFixed(2));
  assert.equal(scanMatches, matchedIds.length);

  console.table([
    { redisOperation: 'Direct Key HGETALL O(1)', avgMs: directMs, matches: 1, mechanism: 'Primary key hash lookup' },
    { redisOperation: 'Manual SET SINTER + HGETALL', avgMs: manualIdxMs, matches: matchedIds.length, mechanism: 'App-maintained SET index' },
    { redisOperation: 'Manual ZSET ZRANGEBYSCORE', avgMs: zsetMs, matches: rangeIds.length, mechanism: 'App-maintained Sorted Set' },
    { redisOperation: 'Full SCAN + HGETALL O(N)', avgMs: scanMs, matches: scanMatches, mechanism: 'No native secondary index' },
  ]);
}

const ctx = await createIsolatedContext('demo_storage_idx');
try {
  await verifyStorageAndIntegrity(ctx.db, ctx.redis, ctx.redisPrefix);
  await verifyIndexingBenchmark(ctx.db, ctx.redis, ctx.redisPrefix);
  console.log('\nStorage & Indexing verification passed cleanly on isolated MySQL + Redis.');
} finally {
  await cleanupIsolatedContext(ctx);
}
