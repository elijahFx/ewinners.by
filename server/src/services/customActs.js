import dayjs from 'dayjs';
import { query } from '../db.js';
import { generateActPdf } from './actPdf.js';
import { queueDocumentBackup } from './yandexBackup.js';
import { notifyCompanyUsers } from './notify.js';

/**
 * Кастомные акты по данным SalesRender.
 *
 * Считаем не по списаниям с баланса, а по заказам из CRM: берём все заказы,
 * у которых «Дата апрува» попадает в выбранный период, и тарифицируем каждый:
 *   есть апсейл или кроссейл → 5 BYN
 *   нет ни апсейла, ни кроссейла → 3 BYN
 *
 * Заказы не фильтруются по текущему статусу: заказ могли принять, а потом
 * отменить или доставить — услуга по обзвону уже оказана и в акт входит.
 */

const APPROVAL_FIELD = String(process.env.SALESRENDER_APPROVAL_FIELD || 'data_apruva')
  .replace(/[^\w]/g, '')
  .trim();

const PRICE_EXTRA = 5; // апсейл и/или кроссейл
const PRICE_BASE = 3; // без повышения чека

const PAGE_SIZE = 100;
// CRM отдаёт не больше 100 страниц на один фильтр, поэтому длинный период
// режем на части, пока в каждой не останется меньше 100 страниц.
const MAX_PAGES_PER_RANGE = 90;
const MAX_SPLIT_DEPTH = 6;
const PAGE_BATCH = 6; // параллельные запросы страниц
const CACHE_TTL_MS = 10 * 60 * 1000;

const CROSS_FIELDS = ['krossejl', 'crosssell', 'cross_sell', 'cross-sell', 'cross'];
const UPSELL_FIELDS = ['apseil', 'upsell', 'up_sell', 'up-sell', 'apsell'];

const ordersCache = new Map();

/** Период акта: даты, ISO-границы для CRM и подпись для PDF. */
export function resolveCustomActPeriod(from, to) {
  const start = dayjs(from);
  const end = dayjs(to);
  if (!start.isValid() || !end.isValid()) {
    throw new Error('Укажите период акта: дату начала и дату окончания');
  }
  const fromDate = start.format('YYYY-MM-DD');
  const toDate = end.format('YYYY-MM-DD');
  if (fromDate > toDate) {
    throw new Error('Дата начала периода позже даты окончания');
  }
  return {
    from: fromDate,
    to: toDate,
    fromIso: `${fromDate}T00:00:00+03:00`,
    toIso: `${toDate}T23:59:59+03:00`,
    label: `${start.format('DD.MM.YYYY')} — ${end.format('DD.MM.YYYY')}`,
  };
}

function salesrenderConfig() {
  const token = String(process.env.SALESRENDER_API_KEY || '').trim();
  if (!token) throw new Error('SALESRENDER_API_KEY не задан в .env');
  let cid = null;
  try {
    cid = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))?.cid || null;
  } catch {
    cid = null;
  }
  if (!cid) throw new Error('SALESRENDER_API_KEY не содержит ID компании SalesRender');
  return { token, url: `https://de.backend.salesrender.com/companies/${cid}/CRM` };
}

async function graphql(queryText) {
  const { token, url } = salesrenderConfig();
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: queryText }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json().catch(() => ({}));
  if (data.errors?.length) {
    const first = data.errors[0];
    throw new Error(`SalesRender API: ${first.message || 'ошибка запроса'}`);
  }
  if (!res.ok) throw new Error(`SalesRender HTTP ${res.status}`);
  return data.data;
}

function ordersQuery(page, range) {
  return `{
    ordersFetcher(
      filters: { include: { data: { dateTimeFields: {
        field: "${APPROVAL_FIELD}",
        filter: { gte: "${range.fromIso}", lte: "${range.toIso}" }
      } } } },
      pagination: { pageNumber: ${page}, pageSize: ${PAGE_SIZE} }
    ) {
      orders {
        id
        project { id name }
        status { id name }
        createdAt
        data {
          dateTimeFields { field { id name } value }
          booleanFields { field { id name } value }
        }
      }
      pageInfo { itemsCount pagesCount }
    }
  }`;
}

