import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, RefreshCw } from 'lucide-react'
import { api } from '../../api'
import { DIRECTIONS, useDirection } from '../../DirectionContext'
import Pagination from '../../ui/Pagination'
import useUrlPagination from '../../ui/useUrlPagination'

function localDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** По умолчанию — прошлый календарный месяц: чаще всего акты нужны за него. */
function previousMonthRange() {
  const now = new Date()
  const first = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const last = new Date(now.getFullYear(), now.getMonth(), 0)
  return { from: localDate(first), to: localDate(last) }
}

function money(v) {
  return `${Number(v || 0).toLocaleString('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} BYN`
}

const fieldClass =
  'mt-1.5 h-10 w-full rounded-lg border border-transparent bg-white/[0.06] px-3 text-sm font-medium text-[#f3f8ff] outline-none focus:bg-white/[0.09] focus:ring-2 focus:ring-[#4ea8ff]/35'

const cardClass = 'rounded-2xl border border-white/[0.06] bg-[#0b1f3a] p-4'

/**
 * Кастомные акты по клиентам.
 *
 * Сумма считается не по списаниям с баланса, а по заказам SalesRender:
 * берутся заказы, у которых «Дата апрува» попадает в период.
 * С апсейлом/кроссейлом — 5 BYN за заказ, без них — 3 BYN.
 */
