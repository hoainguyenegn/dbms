import nodemailer from 'nodemailer';
import { RegistrationError } from './registrationService.js';

function hasSmtpConfig() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}
function hasResendConfig() {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_API_KEY !== 're_your_resend_api_key' && process.env.MAIL_FROM);
}
export function hasEmailDeliveryConfig() {
  return hasSmtpConfig() || hasResendConfig();
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function sendEmail({ to, subject, text, html, missingConfigMessage, failureMessage }) {
  if (hasSmtpConfig()) {
    const transporter = nodemailer.createTransport({
      ...(process.env.SMTP_SERVICE ? { service: process.env.SMTP_SERVICE } : {
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
      }),
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 10000,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    return transporter.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text, html });
  }
  if (!hasResendConfig()) throw new RegistrationError(503, 'EMAIL_NOT_CONFIGURED', missingConfigMessage);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject, text, html }),
  });
  if (!response.ok) throw new RegistrationError(503, 'EMAIL_DELIVERY_FAILED', failureMessage);
}

export async function sendRegistrationCode(email, code) {
  const subject = '[EventBox] Mã xác minh tài khoản';
  const text = `Mã xác minh EventBox của bạn là ${code}. Mã có hiệu lực trong 10 phút. Không chia sẻ mã này với người khác.`;
  const html = `<p>Mã xác minh tài khoản EventBox:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Mã có hiệu lực trong 10 phút. Không chia sẻ mã này với người khác.</p>`;
  return sendEmail({
    to: email,
    subject,
    text,
    html,
    missingConfigMessage: 'Chưa cấu hình SMTP hoặc Resend để gửi email xác minh.',
    failureMessage: 'Chưa gửi được email xác minh. Vui lòng thử lại.',
  });
}

export async function sendBookingTicketsEmail(email, booking) {
  const moneyFormatter = new Intl.NumberFormat('vi-VN');
  const subject = `[EventBox] Vé điện tử đơn ${booking.bookingCode} — ${booking.event.title}`;
  const ticketLinesText = booking.tickets
    .map((ticket) => `- ${ticket.ticketType} (Vé ${ticket.ordinal}): ${ticket.code}`)
    .join('\n');
  const ticketLinesHtml = booking.tickets
    .map((ticket) => `<li><strong>${escapeHtml(ticket.ticketType)}</strong> (Vé ${ticket.ordinal}): <code>${escapeHtml(ticket.code)}</code></li>`)
    .join('');
  const text = [
    `Đơn đặt vé ${booking.bookingCode} đã được xác nhận.`,
    `Sự kiện: ${booking.event.title}`,
    `Suất diễn: ${booking.showing.code} · ${booking.showing.venue}, ${booking.showing.city}`,
    `Thời gian: ${booking.showing.startsAt}`,
    `Tổng tiền: ${moneyFormatter.format(booking.totalAmountVnd)} đ (${booking.ticketCount} vé)`,
    '',
    'Danh sách mã vé điện tử:',
    ticketLinesText,
  ].join('\n');
  const html = `
    <h2>Xác nhận đặt vé thành công</h2>
    <p>Mã đơn: <strong>${escapeHtml(booking.bookingCode)}</strong></p>
    <p>Sự kiện: <strong>${escapeHtml(booking.event.title)}</strong></p>
    <p>Suất diễn: ${escapeHtml(booking.showing.code)} · ${escapeHtml(booking.showing.venue)}, ${escapeHtml(booking.showing.city)}</p>
    <p>Thời gian: ${escapeHtml(booking.showing.startsAt)}</p>
    <p>Tổng cộng: <strong>${moneyFormatter.format(booking.totalAmountVnd)} đ</strong> (${booking.ticketCount} vé)</p>
    <h3>Danh sách mã vé điện tử</h3>
    <ul>${ticketLinesHtml}</ul>
  `;
  return sendEmail({
    to: email,
    subject,
    text,
    html,
    missingConfigMessage: 'Chưa cấu hình SMTP hoặc Resend để gửi email vé điện tử.',
    failureMessage: 'Chưa gửi được email vé điện tử. Vui lòng thử lại.',
  });
}
