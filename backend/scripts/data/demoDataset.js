import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

export const DEMO_PREFIX = 'DEMO-V1-';
export const DEMO_PASSWORD = 'DemoEventBox123!';
const DAY = 86400000;
const titles = [
  'Hòa nhạc bên sông', 'Sân khấu tuổi trẻ', 'Xưởng gốm cuối tuần', 'Chạy bộ vì cộng đồng',
  'Jazz trong phố', 'Kịch kể chuyện xưa', 'Nhiếp ảnh đường phố', 'Ngày hội đạp xe',
  'Âm nhạc mùa thu', 'Múa đương đại', 'Làm bánh cùng bạn', 'Giải cầu lông mở rộng',
  'Đêm nhạc acoustic', 'Sân khấu thiếu nhi', 'Vẽ màu nước', 'Yoga ngoài trời',
  'Giao lưu âm nhạc', 'Kịch ứng tác', 'Thiết kế sáng tạo', 'Ngày hội thể thao',
];

// Additive fixture: one transaction, reserved namespace, no reset/delete of application rows.
export async function seedDemoDataset(pool, baseTime = new Date()) {
  if (!Number.isFinite(baseTime.getTime())) throw new Error('DEMO_BASE_TIME must be a valid ISO date.');
  const connection = await pool.getConnection();
  let locked = false;
  let started = false;
  const at = days => new Date(baseTime.getTime() + days * DAY);
  try {
    const [[lock]] = await connection.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':demo-v1'), 10) AS acquired");
    if (Number(lock.acquired) !== 1) throw new Error('Another demo seed is running.');
    locked = true;
    const [existing] = await connection.execute('SELECT id FROM events WHERE event_code LIKE ?', [`${DEMO_PREFIX}%`]);
    if (existing.length) {
      if (existing.length !== 20) throw new Error('Partial demo namespace exists. Review it before seeding; no existing data was changed.');
      return { skipped: true, reason: 'Demo V1 already exists; dates and user edits were preserved.' };
    }
    await connection.beginTransaction();
    started = true;
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    const userIds = [];
    for (let index = 0; index < 5; index++) {
      const email = index === 0 ? 'demo.manager@example.test' : `demo.customer${index}@example.test`;
      const [result] = await connection.execute(
        'INSERT INTO users (username, email, password_hash, full_name, role) VALUES (?, ?, ?, ?, ?)',
        [email, email, passwordHash, index === 0 ? 'Quản lý demo' : `Khách demo ${index}`, index === 0 ? 'MANAGER' : 'USER'],
      );
      userIds.push(result.insertId);
    }
    const events = [];
    const allShowings = [];
    for (let index = 0; index < 20; index++) {
      const code = `${DEMO_PREFIX}${String(index + 1).padStart(2, '0')}`;
      const status = index === 18 ? 'DRAFT' : index === 19 ? 'CLOSED' : 'PUBLISHED';
      const [event] = await connection.execute(
        'INSERT INTO events (event_code, title, category, status, description) VALUES (?, ?, ?, ?, ?)',
        [code, `[Demo] ${titles[index]}`, ['MUSIC', 'THEATER', 'WORKSHOP', 'SPORTS'][index % 4], status,
          'Dữ liệu giả lập phục vụ học tập và kiểm thử. Không phải sự kiện bán vé thật.'],
      );
      const showings = [];
      for (let offset = 0; offset < 2; offset++) {
        let salesStart = -10, salesEnd = 20 + index, starts = 21 + index;
        if (index === 15) { salesStart = 2; salesEnd = 10; starts = 11; }
        if (index === 16) { salesStart = -10; salesEnd = -1; starts = 2; }
        if (index === 17) { salesStart = -10; salesEnd = -4; starts = -3; }
        const [showing] = await connection.execute(
          `INSERT INTO event_showings (event_id, showing_code, venue_name, city_code, sales_start_at, sales_end_at, starts_at, ends_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [event.insertId, `${code}-S${offset + 1}`, ['Nhà hát demo TP.HCM', 'Hội trường demo Hà Nội'][offset], ['HCM', 'HN'][offset],
            at(salesStart), at(salesEnd), at(starts + offset / 4), at(starts + offset / 4 + 0.125)],
        );
        const ticketIds = [];
        for (let type = 0; type < (offset === 0 ? 3 : 2); type++) {
          const capacity = index === 1 && offset === 0 && type === 0 ? 1 : index === 2 && offset === 0 && type === 0 ? 2 : 50 + type * 25;
          const price = index === 0 ? [100000, 300000, 500000][type] : index === 3 ? 0 : 100000 + index * 10000 + type * 100000;
          const [ticket] = await connection.execute('INSERT INTO ticket_types (showing_id, type_name, price_vnd, capacity) VALUES (?, ?, ?, ?)',
            [showing.insertId, ['Standard', 'VIP', 'Premium'][type], price, capacity]);
          ticketIds.push({ id: ticket.insertId, price });
        }
        const item = { id: showing.insertId, eventId: event.insertId, tickets: ticketIds };
        showings.push(item);
        allShowings.push(item);
      }
      events.push({ id: event.insertId, code, showings });
    }

    async function reservation(showing, items, status, userId = userIds[1]) {
      const id = randomUUID();
      const expires = status === 'EXPIRED' ? new Date(baseTime.getTime() - 60000) : new Date(baseTime.getTime() + 300000);
      await connection.execute(`INSERT INTO reservations (id, user_id, showing_id, request_key, status, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, [id, userId, showing.id, randomUUID(), status, expires, new Date(baseTime.getTime() - 120000)]);
      for (const item of items) await connection.execute('INSERT INTO reservation_items (reservation_id, ticket_type_id, showing_id, quantity) VALUES (?, ?, ?, ?)',
        [id, item.ticket.id, showing.id, item.quantity]);
      return id;
    }
    let bookingCount = 0, issuedTickets = 0;
    async function booking(showing, items, status = 'CONFIRMED', userId = userIds[1]) {
      const reservationId = await reservation(showing, items, 'CONSUMED', userId);
      const code = `${DEMO_PREFIX}BOOK-${++bookingCount}`;
      const [result] = await connection.execute(`INSERT INTO bookings (booking_code, reservation_id, user_id, showing_id, status, booked_at, cancelled_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, [code, reservationId, userId, showing.id, status,
          new Date(baseTime.getTime() - 60000), status === 'CANCELLED' ? baseTime : null]);
      for (const item of items) {
        await connection.execute('INSERT INTO booking_items (booking_id, ticket_type_id, showing_id, unit_price_vnd, quantity) VALUES (?, ?, ?, ?, ?)',
          [result.insertId, item.ticket.id, showing.id, item.ticket.price, item.quantity]);
        for (let ordinal = 1; ordinal <= item.quantity; ordinal++) {
          await connection.execute('INSERT INTO tickets (ticket_code, booking_id, ticket_type_id, ordinal) VALUES (?, ?, ?, ?)',
            [`${DEMO_PREFIX}T-${++issuedTickets}`, result.insertId, item.ticket.id, ordinal]);
        }
      }
    }
    // Known oracle: event 01 has exactly three confirmed tickets worth VND 500,000.
    const known = events[0].showings[0];
    await booking(known, [{ ticket: known.tickets[0], quantity: 2 }, { ticket: known.tickets[1], quantity: 1 }]);
    await booking(known, [{ ticket: known.tickets[0], quantity: 4 }], 'CANCELLED', userIds[2]);
    await reservation(known, [{ ticket: known.tickets[0], quantity: 3 }], 'ACTIVE');
    await reservation(known, [{ ticket: known.tickets[1], quantity: 1 }], 'EXPIRED');
    await reservation(known, [{ ticket: known.tickets[1], quantity: 1 }], 'RELEASED');
    const soldOut = events[2].showings[0];
    await booking(soldOut, [{ ticket: soldOut.tickets[0], quantity: 2 }]);
    const free = events[3].showings[0];
    await booking(free, [{ ticket: free.tickets[0], quantity: 1 }], 'CONFIRMED', userIds[3]);
    // Only cancelled orders / only active holds must still count as unbooked showings.
    const cancelled = events[4].showings[0];
    await booking(cancelled, [{ ticket: cancelled.tickets[0], quantity: 2 }], 'CANCELLED');
    const heldOnly = events[5].showings[0];
    await reservation(heldOnly, [{ ticket: heldOnly.tickets[0], quantity: 2 }], 'ACTIVE', userIds[4]);
    for (let index = 6; index < 15; index++) {
      const showing = events[index].showings[0];
      await booking(showing, [{ ticket: showing.tickets[0], quantity: 2 }, { ticket: showing.tickets[1], quantity: 1 }],
        index % 3 === 0 ? 'CANCELLED' : 'CONFIRMED', userIds[1 + index % 4]);
    }
    await connection.commit();
    started = false;
    return { skipped: false, baseTime: baseTime.toISOString(), users: 5, events: 20, showings: allShowings.length,
      ticketTypes: 100, bookings: bookingCount, issuedTickets,
      knownEventId: events[0].id, knownEventCode: events[0].code,
      expectedKnownStats: { confirmedTickets: 3, totalRevenueVnd: 500000 },
      oneSeatShowingId: events[1].showings[0].id, soldOutTicketId: soldOut.tickets[0].id,
      heldOnlyShowingId: heldOnly.id, cancelledOnlyShowingId: cancelled.id };
  } catch (error) {
    if (started) await connection.rollback();
    throw error;
  } finally {
    if (locked) await connection.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':demo-v1'))");
    connection.release();
  }
}
