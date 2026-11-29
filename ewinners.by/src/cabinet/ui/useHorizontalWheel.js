import { useEffect } from 'react'

/**
 * Горизонтальная прокрутка широкой таблицы колесом мыши.
 *
 * В таблицах кабинета много колонок, и обёртка `.cab-table-wrap` обычно шире
 * экрана. Обычное колесо листало страницу вниз, поэтому крайние колонки было
 * видно только через нижний скроллбар. Здесь вертикальное колесо над таблицей
 * двигает её влево-вправо, а на краях прокрутка снова отдаётся странице —
 * чтобы таблица не «залипала».
 *
 * @param {import('react').RefObject<HTMLElement>} ref обёртка таблицы
 */
export default function useHorizontalWheel(ref) {
  useEffect(() => {
    const el = ref.current
    if (!el) return undefined

    function onWheel(event) {
      // Ctrl — масштаб, Shift — горизонтальная прокрутка браузера: не мешаем.
      if (event.ctrlKey || event.shiftKey) return
      const delta = event.deltaY
      if (!delta) return
      const max = el.scrollWidth - el.clientWidth
      if (max <= 1) return

      const canScrollLeft = delta < 0 && el.scrollLeft > 0
      const canScrollRight = delta > 0 && el.scrollLeft < max
      if (!canScrollLeft && !canScrollRight) return

      event.preventDefault()
      el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + delta))
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref])
}