async function fetchPage(page, range) {
  const data = await graphql(ordersQuery(page, range));
  return data?.ordersFetcher || { orders: [], pageInfo: { itemsCount: 0, pagesCount: 0 } };
}

function isoBoundary(dayjsDate, endOfDay = false) {
  const date = dayjsDate.format('YYYY-MM-DD');
  return endOfDay ? `${date}T23:59:59+03:00` : `${date}T00:00:00+03:00`;
}

/** Делит период пополам по дням; null, если делить уже нечего. */
function splitRange(range) {
  const start = dayjs(range.fromIso.slice(0, 10));
  const end = dayjs(range.toIso.slice(0, 10));
  const days = end.diff(start, 'day');
  if (days < 1) return null;
  const middle = start.add(Math.floor(days / 2), 'day');
  return [
    { fromIso: isoBoundary(start), toIso: isoBoundary(middle, true) },
    { fromIso: isoBoundary(middle.add(1, 'day')), toIso: isoBoundary(end, true) },
  ];
}

async function fetchRange(range, depth = 0) {
  const first = await fetchPage(1, range);
  const total = Number(first.pageInfo?.itemsCount) || (first.orders?.length || 0);
  const pages = Math.ceil(total / PAGE_SIZE);

  if (pages > MAX_PAGES_PER_RANGE && depth < MAX_SPLIT_DEPTH) {
    const parts = splitRange(range);
    if (parts) {
      const [left, right] = await Promise.all([
        fetchRange(parts[0], depth + 1),
        fetchRange(parts[1], depth + 1),
      ]);
      return {
        orders: [...left.orders, ...right.orders],
        total,
        truncated: left.truncated || right.truncated,
      };
    }
  }

  const orders = [...(first.orders || [])];
  const pagesToFetch = Math.min(pages, MAX_PAGES_PER_RANGE);
  for (let startPage = 2; startPage <= pagesToFetch; startPage += PAGE_BATCH) {
    const nums = [];
    for (let p = startPage; p < startPage + PAGE_BATCH && p <= pagesToFetch; p += 1) {
      nums.push(p);
    }
    const batch = await Promise.all(nums.map((p) => fetchPage(p, range).catch(() => null)));
    for (const part of batch) {
      if (part?.orders?.length) orders.push(...part.orders);
    }
  }

  return { orders, total, truncated: pages > MAX_PAGES_PER_RANGE };
}

/** Все заказы периода с кэшем: предпросмотр и формирование PDF идут подряд. */
export async function fetchApprovedOrders(period) {
  const key = `${period.from}|${period.to}|${APPROVAL_FIELD}`;
  const hit = ordersCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const result = await fetchRange({ fromIso: period.fromIso, toIso: period.toIso });
  const value = {
    orders: result.orders,
    ordersCount: result.total,
    truncated: result.truncated,
  };
  ordersCache.set(key, { at: Date.now(), value });
  return value;
}

/** Проекты SalesRender → клиенты E-Winners (основной ID и дополнительные). */
async function loadProjectCompanies() {
  const rows = await query(
    `SELECT id, name, direction, salesrender_id AS project_id
       FROM companies
      WHERE salesrender_id IS NOT NULL AND salesrender_id <> ''
     UNION ALL
     SELECT c.id, c.name, c.direction, p.salesrender_id AS project_id
       FROM company_salesrender_projects p
       JOIN companies c ON c.id = p.company_id`,
  );
  const map = new Map();
  for (const row of rows) {
    const projectId = String(row.project_id || '').trim();
    if (!projectId) continue;
    map.set(projectId, {
      id: Number(row.id),
      name: row.name,
      direction: row.direction || 'kc',
    });
  }
  return map;
}

function booleanFieldNames(order) {
  return (order.data?.booleanFields || [])
    .filter((f) => f.value === true)
    .map((f) => String(f.field?.name || f.field?.id || '').toLowerCase());
}

function hasExtra(order) {
  const names = booleanFieldNames(order);
  return names.some((n) => CROSS_FIELDS.includes(n) || UPSELL_FIELDS.includes(n));
}

