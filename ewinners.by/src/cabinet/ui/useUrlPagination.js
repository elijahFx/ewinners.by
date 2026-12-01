import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'

/** Сколько строк можно показать на одной странице. */
export const PER_PAGE_OPTIONS = [40, 60, 100, 150]
export const DEFAULT_PER_PAGE = 40

/**
 * Пагинация списка с сохранением страницы и размера страницы в URL.
 *
 * По умолчанию — 40 строк. Параметры можно задать свои (`page`/`perPage`,
 * `invoicesPage`/`invoicesPerPage` и т.п.), чтобы на странице с несколькими
 * таблицами они не конфликтовали.
 */
export default function useUrlPagination(
  items,
  { param = 'page', perPage: defaultPerPage = DEFAULT_PER_PAGE, resetKey } = {},
) {
  const [searchParams, setSearchParams] = useSearchParams()
  const perPageParam =
    param === 'page' ? 'perPage' : `${param.replace(/Page$/, '')}PerPage`

  const totalItems = items.length
  const rawPerPage = Number(searchParams.get(perPageParam))
  const perPage = PER_PAGE_OPTIONS.includes(rawPerPage) ? rawPerPage : defaultPerPage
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

  function setPerPage(nextPerPage) {
    const next = PER_PAGE_OPTIONS.includes(Number(nextPerPage))
      ? Number(nextPerPage)
      : DEFAULT_PER_PAGE
    const nextParams = new URLSearchParams(searchParams)
    // 40 — значение по умолчанию, его в URL не дублируем.
    if (next === DEFAULT_PER_PAGE) nextParams.delete(perPageParam)
    else nextParams.set(perPageParam, String(next))
    // При смене размера страницы всегда возвращаемся на первую.
    nextParams.delete(param)
    setSearchParams(nextParams, { replace: true })
  }

  // Страница из URL может стать больше количества страниц после фильтрации.
  useEffect(() => {
    if (requestedPage > totalPages || searchParams.get(param) === '0') {
      setPage(totalPages)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedPage, totalPages, param])

  // Невалидный размер страницы в URL приводим к значению по умолчанию.
  useEffect(() => {
    if (searchParams.get(perPageParam) && !PER_PAGE_OPTIONS.includes(rawPerPage)) {
      setPerPage(DEFAULT_PER_PAGE)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawPerPage, perPageParam])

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
    perPageOptions: PER_PAGE_OPTIONS,
    setPage,
    setPerPage,
  }
}
