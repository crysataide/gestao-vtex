// Pedidos (OMS) das contas b2bqueirozam e b2bqueirozrr. Somente consulta.
// O cliente vem do mesmo pedido na conta principal b2bqueiroz (id sem QRZ-), como na integração ERP
// (vtexAPI get-order): nas contas de pedido o userProfileId vem oculto.
import { customerDocument } from '../frontend/src/app/domain/vtex-domain.ts';
import { MASTER_DATA_ACCOUNT, ORDER_ACCOUNTS, credentials } from './config.mjs';
import { ApiError, fromVtex } from './errors.mjs';
import { customersByUserId, getDoc, mapLimit } from './masterdata.mjs';
import { vtex } from './vtex.mjs';

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const MAX_PAGES = 30;

/** Id do pedido sempre com o prefixo QRZ- uma única vez (o operador pode digitar com ou sem). */
export function qrzId(value) {
  const s = str(value).replace(/[^A-Za-z0-9-]/g, '').slice(0, 64);
  const rest = /^qrz-/i.test(s) ? s.slice(4) : s;
  return rest ? `QRZ-${rest}` : '';
}

/** Marca como colisão o id presente em mais de uma conta. Devolve os ids em colisão. */
export function markCollisions(rows) {
  const accountsById = new Map();
  for (const r of rows) {
    const id = qrzId(r.orderId);
    if (!accountsById.has(id)) accountsById.set(id, new Set());
    accountsById.get(id).add(r.account);
  }
  const collisions = [...accountsById].filter(([, accs]) => accs.size > 1).map(([id]) => id);
  for (const r of rows) r.collision = collisions.includes(qrzId(r.orderId));
  return collisions;
}

export function accounts() {
  return {
    items: ORDER_ACCOUNTS.map((account) => (credentials(account)
      ? { account, available: true }
      : { account, available: false, message: 'credenciais não configuradas no backend.' })),
  };
}