/**
 * Расчёт актов за период без записи в БД.
 *
 * Возвращает строку на каждого клиента: сколько заказов с повышением чека,
 * сколько без и сколько это стоит. Плюс разбивка по проектам SalesRender —
 * по ней видно, из какого проекта пришли заказы.
 */
export async function previewCustomActs({ from, to, direction = null } = {}) {
  const period = resolveCustomActPeriod(from, to);
  const { orders, ordersCount, truncated } = await fetchApprovedOrders(period);
  const projectCompanies = await loadProjectCompanies();

  const byCompany = new Map();
  const unmappedProjects = new Map();

  for (const order of orders) {
    const projectId = String(order.project?.id ?? '');
    const company = projectCompanies.get(projectId);
    if (!company) {
      const key = projectId || 'none';
      const entry = unmappedProjects.get(key) || {
        projectId: projectId || null,
        projectName: order.project?.name || 'Без проекта',
        orders: 0,
      };
      entry.orders += 1;
      unmappedProjects.set(key, entry);
      continue;
    }
    if (direction && company.direction !== direction) continue;

    let entry = byCompany.get(company.id);
    if (!entry) {
      entry = {
        companyId: company.id,
        companyName: company.name,
        direction: company.direction,
        extra: 0,
        base: 0,
        orders: 0,
        projects: new Map(),
      };
      byCompany.set(company.id, entry);
    }

    const extra = hasExtra(order);
    entry.orders += 1;
    if (extra) entry.extra += 1;
    else entry.base += 1;

    const projectKey = projectId || 'none';
    const project = entry.projects.get(projectKey) || {
      projectId: projectId || null,
      projectName: order.project?.name || '—',
      extra: 0,
      base: 0,
    };
    if (extra) project.extra += 1;
    else project.base += 1;
    entry.projects.set(projectKey, project);
  }

  const items = [...byCompany.values()]
    .map((entry) => {
      const total = entry.extra * PRICE_EXTRA + entry.base * PRICE_BASE;
      return {
        companyId: entry.companyId,
        companyName: entry.companyName,
        direction: entry.direction,
        orders: entry.orders,
        extra: entry.extra,
        base: entry.base,
        amount: Number(total.toFixed(2)),
        projects: [...entry.projects.values()]
          .map((p) => ({
            ...p,
            amount: Number((p.extra * PRICE_EXTRA + p.base * PRICE_BASE).toFixed(2)),
          }))
          .sort((a, b) => b.amount - a.amount),
      };
    })
    .sort((a, b) => a.companyName.localeCompare(b.companyName, 'ru'));

  const totals = items.reduce(
    (acc, item) => ({
      extra: acc.extra + item.extra,
      base: acc.base + item.base,
      orders: acc.orders + item.orders,
      amount: Number((acc.amount + item.amount).toFixed(2)),
    }),
    { extra: 0, base: 0, orders: 0, amount: 0 },
  );

  return {
    period,
    approvalField: APPROVAL_FIELD,
    prices: { extra: PRICE_EXTRA, base: PRICE_BASE },
    ordersChecked: orders.length,
    ordersInCrm: ordersCount,
    truncated,
    items,
    totals,
    unmappedProjects: [...unmappedProjects.values()].sort((a, b) => b.orders - a.orders),
  };
}

function customActNumber(period, companyId) {
  return `ACT-${period.from.replace(/-/g, '')}-${period.to.replace(/-/g, '')}-${Number(companyId)}`;
}

function actItemsFor(entry) {
  const items = [];
  if (entry.extra > 0) {
    items.push({
      name: 'Заказы с повышением чека',
      unit: 'шт',
      quantity: entry.extra,
      amount: Number((entry.extra * PRICE_EXTRA).toFixed(2)),
      isService: true,
    });
  }
  if (entry.base > 0) {
    items.push({
      name: 'Заказы без повышения чека',
      unit: 'шт',
      quantity: entry.base,
      amount: Number((entry.base * PRICE_BASE).toFixed(2)),
      isService: true,
    });
  }
  return items;
}

/**
 * Формирует PDF-акты за период по выбранным клиентам.
 *
 * Документ сохраняется в «Документы» клиента (type = act), повторный запуск
 * за тот же период и клиента пересобирает тот же PDF — без дублей.
 */
