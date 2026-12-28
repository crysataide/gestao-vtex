// Backend do gestao-vtex: atende a tela em /api e é a única parte que chama a VTEX.
// Escuta só em 127.0.0.1 e só aceita chamadas de páginas das origens configuradas.
import { createServer } from 'node:http';
import { ALLOWED_ORIGINS, HOST, MASTER_DATA_ACCOUNT, ORDER_ACCOUNTS, PORT, missingCredentials } from './config.mjs';
import { ApiError, VtexError } from './errors.mjs';
import * as md from './masterdata.mjs';
import * as orders from './orders.mjs';
import * as deletion from './deletion.mjs';
import { vtex } from './vtex.mjs';

const MAX_BODY = 1024 * 1024;

function send(res, status, body, origin) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) };
  res.writeHead(status, headers);
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function cors(origin) {
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-PO-No-Message, X-PO-No-Count-Pending-Requests',
    // Página do Protheus (rede interna) chamando 127.0.0.1: exigido pelos navegadores Chromium
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Max-Age': '600',
  };
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new ApiError(413, 'BODY_TOO_LARGE', 'Requisição grande demais.');
    chunks.push(c);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Corpo da requisição não é um JSON válido.');
  }
}

/** Status da conexão: uma chamada leve por conta (Master Data na b2bqueiroz, OMS nas de pedidos). */
async function health() {
  const checks = await Promise.all([
    { account: MASTER_DATA_ACCOUNT, path: '/dataentities/CL/search?_fields=id', headers: { 'REST-Range': 'resources=0-1' } },
    ...ORDER_ACCOUNTS.map((account) => ({ account, path: '/oms/pvt/orders?per_page=1&page=1' })),
  ].map(async ({ account, path, headers }) => {
    const start = Date.now();
    try {
      await vtex(account, 'GET', path, { headers, tries: 1 });
      return { account, ok: true, latencyMs: Date.now() - start, vtexStatus: 200 };
    } catch (e) {
      return { account, ok: false, latencyMs: Date.now() - start, vtexStatus: e instanceof VtexError ? e.status : 0, configured: !(e instanceof VtexError && e.config) };
    }
  }));
  const failed = checks.filter((c) => !c.ok);
  const latencyMs = Math.max(...checks.map((c) => c.latencyMs));
  const status = failed.length === checks.length ? 'offline' : failed.length || latencyMs > 3000 ? 'degraded' : 'online';
  const message = status === 'online' ? 'Conectado à VTEX (b2bqueiroz, b2bqueirozam e b2bqueirozrr).'
    : checks.every((c) => c.configured === false) ? 'Credenciais VTEX não configuradas no backend.'
    : status === 'offline' ? 'Sem resposta da VTEX em nenhuma conta.'
    : failed.length ? `Falha na conta ${failed.map((f) => `${f.account} (${f.configured === false ? 'sem credencial' : f.vtexStatus || 'sem resposta'})`).join(', ')}.`
    : 'VTEX respondendo com lentidão.';
  return { status, message, latencyMs, checkedAt: new Date().toISOString(), accounts: checks };
}

async function route(method, path, query, req) {
  if (method === 'GET' && path === '/api/health') return [200, await health()];
  if (method === 'GET' && path === '/api/order-accounts') return [200, orders.accounts()];
  if (method === 'GET' && path === '/api/orders') return [200, await orders.list(query)];
  let m = path.match(/^\/api\/orders\/([^/]+)$/);
  if (method === 'GET' && m) return [200, await orders.get(query.account, decodeURIComponent(m[1]), query.fresh === '1')];

  m = path.match(/^\/api\/([a-z0-9-]+)(?:\/([^/]+))?(?:\/(relations|validate|delete-plan|delete))?$/);
  const entity = m && md.entityByPath(m[1]);
  if (entity) {
    const id = m[2] ? decodeURIComponent(m[2]) : '';
    const sub = m[3] ?? (id === 'validate' ? 'validate' : '');
    const docId = id === 'validate' ? '' : id;
    if (method === 'GET' && !docId) return [200, await md.list(entity, query)];
    if (method === 'GET' && docId && !sub) return [200, await md.getOne(entity, docId)];
    if (method === 'GET' && sub === 'relations') return [200, await md.relations(entity, docId)];
    if (method === 'POST' && sub === 'validate') return [200, await md.validate(entity, docId, await readJson(req))];
    if (method === 'POST' && !docId) return [201, await md.create(entity, await readJson(req))];
    if (method === 'GET' && docId && sub === 'delete-plan') return [200, await deletion.plan(entity, docId)];
    if (method === 'POST' && docId && sub === 'delete') return [200, await deletion.execute(entity, docId, await readJson(req))];
    if (method === 'DELETE') deletion.assertDeletable(entity);
    if (method === 'PATCH' && docId && !sub) return [200, await md.patch(entity, docId, await readJson(req))];
  }
  throw new ApiError(404, 'ROUTE_NOT_FOUND', 'Rota não encontrada.');
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  // Página de outra origem: recusada antes de qualquer chamada à VTEX
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return send(res, 403, new ApiError(403, 'ORIGIN_NOT_ALLOWED', `Origem ${origin} não autorizada. Inclua-a em GESTAOVTEX_ORIGINS.`).toJSON());
  }
  if (req.method === 'OPTIONS') return send(res, 204, undefined, origin);
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    const [status, body] = await route(req.method ?? 'GET', url.pathname, Object.fromEntries(url.searchParams), req);
    send(res, status, body, origin);
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', 'Falha inesperada no backend do gestao-vtex.');
    if (!(e instanceof ApiError)) console.error(`[erro] ${req.method} ${url.pathname}: ${e instanceof Error ? e.message : e}`);
    send(res, err.status, err.toJSON(), origin);
  }
});

const missing = missingCredentials();
if (missing.length) console.warn(`[aviso] Credenciais não configuradas: ${missing.join(', ')}. As chamadas dessas contas vão falhar.`);
server.listen(PORT, HOST, () => {
  console.log(`gestao-vtex backend em http://${HOST}:${PORT}/api (origens: ${ALLOWED_ORIGINS.join(', ')})`);
});
