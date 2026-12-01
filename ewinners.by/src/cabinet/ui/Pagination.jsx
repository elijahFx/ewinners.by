import { ChevronLeft, ChevronRight } from 'lucide-react'

const PER_PAGE_OPTIONS = [40, 60, 100, 150]

function pageNumbers(page, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const pages = new Set([1, totalPages, page, page - 1, page + 1])
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b)
  const withDots = []
  for (const p of sorted) {
    const prev = withDots[withDots.length - 1]
    if (prev && p - prev > 1) withDots.push('…')
    withDots.push(p)
  }
  return withDots
}

export default function Pagination({
  page,
  totalPages,
  totalItems,
  perPage = 40,
  perPageOptions = PER_PAGE_OPTIONS,
  onChange,
  onPerPageChange,
  label = 'Строк',
}) {
  // Скрываем блок только для коротких таблиц. Если пользователь выбрал
  // 60/100/150, селектор должен оставаться доступным даже на одной странице.
  if (totalItems <= PER_PAGE_OPTIONS[0] && perPage === PER_PAGE_OPTIONS[0]) return null

  const from = (page - 1) * perPage + 1
  const to = Math.min(page * perPage, totalItems)

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-3 text-xs text-[#9db8d4]">
      <div className="flex flex-wrap items-center gap-3">
        <span>
          {label} {from}–{to} из {totalItems}
        </span>
        {onPerPageChange ? (
          <label className="flex items-center gap-2">
            <span>На странице</span>
            <select
              className="cab-select"
              style={{ minHeight: 32, padding: '0 8px' }}
              value={perPage}
              onChange={(e) => onPerPageChange(Number(e.target.value))}
            >
              {perPageOptions.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          className="cab-btn ghost"
          style={{ minHeight: 32, padding: '0 10px' }}
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          aria-label="Предыдущая страница"
        >
          <ChevronLeft className="size-4" />
        </button>
        {pageNumbers(page, totalPages).map((p, index) =>
          p === '…' ? (
            <span key={`dots-${index}`} className="px-1">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              className={`cab-btn ${p === page ? 'primary' : 'ghost'}`}
              style={{ minHeight: 32, padding: '0 10px', minWidth: 34 }}
              onClick={() => onChange(p)}
            >
              {p}
            </button>
          ),
        )}
        <button
          type="button"
          className="cab-btn ghost"
          style={{ minHeight: 32, padding: '0 10px' }}
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
          aria-label="Следующая страница"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  )
}