export async function generateCustomActs({ from, to, companyIds = [], notify = false } = {}) {
  const preview = await previewCustomActs({ from, to });
  const wanted = new Set((companyIds || []).map((id) => Number(id)).filter(Boolean));
  const selected = wanted.size
    ? preview.items.filter((item) => wanted.has(item.companyId))
    : preview.items;

  if (!selected.length) {
    return { created: 0, updated: 0, skipped: 0, results: [], period: preview.period };
  }

  const ids = selected.map((item) => item.companyId);
  const companies = await query(
    `SELECT id, name, unp, legal_address, direction FROM companies WHERE id IN (${ids.join(',')})`,
  );
  const companyById = new Map(companies.map((c) => [Number(c.id), c]));

  const results = [];
  let created = 0;
  let updated = 0;

  for (const entry of selected) {
    const company = companyById.get(entry.companyId);
    if (!company) {
      results.push({ companyId: entry.companyId, skipped: true, reason: 'company_not_found' });
      continue;
    }

    const items = actItemsFor(entry);
    if (!items.length) {
      results.push({ companyId: entry.companyId, skipped: true, reason: 'no_orders' });
      continue;
    }

    const number = customActNumber(preview.period, company.id);
    const title = `Акт оказанных услуг за период ${preview.period.label}`;
    const { filePath } = await generateActPdf({
      number,
      company: {
        id: company.id,
        name: company.name,
        unp: company.unp,
        legal_address: company.legal_address,
        direction: company.direction || 'kc',
      },
      items,
      periodStart: new Date(`${preview.period.from}T00:00:00+03:00`),
      periodEnd: new Date(`${preview.period.to}T23:59:59+03:00`),
      periodLabel: preview.period.label,
      total: entry.amount,
      createdAt: dayjs().format('DD.MM.YYYY'),
      direction: company.direction || 'kc',
      operationsCount: 0,
    });

    const existingRows = await query(
      `SELECT * FROM documents
        WHERE company_id = :company_id AND type = 'act' AND number = :number
        LIMIT 1`,
      { company_id: company.id, number },
    );
    const existing = existingRows[0] || null;
    let document;

    if (existing) {
      await query(
        `UPDATE documents
            SET file_path = :file_path, title = :title, amount = :amount, status = 'ready',
                period_from = :period_from, period_to = :period_to, created_at = CURRENT_TIMESTAMP
          WHERE id = :id`,
        {
          id: existing.id,
          file_path: filePath,
          title,
          amount: entry.amount,
          period_from: preview.period.from,
          period_to: preview.period.to,
        },
      );
      document = (await query('SELECT * FROM documents WHERE id = :id', { id: existing.id }))[0];
      updated += 1;
    } else {
      const result = await query(
        `INSERT INTO documents
          (company_id, type, number, title, amount, status, period_from, period_to, file_path)
         VALUES
          (:company_id, 'act', :number, :title, :amount, 'ready', :period_from, :period_to, :file_path)`,
        {
          company_id: company.id,
          number,
          title,
          amount: entry.amount,
          period_from: preview.period.from,
          period_to: preview.period.to,
          file_path: filePath,
        },
      );
      document = (await query('SELECT * FROM documents WHERE id = :id', { id: result.insertId }))[0];
      created += 1;
    }

    queueDocumentBackup(document);

    if (notify && !existing) {
      try {
        await notifyCompanyUsers(
          company.id,
          'Акт оказанных услуг за период',
          `Сформирован ${title} на сумму ${entry.amount.toFixed(2)} BYN. Документ доступен в разделе «Документы».`,
        );
      } catch (err) {
        console.warn('[кастомные акты] уведомление не отправлено:', err.message);
      }
    }

    results.push({
      companyId: company.id,
      companyName: company.name,
      number,
      amount: entry.amount,
      extra: entry.extra,
      base: entry.base,
      documentId: document.id,
      created: !existing,
      updated: Boolean(existing),
    });
  }

  return {
    period: preview.period,
    created,
    updated,
    skipped: results.filter((r) => r.skipped).length,
    results,
  };
}
