import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * Пагинация списка с сохранением страницы в URL.
 *
 * Одна страница — 40 строк. Параметр можно задать свой (`page`, `invoicesPage`
 * и т.п.), чтобы на странице с несколькими таблицами они не конфликтовали.
 */
export default function useUrlPagination(
  items,
  { param = 'page', perPage = 40, resetKey } = {},
) {
  const [searchParams, setSearchParams] = useSearchParams()
  const totalItems = items.length
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage))
  const rawPage = Number(searchParams.get(param))
  const requestedPage = Number.isFinite(rawPage) && rawPage > 0 ? Math.trunc(rawPage) : 1
  const page = Math.min(requestedPage, totalPages)

  const lastResetKey = useRef(resetKey)
  const lastParam = useRef(param)

  function setPage(nextPage) {
    const next = Math.min(Math.max(1, Number(nextPage) || 1), totalPages)
    const nextParams = new URLSearchParams(searchParams)
    if (next <= 1) nextParams.delete(param)
    else nextParams.set(param, String(next))
    setSearchParams(nextParams, { replace: true })
  }

  // Страница из URL может стать больше количества страниц после фильтрации.
  useEffect(() => {
    if (requestedPage > totalPages || searchParams.get(param) === '0') {
      setPage(totalPages)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedPage, totalPages, param])

  // При смене фильтра/поиска возвращаемся на первую страницу.
  useEffect(() => {
    if (resetKey === undefined) return
    if (lastResetKey.current === resetKey) return
    lastResetKey.current = resetKey
    setPage(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey])

  useEffect(() => {
    if (lastParam.current === param) return
    lastParam.current = param
    setPage(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param])

  const start = (page - 1) * perPage
  return {
    page,
    pageItems: items.slice(start, start + perPage),
    totalPages,
    totalItems,
    perPage,
    setPage,
  }
}