function isoDate(value, end) {
  const d = str(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  return `${d}T${end ? '23:59:59.999' : '00:00:00.000'}Z`;
}

/**
 * Forma de pagamento pela mesma regra da integração ERP (vtexOrder:GetPaymentData, campo C5_XFORMA):
 * payments da 1ª transação; com mais de um pagamento, giftCard tem prioridade; senão vale o 1º.
 * group creditCard=CC, promissory=R$, instantPayment=PX, giftCard=BO. Condição: CC = "A" + parcelas,
 * BO = 3 últimos caracteres do giftCard em uso, demais = 001. A conferência da condição na SE4 é do ERP.
 */
export const PAYMENT_FORMS = { creditCard: 'CC', promissory: 'R$', instantPayment: 'PX', giftCard: 'BO' };

export function paymentOf(order) {
  const pays = order?.paymentData?.transactions?.[0]?.payments ?? [];
  if (!pays.length) return { code: '', group: '', name: '', condition: '', issue: 'Pedido sem pagamento na VTEX.' };
  const chosen = (pays.length > 1 && pays.find((p) => p?.group === 'giftCard')) || pays[0];
  const group = str(chosen?.group);
  const name = str(chosen?.paymentSystemName);
  const code = PAYMENT_FORMS[group] ?? '';
  if (!code) return { code: '', group, name, condition: '', issue: `Forma de pagamento não mapeada na integração ERP (group "${group || 'vazio'}").` };
  if (code === 'CC') {
    const n = Number(pays[0]?.installments) || 0;
    return n
      ? { code, group, name, condition: `A${String(n).padStart(2, '0')}`, issue: '' }
      : { code, group, name, condition: '', issue: 'Quantidade de parcelas zerada.' };
  }
  if (code === 'BO') {
    const inUse = (order?.paymentData?.giftCards ?? []).find((g) => g?.inUse);
    const cond = str(inUse?.id).slice(-3);
    return cond
      ? { code, group, name, condition: cond, issue: '' }
      : { code, group, name, condition: '', issue: 'Condição de pagamento selecionada não encontrada (giftCards em uso).' };
  }
  return { code, group, name, condition: '001', issue: '' };
}

export function paymentText(p) {
  if (!p.code) return p.issue;
  return [p.code, p.name, p.condition ? `cond. ${p.condition}` : '', p.issue].filter(Boolean).join(' · ');
}

/** Id do pedido na conta principal b2bqueiroz: o mesmo id, sem o prefixo QRZ-. */
export function mainOrderId(value) {
  return qrzId(value).slice(4);
}

/**
 * Documento e cliente pelo CL do userProfileId (a mesma chave da integração ERP: CL.userId).
 * `mainOrder` é o pedido lido na conta principal b2bqueiroz.
 */
export function customerOf(mainOrder, clsByUser) {
  const userId = str(mainOrder?.clientProfileData?.userProfileId);
  if (!userId) return { customerId: '', document: '', documentField: '', documentIssue: 'Pedido sem userProfileId na conta principal b2bqueiroz.' };
  const cls = clsByUser.get(userId) ?? [];
  if (cls.length > 1) return { customerId: '', document: '', documentField: '', documentIssue: `Mais de um CL com userId ${userId}.` };
  const d = customerDocument(cls[0]);
  return { customerId: str(cls[0]?.id), document: d.value, documentField: d.field, documentIssue: d.issue };
}

function row(account, o) {
  return {
    orderId: o.orderId,
    account,
    sequence: o.sequence,
    creationDate: o.creationDate,
    authorizedDate: o.authorizedDate,
    status: o.status,
    clientName: o.clientName ?? `${str(o.clientProfileData?.firstName)} ${str(o.clientProfileData?.lastName)}`.trim(),
    value: (typeof o.totalValue === 'number' ? o.totalValue : typeof o.value === 'number' ? o.value : 0) / 100,
  };
}

// Pedido em cache curto: a lista do OMS não traz cliente nem pagamento, só o GET do pedido.
// O cache guarda só os campos usados pelo painel (o pedido completo da VTEX tem dezenas de KB),
// tem limite de entradas e descarta as vencidas a cada gravação. Leituras simultâneas do mesmo
// pedido compartilham a mesma chamada.
const DETAIL_TTL_MS = 5 * 60 * 1000;
/** Pedidos lidos ao mesmo tempo na lista (cada um faz 2 leituras: conta do pedido e b2bqueiroz). */
const ORDER_PARALLEL = 10;
export const DETAIL_MAX = 500;
const details = new Map();
const inflight = new Map();

const pickKeys = (src, keys) => Object.fromEntries(keys.filter((k) => src?.[k] !== undefined).map((k) => [k, src[k]]));

/** Só o que lista, detalhe, documento e regra de pagamento usam. */
export function slimOrder(o) {
  if (!o || typeof o !== 'object') return o;
  return {
    ...pickKeys(o, ['orderId', 'sequence', 'status', 'creationDate', 'authorizedDate', 'value', 'totalValue', 'clientName']),
    clientProfileData: pickKeys(o.clientProfileData, ['firstName', 'lastName', 'email', 'corporateName', 'userProfileId']),
    shippingData: { address: pickKeys(o.shippingData?.address, ['receiverName', 'street', 'number', 'neighborhood', 'city', 'state', 'postalCode']) },
    items: (o.items ?? []).map((i) => pickKeys(i, ['refId', 'name', 'quantity', 'price', 'sellingPrice'])),
    paymentData: {
      transactions: (o.paymentData?.transactions ?? []).map((t) => ({ payments: (t.payments ?? []).map((x) => pickKeys(x, ['paymentSystemName', 'group', 'installments', 'value'])) })),
      giftCards: (o.paymentData?.giftCards ?? []).map((g) => pickKeys(g, ['id', 'inUse'])),
    },
  };
}

function remember(key, data) {
  const now = Date.now();
  for (const [k, v] of details) if (now - v.at >= DETAIL_TTL_MS) details.delete(k);
  details.delete(key);
  details.set(key, { at: now, data });
  while (details.size > DETAIL_MAX) details.delete(details.keys().next().value);
}

/** Tamanho atual do cache (para testes e diagnóstico). */
export const cacheSize = () => details.size;

/** fresh: ignora o cache (Atualizar da tela). */
async function orderDetail(account, orderId, fresh = false) {
  const key = `${account}|${orderId}`;
  const hit = details.get(key);
  if (!fresh && hit && Date.now() - hit.at < DETAIL_TTL_MS) return hit.data;
  if (inflight.has(key)) return inflight.get(key);
  const p = vtex(account, 'GET', `/oms/pvt/orders/${orderId}`)
    .then(({ data }) => {
      const slim = slimOrder(data);
      remember(key, slim);
      return slim;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}


/** Pedido na conta principal; erro vira texto para a coluna de documento. */
async function mainOrder(orderId, fresh = false) {
  const id = mainOrderId(orderId);
  try {
    return { order: await orderDetail(MASTER_DATA_ACCOUNT, id, fresh) };
  } catch (e) {
    if (e.status === 404) return { error: `Pedido ${id} não encontrado na conta principal ${MASTER_DATA_ACCOUNT}.` };
    return { error: `Pedido não lido na conta principal ${MASTER_DATA_ACCOUNT}: ${fromVtex(e, 'pedido', 'consulta').message}` };
  }
}

function customerFrom(main, clsByUser, clError) {
  if (main.error) return { customerId: '', document: '', documentField: '', documentIssue: main.error };
  if (clError) return { customerId: '', document: '', documentField: '', documentIssue: `CL não consultado: ${clError}` };
  return customerOf(main.order, clsByUser);
}

/**
 * Acrescenta a cada linha o cliente e o documento (pelo CL do userProfileId do pedido na b2bqueiroz)
 * e a forma de pagamento (regra do ERP, pelo pedido da conta da linha).
 */
async function enrich(rows, fulls, fresh = false) {
  // Pedido da conta (pagamento) e pedido na b2bqueiroz (cliente) são lidos juntos, até 10 de cada vez
  const both = await mapLimit(rows, ORDER_PARALLEL, async (r, i) => {
    const seller = fulls[i]?.paymentData
      ? Promise.resolve({ order: fulls[i] })
      : orderDetail(r.account, qrzId(r.orderId), fresh).then((order) => ({ order }), (e) => ({ error: fromVtex(e, 'pedido', 'consulta').message }));
    const [l, m] = await Promise.all([seller, mainOrder(r.orderId, fresh)]);
    return { l, m };
  });
  const loaded = both.map((b) => b.l);
  const mains = both.map((b) => b.m);
  let clsByUser = new Map();
  let clError = '';
  try {
    clsByUser = await customersByUserId(mains.map((m) => str(m.order?.clientProfileData?.userProfileId)).filter(Boolean));
  } catch (e) {
    clError = e.message;
  }
  rows.forEach((r, i) => {
    const l = loaded[i];
    Object.assign(r, customerFrom(mains[i], clsByUser, clError));
    if (l.error) {
      Object.assign(r, { paymentText: '', paymentIssue: `Pedido não carregado: ${l.error}` });
      return;
    }
    const p = paymentOf(l.order);
    Object.assign(r, { payment: p, paymentText: paymentText(p), paymentIssue: p.issue });
  });
  return rows;
}

function accountError(account, err) {
  const e = fromVtex(err, 'pedidos', 'consulta');
  return { account, code: e.code, message: e.message, ...(e.vtexStatus !== undefined ? { vtexStatus: e.vtexStatus } : {}) };
}

/**
 * Lista de pedidos de uma ou das duas contas. Com as duas, a página é dividida entre elas e ordenada por
 * data. Falha de uma conta vira accountErrors; se todas falham, a consulta falha.
 */
export async function list(query) {
  const op = { entity: 'pedidos', operation: 'consulta' };
  const selected = str(query.account).toLowerCase() || 'all';
  if (selected !== 'all' && !ORDER_ACCOUNTS.includes(selected)) throw new ApiError(400, 'INVALID_ACCOUNT', 'Conta VTEX não pesquisada pelo painel.', op);
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  if (page > MAX_PAGES) throw new ApiError(400, 'PAGE_LIMIT', 'O OMS da VTEX só pagina até 30 páginas. Refine os filtros.', op);
  const sort = ['creationDate,asc', 'creationDate,desc'].includes(str(query.sort)) ? str(query.sort) : 'creationDate,desc';
  const name = str(query.name).slice(0, 100);
  const document = str(query.document).replace(/\D/g, '');
  const orderId = qrzId(query.orderId);
  const fresh = str(query.fresh) === '1';

  // Texto livre (q) do OMS: e-mail do cliente (pelo ID do CL), documento ou nome
  let q = '';
  if (str(query.customerId)) {
    const cl = await getDoc('CL', str(query.customerId));
    if (!cl) throw new ApiError(404, 'NOT_FOUND', 'Cliente (CL) não encontrado para o filtro de ID do cliente.', op);
    q = str(cl.email);
    if (!q) throw new ApiError(422, 'CUSTOMER_WITHOUT_EMAIL', 'O cliente informado não tem e-mail; não é possível filtrar os pedidos dele.', op);
  } else if (document) q = document;
  else if (name) q = name;

  const targets = selected === 'all' ? ORDER_ACCOUNTS : [selected];
  const perAccount = Math.max(1, Math.ceil(pageSize / targets.length));
  const from = isoDate(query.dateFrom, false);
  const to = isoDate(query.dateTo, true);
  const params = new URLSearchParams({ page: String(page), per_page: String(perAccount), orderBy: sort });
  if (from || to) params.set('f_creationDate', `creationDate:[${from || '2000-01-01T00:00:00.000Z'} TO ${to || '2100-01-01T00:00:00.000Z'}]`);
  if (str(query.status)) params.set('f_status', str(query.status).replace(/[^a-z,-]/gi, ''));
  if (q) params.set('q', q);

  const results = await Promise.all(targets.map(async (account) => {
    try {
      if (orderId) {
        try {
          const data = await orderDetail(account, orderId, fresh);
          return { account, list: data ? [data] : [], more: false, total: data ? 1 : 0 };
        } catch (e) {
          if (e.status === 404) return { account, list: [], more: false, total: 0 };
          throw e;
        }
      }
      const { data } = await vtex(account, 'GET', `/oms/pvt/orders?${params}`);
      const pages = Number(data?.paging?.pages) || 0;
      const total = Number(data?.paging?.total);
      return { account, list: Array.isArray(data?.list) ? data.list : [], more: page < Math.min(pages, MAX_PAGES), total: Number.isFinite(total) ? total : undefined };
    } catch (e) {
      return { account, error: accountError(account, e) };
    }
  }));

  const accountErrors = results.filter((r) => r.error).map((r) => r.error);
  if (accountErrors.length === targets.length) {
    const first = accountErrors[0];
    throw new ApiError(accountErrors.every((a) => a.code === 'VTEX_CONFIG') ? 503 : 502, 'VTEX_ALL_FAILED', 'Nenhuma conta VTEX respondeu à pesquisa de pedidos.', {
      ...op,
      details: accountErrors.map((a) => ({ severity: 'error', code: a.code, message: `${a.account}: ${a.message}` })),
      vtexStatus: first.vtexStatus,
    });
  }

  const found = results.filter((r) => !r.error).flatMap((r) => r.list.filter((o) => qrzId(o?.orderId)).map((o) => ({ account: r.account, o })));
  let items = await enrich(found.map((x) => row(x.account, x.o)), found.map((x) => x.o), fresh);
  // Nome e documento juntos: a VTEX filtra por um deles (q); o nome é conferido na página
  if (name && q && q !== name) items = items.filter((o) => str(o.clientName).toLowerCase().includes(name.toLowerCase()));
  const collisions = markCollisions(items);
  items.sort((a, b) => (sort === 'creationDate,asc' ? 1 : -1) * str(a.creationDate).localeCompare(str(b.creationDate)));

  // Total encontrado: soma do paging.total do OMS de cada conta consultada. Não há total exato quando
  // alguma conta falhou ou quando o nome é conferido na página (nome e documento juntos).
  const ok = results.filter((r) => !r.error);
  const exact = !accountErrors.length && !(name && q && q !== name) && ok.every((r) => r.total !== undefined);
  return {
    items,
    page,
    pageSize,
    total: exact ? ok.reduce((n, r) => n + r.total, 0) : undefined,
    totalNote: exact ? '' : accountErrors.length ? 'Total indisponível: houve falha em uma das contas.' : 'Total indisponível: o nome é conferido só nos pedidos carregados.',
    hasNext: !orderId && results.some((r) => r.more),
    collisions,
    accountErrors,
  };
}

/** Pedido completo de uma conta, só com os campos que a tela mostra. */
export async function get(account, id, fresh = false) {
  const op = { entity: 'pedido', operation: 'consulta' };
  const acc = str(account).toLowerCase();
  if (!ORDER_ACCOUNTS.includes(acc)) throw new ApiError(400, 'INVALID_ACCOUNT', 'Informe a conta do pedido (b2bqueirozam ou b2bqueirozrr).', op);
  const orderId = qrzId(id);
  if (!orderId) throw new ApiError(400, 'INVALID_ORDER', 'Informe o ID do pedido.', op);
  let o;
  try {
    o = (await orderDetail(acc, orderId, fresh)) ?? {};
  } catch (e) {
    if (e.status === 404) throw new ApiError(404, 'NOT_FOUND', `Pedido ${orderId} não encontrado na conta ${acc}.`, op);
    throw fromVtex(e, 'pedido', 'consulta');
  }
  const pick = (src, keys) => Object.fromEntries(keys.filter((k) => src?.[k] !== undefined).map((k) => [k, src[k]]));
  const main = await mainOrder(orderId, fresh);
  const userId = str(main.order?.clientProfileData?.userProfileId);
  let clsByUser = new Map();
  let clError = '';
  try {
    if (userId) clsByUser = await customersByUserId([userId]);
  } catch (e) {
    clError = e.message;
  }
  const customer = customerFrom(main, clsByUser, clError);
  const p = paymentOf(o);
  const item = {
    ...pick(o, ['orderId', 'sequence', 'status', 'creationDate', 'authorizedDate']),
    account: acc,
    value: typeof o.value === 'number' ? o.value / 100 : 0,
    clientProfileData: { ...pick(o.clientProfileData, ['firstName', 'lastName', 'email', 'corporateName']), userProfileId: userId },
    shippingData: { address: pick(o.shippingData?.address, ['receiverName', 'street', 'number', 'neighborhood', 'city', 'state', 'postalCode']) },
    items: (o.items ?? []).map((i) => pick(i, ['refId', 'name', 'quantity', 'price', 'sellingPrice'])),
    paymentData: { transactions: (o.paymentData?.transactions ?? []).map((t) => ({ payments: (t.payments ?? []).map((x) => pick(x, ['paymentSystemName', 'group', 'installments', 'value'])) })) },
    ...customer,
    payment: p,
    paymentText: paymentText(p),
  };
  return { item };
}
