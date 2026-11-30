import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import { mysqlPool } from '../src/config/database.js';
import { seedDemoDataset } from '../scripts/data/demoDataset.js';
import { getAdminStats } from '../src/services/statsService.js';
import { createReservation } from '../src/services/reservationService.js';
import { confirmReservation } from '../src/services/bookingService.js';

const enabled = process.env.TEST_INTEGRATION_MYSQL === '1';
test('demo fixture: known statistics, CRUD constraints, rollback and 100 competing holds', { skip: !enabled, timeout: 60000 }, async t => {
  assert.match(process.env.MYSQL_DATABASE, /^eventbox_integration_[a-f0-9]+$/);
  let concurrencyPool;
  try {
    const manifest = await seedDemoDataset(mysqlPool);
    assert.equal(manifest.events, 20);
    assert.equal(manifest.showings, 40);
    assert.equal(manifest.ticketTypes, 100);
    assert.equal((await seedDemoDataset(mysqlPool)).skipped, true);
    const stats = async () => (await getAdminStats(mysqlPool, { eventId: String(manifest.knownEventId) })).data;
    await t.test('known total excludes holds and cancelled orders, preserves zero rows and price snapshots', async () => {
      const initial = await stats();
      assert.equal(initial.confirmedTickets, 3);
      assert.equal(initial.totalRevenueVnd, 500000);
      assert.equal(initial.details.length, 5);
      assert.equal(initial.unbookedShowings.length, 1);
      const ticketId = initial.details.find(row => row.confirmedTickets === 2).ticketTypeId;
      await mysqlPool.execute('UPDATE ticket_types SET price_vnd = price_vnd + 1000 WHERE id = ?', [ticketId]);
      assert.equal((await stats()).totalRevenueVnd, 500000);
      await mysqlPool.execute('UPDATE ticket_types SET price_vnd = price_vnd - 1000 WHERE id = ?', [ticketId]);
      const knownStart = initial.details[0].startsAt;
      const vietnamDay = new Date(new Date(knownStart).getTime() + 7 * 3600000).toISOString().slice(0, 10);
      const filtered = (await getAdminStats(mysqlPool, { eventId: String(manifest.knownEventId), from: vietnamDay, to: vietnamDay })).data;
      assert.equal(filtered.totalRevenueVnd, 500000);
      for (const showingId of [manifest.heldOnlyShowingId, manifest.cancelledOnlyShowingId]) {
        const empty = (await getAdminStats(mysqlPool, { showingId: String(showingId) })).data;
        assert.equal(empty.confirmedTickets, 0);
        assert.equal(empty.totalRevenueVnd, 0);
        assert.equal(empty.unbookedShowings.length, 1);
      }
    });
    await t.test('CRUD constraints reject duplicates and invalid relations, delete fixture within rollback', async () => {
      const connection = await mysqlPool.getConnection();
      try {
        await connection.beginTransaction();
        const [event] = await connection.execute("INSERT INTO events (event_code, title, category) VALUES ('TEST-CRUD', 'CRUD thử', 'MUSIC')");
        await assert.rejects(connection.execute("INSERT INTO events (event_code, title, category) VALUES ('TEST-CRUD', 'Trùng', 'MUSIC')"), { code: 'ER_DUP_ENTRY' });
        await assert.rejects(connection.execute("INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (4294967295, 'Missing', 1000, 5)"), { code: 'ER_NO_REFERENCED_ROW_2' });
        await connection.execute("UPDATE events SET title = 'Đã sửa' WHERE id = ?", [event.insertId]);
        const [[updated]] = await connection.execute('SELECT title FROM events WHERE id = ?', [event.insertId]);
        assert.equal(updated.title, 'Đã sửa');
        await connection.execute('DELETE FROM events WHERE id = ?', [event.insertId]);
        const [gone] = await connection.execute('SELECT id FROM events WHERE id = ?', [event.insertId]);
        assert.equal(gone.length, 0);
      } finally { await connection.rollback(); connection.release(); }
    });
    const customers = [];
    for (let index = 0; index < 100; index++) {
      const [created] = await mysqlPool.execute("INSERT INTO users (username, email, password_hash, full_name) SELECT ?, ?, password_hash, ? FROM users WHERE email = 'demo.customer1@example.test'",
        [`load-${index}`, `load-${index}@example.test`, `Load customer ${index}`]);
      customers.push(created.insertId);
    }
    let winnerUserId;
    const [[ticket]] = await mysqlPool.execute('SELECT id FROM ticket_types WHERE showing_id = ? ORDER BY id LIMIT 1', [manifest.oneSeatShowingId]);
    await mysqlPool.execute('UPDATE ticket_types SET capacity = 10 WHERE id = ?', [ticket.id]);
    concurrencyPool = mysql.createPool({
      host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT), user: process.env.MYSQL_USER,
      password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE,
      timezone: 'Z', connectionLimit: 10, queueLimit: 0,
    });
    concurrencyPool.pool.on('connection', connection => connection.query("SET time_zone = '+00:00'"));
    let winner;
    await t.test('100 simultaneous submissions through 10 DB connections reserve exactly 10 seats', async () => {
      const attempts = await Promise.allSettled(Array.from({ length: 100 }, (_, index) => createReservation(concurrencyPool, null, {
        showing_id: manifest.oneSeatShowingId, request_key: randomUUID(), items: [{ ticket_type_id: ticket.id, quantity: 1 }],
      }, customers[index])));
      const successes = attempts.filter(result => result.status === 'fulfilled');
      const failures = attempts.filter(result => result.status === 'rejected');
      assert.equal(successes.length, 10);
      assert.equal(failures.length, 90);
      assert.ok(failures.every(result => result.reason.code === 'INSUFFICIENT_TICKETS'));
      winner = successes[0].value.reservation;
      winnerUserId = customers[attempts.findIndex(result => result.status === 'fulfilled')];
      const [[held]] = await mysqlPool.execute(`SELECT SUM(ri.quantity) AS total FROM reservation_items ri
        JOIN reservations r ON r.id = ri.reservation_id WHERE ri.ticket_type_id = ? AND r.status = 'ACTIVE' AND r.expires_at > UTC_TIMESTAMP(3)`, [ticket.id]);
      assert.equal(Number(held.total), 10);
    });
    await t.test('failure issuing a ticket rolls back the real MySQL booking transaction', async () => {
      assert.ok(winner);
      const injected = {
        async getConnection() {
          const connection = await mysqlPool.getConnection();
          return {
            execute(sql, params) {
              if (sql.includes('INSERT INTO tickets')) throw new Error('Injected ticket failure');
              return connection.execute(sql, params);
            },
            query: (...args) => connection.query(...args),
            beginTransaction: () => connection.beginTransaction(), commit: () => connection.commit(),
            rollback: () => connection.rollback(), release: () => connection.release(),
          };
        },
      };
      await assert.rejects(confirmReservation(injected, winner.id, winnerUserId), /Injected ticket failure/);
      const [[reservation]] = await mysqlPool.execute('SELECT status FROM reservations WHERE id = ?', [winner.id]);
      assert.equal(reservation.status, 'ACTIVE');
      const [[count]] = await mysqlPool.execute('SELECT COUNT(*) AS total FROM bookings WHERE reservation_id = ?', [winner.id]);
      assert.equal(Number(count.total), 0);
      const confirmed = await confirmReservation(mysqlPool, winner.id, winnerUserId);
      const repeated = await confirmReservation(mysqlPool, winner.id, winnerUserId);
      assert.equal(confirmed.booking.id, repeated.booking.id);
      assert.equal(repeated.created, false);
    });
    console.log('DEMO FIXTURE CHECKED:', JSON.stringify(manifest));
  } finally {
    if (concurrencyPool) await concurrencyPool.end();
    await mysqlPool.end();
  }
});