export default function AdminActsPage() {
  const { direction } = useDirection()
  const directionLabel = DIRECTIONS.find((d) => d.code === direction)?.label || 'КЦ'
  const [period, setPeriod] = useState(previousMonthRange)
  const [data, setData] = useState(null)
  const [selected, setSelected] = useState({})
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [result, setResult] = useState(null)

  // Смена направления — другой набор клиентов, старый расчёт больше не нужен.
  useEffect(() => {
    setData(null)
    setSelected({})
    setResult(null)
    setError('')
    setMessage('')
  }, [direction])

  const items = data?.items || []
  const { page, pageItems, totalPages, totalItems, perPage, setPage, setPerPage } = useUrlPagination(items, {
    resetKey: data?.period?.label,
  })

  const allSelected = items.length > 0 && items.every((item) => selected[item.companyId] !== false)
  const chosen = useMemo(
    () => items.filter((item) => selected[item.companyId] !== false),
    [items, selected],
  )
  const chosenAmount = chosen.reduce((sum, item) => sum + Number(item.amount || 0), 0)

  async function calculate() {
    if (!period.from || !period.to) {
      setError('Укажите начало и конец периода')
      return
    }
    setLoading(true)
    setError('')
    setMessage('')
    setResult(null)
    try {
      const params = new URLSearchParams({
        from: period.from,
        to: period.to,
        direction,
      })
      const res = await api(`/api/admin/acts/preview?${params.toString()}`)
      setData(res)
      const next = {}
      for (const item of res.items || []) next[item.companyId] = true
      setSelected(next)
    } catch (err) {
      setError(err.message)
      setData(null)
    } finally {
      setLoading(false)
    }
  }

  async function generate() {
    if (!chosen.length) {
      setError('Выберите хотя бы одного клиента')
      return
    }
    const ok = window.confirm(
      `Сформировать акты за ${data.period.label} для ${chosen.length} клиент(ов) на ${money(chosenAmount)}?`,
    )
    if (!ok) return

    setGenerating(true)
    setError('')
    setMessage('')
    setResult(null)
    try {
      const res = await api('/api/admin/acts/generate', {
        method: 'POST',
        body: {
          from: period.from,
          to: period.to,
          companyIds: chosen.map((item) => item.companyId),
        },
      })
      setResult(res)
      const created = res.created || 0
      const updated = res.updated || 0
      setMessage(`Готово: создано ${created}, обновлено ${updated}. Документы — в разделе «Документы».`)
    } catch (err) {
      setError(err.message)
    } finally {
      setGenerating(false)
    }
  }

  function toggle(companyId) {
    setSelected((prev) => ({ ...prev, [companyId]: prev[companyId] === false }))
  }

  function toggleAll() {
    const next = {}
    for (const item of items) next[item.companyId] = !allSelected
    setSelected(next)
  }

  return (
    <div className="space-y-5 text-[#f3f8ff]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 flex items-center gap-2 text-[28px] font-bold leading-tight text-white">
            <FileText size={26} />
            Акты по клиентам · {directionLabel}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-[#9db8d4]">
            Расчёт по заказам SalesRender за произвольный период: берутся заказы, у которых
            «Дата апрува» попадает в выбранные даты. Заказ с апсейлом или кроссейлом — 5 BYN,
            без них — 3 BYN. Акты сохраняются в «Документы» клиента и видны админу.
          </p>
        </div>
        <Link className="cab-btn ghost" to="/cabinet/admin/documents" style={{ minHeight: 38 }}>
          Документы
        </Link>
      </div>

      <div className={cardClass}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs font-bold uppercase tracking-wide text-[#9db8d4]">
            С
            <input
              type="date"
              className={fieldClass}
              value={period.from}
              onChange={(e) => setPeriod((prev) => ({ ...prev, from: e.target.value }))}
            />
          </label>
          <label className="block text-xs font-bold uppercase tracking-wide text-[#9db8d4]">
            По
            <input
              type="date"
              className={fieldClass}
              value={period.to}
              onChange={(e) => setPeriod((prev) => ({ ...prev, to: e.target.value }))}
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              className="cab-btn primary"
              style={{ minHeight: 40 }}
              onClick={calculate}
              disabled={loading || generating}
            >
              <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Считаем по CRM…' : 'Рассчитать'}
            </button>
          </div>
          <div className="flex items-end text-xs text-[#9db8d4]">
            Расчёт занимает 20–60 секунд: читаем заказы из SalesRender.
          </div>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-400/20 bg-[#3a1218] px-4 py-3 text-sm text-[#ffb4b4]">
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="rounded-xl border border-[#7dffc2]/20 bg-[#0c2a1f] px-4 py-3 text-sm text-[#a8ffd4]">
          {message}
        </div>
      ) : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className={cardClass}>
              <div className="text-xs font-bold uppercase tracking-wide text-[#9db8d4]">Заказов в периоде</div>
              <div className="mt-2 text-xl font-bold text-white">{data.ordersChecked}</div>
              <div className="mt-1 text-xs text-[#9db8d4]">
                период {data.period.label} · CRM {data.ordersInCrm}
              </div>
            </div>
            <div className={cardClass}>
              <div className="text-xs font-bold uppercase tracking-wide text-[#9db8d4]">С повышением чека</div>
              <div className="mt-2 text-xl font-bold text-[#8fd2ff]">{data.totals.extra}</div>
              <div className="mt-1 text-xs text-[#9db8d4]">по 5 BYN</div>
            </div>
            <div className={cardClass}>
              <div className="text-xs font-bold uppercase tracking-wide text-[#9db8d4]">Без повышения чека</div>
              <div className="mt-2 text-xl font-bold text-[#ffd58a]">{data.totals.base}</div>
              <div className="mt-1 text-xs text-[#9db8d4]">по 3 BYN</div>
            </div>
            <div className={cardClass}>
              <div className="text-xs font-bold uppercase tracking-wide text-[#9db8d4]">Сумма актов</div>
              <div className="mt-2 text-xl font-bold text-[#7dffc2]">{money(data.totals.amount)}</div>
              <div className="mt-1 text-xs text-[#9db8d4]">клиентов: {data.items.length}</div>
            </div>
          </div>

          {data.truncated ? (
            <div className="rounded-xl border border-amber-400/20 bg-[#2a2110] px-4 py-3 text-sm text-[#ffd58a]">
              Заказов больше, чем удалось выгрузить — сузьте период, иначе сумма будет неполной.
            </div>
          ) : null}

          {data.unmappedProjects?.length ? (
            <div className="rounded-xl border border-amber-400/20 bg-[#2a2110] px-4 py-3 text-sm text-[#ffd58a]">
              Не привязаны к клиентам кабинета и в акт не попали:{' '}
              {data.unmappedProjects.slice(0, 6).map((p, i) => (
                <span key={`${p.projectId}-${i}`}>
                  {i ? ', ' : ''}
                  {p.projectName} ({p.orders})
                </span>
              ))}
              . Проверьте «ID проекта в SR» у клиента.
            </div>
          ) : null}

          <div className="overflow-x-auto rounded-2xl border border-white/[0.06] bg-[#0b1f3a]">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead className="bg-[#071529] text-xs uppercase tracking-wide text-[#9db8d4]">
                <tr>
                  <th className="px-3 py-3">
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                  </th>
                  <th className="px-3 py-3 font-bold">Клиент</th>
                  <th className="px-3 py-3 font-bold">Проекты</th>
                  <th className="px-3 py-3 font-bold">Заказов</th>
                  <th className="px-3 py-3 font-bold">С апс/кросс</th>
                  <th className="px-3 py-3 font-bold">Без</th>
                  <th className="px-3 py-3 font-bold">Сумма</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item) => (
                  <tr key={item.companyId} className="border-t border-white/[0.06] align-top">
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        checked={selected[item.companyId] !== false}
                        onChange={() => toggle(item.companyId)}
                      />
                    </td>
                    <td className="px-3 py-3 font-medium text-white">{item.companyName}</td>
                    <td className="max-w-[280px] px-3 py-3 text-xs text-[#9db8d4]">
                      {item.projects.map((p) => (
                        <div key={p.projectId || p.projectName}>
                          {p.projectName}: {p.extra + p.base} ({money(p.amount)})
                        </div>
                      ))}
                    </td>
                    <td className="px-3 py-3 text-[#cfe6ff]">{item.orders}</td>
                    <td className="px-3 py-3 text-[#8fd2ff]">{item.extra}</td>
                    <td className="px-3 py-3 text-[#ffd58a]">{item.base}</td>
                    <td className="px-3 py-3 font-semibold text-[#7dffc2]">{money(item.amount)}</td>
                  </tr>
                ))}
                {!items.length ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-10 text-center text-[#9db8d4]">
                      За выбранный период заказов с датой апрува нет
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={totalPages} totalItems={totalItems} perPage={perPage} onPerPageChange={setPerPage} onChange={setPage} label="Клиентов" />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-[#9db8d4]">
              Выбрано {chosen.length} из {items.length} · {money(chosenAmount)}
            </div>
            <button
              type="button"
              className="cab-btn primary"
              style={{ minHeight: 40 }}
              onClick={generate}
              disabled={generating || loading || !chosen.length}
            >
              {generating ? 'Формируем PDF…' : 'Сформировать акты'}
            </button>
          </div>

          {result ? (
            <div className={cardClass}>
              <div className="text-sm font-bold text-white">
                Результат: создано {result.created}, обновлено {result.updated}
              </div>
              <div className="mt-2 space-y-1 text-xs text-[#9db8d4]">
                {result.results.map((row) => (
                  <div key={row.companyId}>
                    {row.companyName || `Клиент ${row.companyId}`}:{' '}
                    {row.skipped
                      ? row.reason === 'no_orders'
                        ? 'заказов нет — пропущен'
                        : 'пропущен'
                      : `${row.number} · ${money(row.amount)}`}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
