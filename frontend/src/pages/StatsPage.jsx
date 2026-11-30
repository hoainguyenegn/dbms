import { useState, useEffect } from 'react'
import { useAuth } from '../context/useAuth'
import './StatsPage.css'

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')
const formatNumber = value => Number(value || 0).toLocaleString('vi-VN')
const formatCurrency = value => `${formatNumber(value)} đ`
const formatDate = value => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
const initialFilters = { from: '', to: '', eventId: '', showingId: '', ticketTypeId: '' }
const filterFields = [
  { key: 'from', label: 'Từ ngày', type: 'date' },
  { key: 'to', label: 'Đến ngày', type: 'date' },
  { key: 'eventId', label: 'ID sự kiện', type: 'number', placeholder: 'VD: 1' },
  { key: 'showingId', label: 'ID buổi', type: 'number', placeholder: 'VD: 1' },
  { key: 'ticketTypeId', label: 'ID loại vé', type: 'number', placeholder: 'VD: 1' },
]

export default function StatsPage() {
  const { token, user, loading: authLoading, openAuthModal } = useAuth()
  const [filters, setFilters] = useState(initialFilters)
  const [request, setRequest] = useState({ query: '', revision: 0 })
  const [result, setResult] = useState(null)
  const isManager = user?.role === 'MANAGER'

  useEffect(() => {
    if (authLoading || !token || !isManager) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(`${API_URL}/api/admin/stats?${request.query}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        })
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Không thể tải thống kê.')
        if (!controller.signal.aborted) setResult({ request, token, data: body.stats })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ request, token, error: error.message })
      }
    }
    load()
    return () => controller.abort()
  }, [authLoading, token, isManager, request])

  if (authLoading) {
    return (
      <section className="stats-container">
        <div className="stats-alert info" role="status">Đang kiểm tra tài khoản…</div>
      </section>
    )
  }

  if (!isManager) {
    return (
      <section className="stats-container">
        <div className="stats-gate-card">
          <h1>Báo cáo dành cho quản lý</h1>
          <p>
            {user
              ? 'Tài khoản hiện tại không có quyền truy cập khu vực thống kê (yêu cầu vai trò MANAGER).'
              : 'Vui lòng đăng nhập bằng tài khoản quản lý để xem báo cáo đặt vé và doanh thu.'}
          </p>
          {!user && (
            <button type="button" className="stats-btn-primary" onClick={() => openAuthModal('login')}>
              Đăng nhập
            </button>
          )}
        </div>
      </section>
    )
  }

  const current = result?.request === request && result?.token === token
  const data = current ? result.data : null
  const error = current ? result.error : null
  const hasFilters = Object.values(filters).some(value => value !== '')

  function submit(event) {
    event.preventDefault()
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''))
    setRequest(previous => ({ query: params.toString(), revision: previous.revision + 1 }))
  }

  function resetFilters() {
    setFilters(initialFilters)
    setRequest(previous => ({ query: '', revision: previous.revision + 1 }))
  }

  function refresh() {
    setRequest(previous => ({ ...previous, revision: previous.revision + 1 }))
  }

  const totalCapacity = data ? data.details.reduce((sum, row) => sum + Number(row.capacity || 0), 0) : 0
  const avgOccupancy = totalCapacity > 0 ? (data.confirmedTickets / totalCapacity) * 100 : 0

  return (
    <section className="stats-container">
      <div className="stats-header">
        <div>
          <h1 className="stats-title">Thống kê đặt vé &amp; doanh thu</h1>
          <p className="stats-subtitle">
            Chỉ tính đơn đã xác nhận theo giá snapshot. Bộ lọc ngày áp dụng theo giờ bắt đầu buổi tổ chức, múi giờ Việt Nam (bao gồm cả ngày kết thúc).
          </p>
        </div>
        <div className="stats-header-actions">
          {hasFilters && (
            <button type="button" className="stats-btn-secondary" onClick={resetFilters}>
              Xóa bộ lọc
            </button>
          )}
          <button type="button" className="stats-btn-secondary" onClick={refresh} disabled={!current}>
            {!current ? 'Đang tải…' : 'Làm mới'}
          </button>
        </div>
      </div>

      <div className="stats-filter-card">
        <form className="stats-filter-form" onSubmit={submit}>
          {filterFields.map(({ key, label, type, placeholder }) => (
            <label key={key} className="stats-field">
              <span>{label}</span>
              <input
                className="stats-input"
                type={type}
                min={key.endsWith('Id') ? '1' : undefined}
                placeholder={placeholder}
                value={filters[key]}
                onChange={event => setFilters(previous => ({ ...previous, [key]: event.target.value }))}
              />
            </label>
          ))}
          <button type="submit" className="stats-btn-primary" disabled={!current}>
            Áp dụng / Làm mới
          </button>
        </form>
      </div>

      {!current && <div className="stats-alert info" role="status">Đang tải báo cáo thống kê…</div>}
      {error && <div className="stats-alert error" role="alert">Không tải được báo cáo: {error}</div>}

      {data && (
        <>
          <div className="stats-kpi-grid">
            <article className="stats-kpi-card">
              <span className="stats-kpi-label">Vé đã xác nhận</span>
              <strong className="stats-kpi-value tickets">{formatNumber(data.confirmedTickets)} vé</strong>
              <span className="stats-kpi-hint">Không tính phiếu đang giữ &amp; đơn đã hủy</span>
            </article>
            <article className="stats-kpi-card">
              <span className="stats-kpi-label">Tổng doanh thu</span>
              <strong className="stats-kpi-value revenue">{formatCurrency(data.totalRevenueVnd)}</strong>
              <span className="stats-kpi-hint">Tính theo đơn giá tại thời điểm chốt đơn</span>
            </article>
            <article className="stats-kpi-card">
              <span className="stats-kpi-label">Tỷ lệ lấp đầy</span>
              <strong className="stats-kpi-value occupancy">{totalCapacity > 0 ? `${avgOccupancy.toFixed(1)}%` : '—'}</strong>
              <span className="stats-kpi-hint">
                {totalCapacity > 0 ? `${formatNumber(data.confirmedTickets)} / ${formatNumber(totalCapacity)} chỗ phát hành` : 'Chưa có sức chứa phát hành'}
              </span>
            </article>
            <article className="stats-kpi-card">
              <span className="stats-kpi-label">Buổi chưa có đơn</span>
              <strong className="stats-kpi-value unbooked">{formatNumber(data.unbookedShowings.length)} buổi</strong>
              <span className="stats-kpi-hint">Các suất diễn chưa phát sinh đơn CONFIRMED</span>
            </article>
          </div>

          <div className="stats-section">
            <div className="stats-section-header">
              <h2 className="stats-section-title">Chi tiết theo sự kiện, buổi và loại vé</h2>
              <span className="stats-section-note">{formatNumber(data.details.length)} dòng dữ liệu</span>
            </div>
            <div className="stats-table-card">
              {data.details.length === 0 ? (
                <div className="stats-empty">Không có dữ liệu trong phạm vi đã chọn.</div>
              ) : (
                <table className="stats-table">
                  <thead>
                    <tr>
                      <th>Sự kiện</th>
                      <th>Buổi diễn</th>
                      <th>Bắt đầu</th>
                      <th>Loại vé</th>
                      <th className="stats-num">Vé xác nhận</th>
                      <th className="stats-num">Doanh thu</th>
                      <th className="stats-num">Lấp đầy</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.details.map(row => {
                      const pct = row.capacity ? Math.min(100, (row.confirmedTickets / row.capacity) * 100) : null
                      return (
                        <tr key={`${row.showingId}-${row.ticketTypeId ?? 'none'}`}>
                          <td>
                            <span className="stats-primary-text">{row.eventTitle}</span>
                            <span className="stats-id-tag">#{row.eventId}</span>
                          </td>
                          <td>
                            <span className="stats-code-badge">{row.showingCode}</span>
                            <span className="stats-id-tag">#{row.showingId}</span>
                          </td>
                          <td>{formatDate(row.startsAt)}</td>
                          <td>
                            {row.typeName ? (
                              <>
                                <span className="stats-type-badge">{row.typeName}</span>
                                <span className="stats-id-tag">#{row.ticketTypeId}</span>
                              </>
                            ) : (
                              <span className="stats-type-badge empty">Chưa có loại vé</span>
                            )}
                          </td>
                          <td className="stats-num">
                            <strong>{formatNumber(row.confirmedTickets)}</strong>
                            {row.capacity ? ` / ${formatNumber(row.capacity)}` : ''}
                          </td>
                          <td className="stats-num"><strong>{formatCurrency(row.totalRevenueVnd)}</strong></td>
                          <td className="stats-num">
                            {pct !== null ? (
                              <div className="stats-fill">
                                <div className="stats-fill-track">
                                  <div className="stats-fill-bar" style={{ width: `${pct}%` }} />
                                </div>
                                <span className="stats-fill-pct">{pct.toFixed(1)}%</span>
                              </div>
                            ) : '—'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="stats-section">
            <div className="stats-section-header">
              <h2 className="stats-section-title">Buổi chưa có đơn xác nhận ({formatNumber(data.unbookedShowings.length)})</h2>
              <span className="stats-section-note">Phiếu giữ vé và đơn đã hủy không được tính là đơn xác nhận.</span>
            </div>
            <div className="stats-table-card">
              {data.unbookedShowings.length === 0 ? (
                <div className="stats-empty">Không có buổi nào đáp ứng điều kiện trong phạm vi đã chọn.</div>
              ) : (
                <table className="stats-table">
                  <thead>
                    <tr>
                      <th>Mã buổi</th>
                      <th>Sự kiện</th>
                      <th>Địa điểm</th>
                      <th>Thời gian bắt đầu</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.unbookedShowings.map(row => (
                      <tr key={row.showingId}>
                        <td>
                          <span className="stats-code-badge">{row.showingCode}</span>
                          <span className="stats-id-tag">#{row.showingId}</span>
                        </td>
                        <td className="stats-primary-text">{row.eventTitle}</td>
                        <td>{row.venueName}</td>
                        <td>{formatDate(row.startsAt)}</td>
                        <td><span className="stats-unbooked-badge">Chưa có đơn</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
