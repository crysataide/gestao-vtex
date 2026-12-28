// Master Data da conta b2bqueiroz: consultas, vínculos, validações e gravações.
// As regras de campos (editáveis, de inclusão, obrigatórios) vêm do mesmo domínio usado pela tela.
import { ENTITIES, buildCreateBody, formatDocument, isActiveUser, normalizeValue, onlyDigits, validateFields } from '../frontend/src/app/domain/vtex-domain.ts';
import { MASTER_DATA_ACCOUNT, SCHEMAS } from './config.mjs';
import { ApiError, fromVtex } from './errors.mjs';
import { vtex } from './vtex.mjs';

const ACC = MASTER_DATA_ACCOUNT;
const MAX_WINDOW = 10000;
const LABEL = { CL: 'cliente (CL)', organizations: 'organização', cost_centers: 'centro de custo', b2b_users: 'usuário B2B', AD: 'endereço' };
/** Limite de cada busca de vínculos na tela de detalhe (uma página da VTEX). */
export const RELATION_LIMIT = 100;
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

export const entityLabel = (entity) => LABEL[entity] ?? entity;
export const entityByPath = (path) => Object.values(ENTITIES).find((e) => e.apiPath === path)?.name;

/** Id de documento só com letras, números e "-": impede alterar o caminho chamado na VTEX. */
export const isSafeId = (id) => /^[A-Za-z0-9-]{1,64}$/.test(str(id));

/** Valor para _where: sem aspas, parênteses, barra invertida nem curinga. */
const safeVal = (v) => str(v).replace(/["'()\\*\r\n]/g, '').slice(0, 100);

const schemaQuery = (entity) => (SCHEMAS[entity] ? `_schema=${SCHEMAS[entity]}` : '');

/** CL (v1) precisa da lista de campos; v2 aceita _all. AD usa _all, como a integração ERP (vtexAPI get-addresses). */
function fieldList(entity) {
  if (SCHEMAS[entity] || entity === 'AD') return '_all';
  return ENTITIES[entity].fields.filter((f) => !f.group).map((f) => f.name).join(',');
}

function qs(parts) {
  const q = parts.filter(Boolean).join('&');
  return q ? `?${q}` : '';
}

/** Documento por id (consistência forte). Não encontrado = null. */
export async function getDoc(entity, id) {
  if (!isSafeId(id)) return null;
  try {
    const { data } = await vtex(ACC, 'GET', `/dataentities/${entity}/documents/${id}${qs([`_fields=${fieldList(entity)}`, schemaQuery(entity)])}`);
    return data && typeof data === 'object' && data.id ? data : null;
  } catch (e) {
    if (e.status === 404) return null;
    throw fromVtex(e, entityLabel(entity), 'consulta');
  }
}

/** Busca (consistência eventual). REST-Range até 100 por chamada; total por REST-Content-Range. */
export async function search(entity, where, sort, from, size) {
  const path = `/dataentities/${entity}/search${qs([
    `_fields=${fieldList(entity)}`,
    where ? `_where=${encodeURIComponent(where)}` : '',
    sort ? `_sort=${encodeURIComponent(sort)}` : '',
    schemaQuery(entity),
  ])}`;
  try {
    const { data, headers } = await vtex(ACC, 'GET', path, { headers: { 'REST-Range': `resources=${from}-${from + size}` } });
    const items = Array.isArray(data) ? data.slice(0, size) : [];
    const range = headers.get('rest-content-range') ?? '';
    const total = Number(range.split('/')[1]);
    return { items, total: Number.isFinite(total) ? total : undefined };
  } catch (e) {
    throw fromVtex(e, entityLabel(entity), 'consulta');
  }
}

export async function findBy(entity, field, value) {
  if (!str(value)) return [];
  return (await search(entity, `${field}="${safeVal(value)}"`, '', 0, RELATION_LIMIT)).items;
}

/**
 * Endereços (AD) do cliente: AD.userId é o id do CL (integração ERP); cadastros feitos pela loja podem
 * usar o userId (VTEX ID) do CL, por isso os dois valores são procurados.
 */
export async function addressesOf(cl) {
  const keys = [...new Set([str(cl?.id), str(cl?.userId)].map(safeVal).filter(Boolean))];
  if (!keys.length) return { items: [], total: 0 };
  const r = await search('AD', keys.map((k) => `userId="${k}"`).join(' OR '), 'createdIn DESC', 0, RELATION_LIMIT);
  return { items: r.items, total: r.total ?? r.items.length };
}

/** Cliente dono do endereço: pelo id do CL ou, se não houver, pelo userId do CL. */
export async function customerOfAddress(ad) {
  const key = str(ad?.userId);
  if (!key) return null;
  return (await getDoc('CL', key)) ?? (await findBy('CL', 'userId', key))[0] ?? null;
}

/** Todos os documentos com field=value, paginando de 100 em 100 até max. complete=false quando passou de max. */
export async function findAllBy(entity, field, value, max = 500) {
  if (!str(value)) return { items: [], complete: true };
  const items = [];
  for (let from = 0; from < max; from += 100) {
    const page = await search(entity, `${field}="${safeVal(value)}"`, '', from, 100);
    items.push(...page.items);
    if (page.items.length < 100) return { items, complete: true };
  }
  return { items, complete: false };
}

/** CLs por userId (VTEX ID do pedido: clientProfileData.userProfileId), em lotes. Devolve Map userId → CLs. */
export async function customersByUserId(userIds) {
  const ids = [...new Set(userIds.map(safeVal).filter(Boolean))];
  const map = new Map(ids.map((id) => [id, []]));
  for (let i = 0; i < ids.length; i += 25) {
    const chunk = ids.slice(i, i + 25);
    const { items } = await search('CL', chunk.map((id) => `userId="${id}"`).join(' OR '), '', 0, 100);
    for (const cl of items) map.get(str(cl.userId))?.push(cl);
  }
  return map;
}

/** Filtros aceitos (lista do domínio). active=true é conferido na página: active ausente conta como ativo. */
function whereOf(entity, query) {
  const parts = [];
  let activeOnPage = false;
  for (const { name } of ENTITIES[entity].filters) {
    const v = safeVal(query[name]);
    if (!v) continue;
    const field = ENTITIES[entity].fields.find((f) => f.name === name);
    if (name === 'q') {
      const t = v.replace(/\s+/g, '*');
      const digits = onlyDigits(t);
      if (entity === 'CL' && digits.length >= 11 && digits === t) parts.push(`(document="${t}" OR corporateDocument="${t}")`);
      else if (entity === 'CL' && t.includes('@')) parts.push(`email="${t}"`);
      else if (entity === 'CL') parts.push(`(firstName=*${t}* OR lastName=*${t}* OR corporateName=*${t}*)`);
      else if (entity === 'organizations') parts.push(`(name=*${t}* OR tradeName=*${t}*)`);
      else parts.push(`name=*${t}*`);
    } else if (name === 'active') {
      if (v.toLowerCase() === 'false') parts.push('active=false');
      else activeOnPage = true;
    } else if (field && (field.type === 'cpf' || field.type === 'cnpj' || field.type === 'cep')) {
      parts.push(`${name}="${onlyDigits(v)}"`);
    } else {
      parts.push(`${name}="${v}"`);
    }
  }
  return { where: parts.join(' AND '), activeOnPage };
}

export async function list(entity, query) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const from = (page - 1) * pageSize;
  const op = { entity: entityLabel(entity), operation: 'consulta' };
  if (from + pageSize > MAX_WINDOW) throw new ApiError(400, 'PAGE_LIMIT', 'A VTEX só pagina até 10.000 registros. Refine os filtros.', op);
  const sort = str(query.sort) || ENTITIES[entity].defaultSort;
  if (!ENTITIES[entity].sortFields.some((s) => s.value === sort)) throw new ApiError(400, 'INVALID_SORT', 'Ordenação não permitida.', op);
  let { where, activeOnPage } = whereOf(entity, query);
  // Endereços de um cliente: aceita o id do CL e também o userId dele (ver addressesOf)
  if (entity === 'AD' && safeVal(query.userId)) {
    const cl = await getDoc('CL', safeVal(query.userId));
    const alt = safeVal(cl?.userId);
    if (alt && alt !== safeVal(query.userId)) where = where.replace(`userId="${safeVal(query.userId)}"`, `(userId="${safeVal(query.userId)}" OR userId="${alt}")`);
  }
  const { items, total } = await search(entity, where, sort, from, pageSize);
  return {
    items: activeOnPage ? items.filter(isActiveUser) : items,
    page,
    pageSize,
    total,
    hasNext: total !== undefined ? from + pageSize < total : items.length === pageSize,
    ...(activeOnPage ? { filteredOnPage: true } : {}),
  };
}

export async function getOne(entity, id) {
  const item = await getDoc(entity, id);
  if (!item) throw new ApiError(404, 'NOT_FOUND', 'Registro não encontrado na VTEX.', { entity: entityLabel(entity), operation: 'consulta' });
  return { item };
}

// ---------------------------------------------------------------------------------------------
// Vínculos
// ---------------------------------------------------------------------------------------------

/** Executa fn para cada item com no máximo `limit` chamadas simultâneas à VTEX, mantendo a ordem. */
export async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  }));
  return out;
}

/** Leituras simultâneas por consulta de vínculos (a VTEX aceita bem esse volume). */
const PARALLEL = 8;

const addUniq = (arr, doc) => {
  if (doc && !arr.some((x) => x.id === doc.id)) arr.push(doc);
};

/** Usuários B2B de todos os centros de custo com o mesmo CNPJ (a unicidade de vínculo ativo é por CNPJ). */
async function usersOfCnpj(cnpj) {
  if (!cnpj) return { users: [], costCenters: [] };
  const costCenters = await findBy('cost_centers', 'businessDocument', cnpj);
  const users = [];
  for (const list of await mapLimit(costCenters, PARALLEL, (cc) => findBy('b2b_users', 'costId', cc.id))) list.forEach((u) => addUniq(users, u));
  return { users, costCenters };
}

/** Registro e seus vínculos: clientes, organizações, centros de custo e usuários B2B. */
export async function relations(entity, id) {
  // Endereços podem apontar para o userId (VTEX ID) do cliente: o link abre o CL único com esse userId
  let item = await getDoc(entity, id);
  if (!item && entity === 'CL' && isSafeId(id)) {
    const byUser = await findBy('CL', 'userId', id);
    if (byUser.length === 1) item = byUser[0];
  }
  if (!item) throw new ApiError(404, 'NOT_FOUND', 'Registro não encontrado na VTEX.', { entity: entityLabel(entity), operation: 'consulta' });
  const customers = [];
  const organizations = [];
  const costCenters = [];
  const users = [];
  const peerUsers = [];
  const orgIds = [];

  if (entity === 'AD') {
    addUniq(customers, await customerOfAddress(item));
    return { item, customers, organizations, costCenters, users };
  }

  // Buscas independentes vão juntas; só o que depende de um resultado anterior espera por ele
  const docId = str(item.id);
  let addresses;
  if (entity === 'CL') {
    const [addr, mine] = await Promise.all([addressesOf(item), findBy('b2b_users', 'clId', docId)]);
    addresses = addr;
    customers.push(item);
    users.push(...mine);
    const ccIds = [...new Set([...users.map((u) => str(u.costId)), str(item.costCenterId)].filter(Boolean))];
    (await mapLimit(ccIds, PARALLEL, (ccId) => getDoc('cost_centers', ccId))).forEach((cc) => addUniq(costCenters, cc));
    const peersList = await mapLimit([...costCenters], PARALLEL, (cc) => usersOfCnpj(onlyDigits(cc.businessDocument)));
    for (const peers of peersList) {
      peers.users.filter((u) => str(u.clId) !== docId).forEach((u) => addUniq(peerUsers, u));
      peers.costCenters.forEach((c) => addUniq(costCenters, c));
    }
    orgIds.push(...users.map((u) => str(u.orgId)), ...costCenters.map((c) => str(c.organization)), str(item.organizationId));
  } else if (entity === 'organizations') {
    organizations.push(item);
    const [ccs, us, cls] = await Promise.all([findBy('cost_centers', 'organization', docId), findBy('b2b_users', 'orgId', docId), findBy('CL', 'organizationId', docId)]);
    costCenters.push(...ccs);
    users.push(...us);
    customers.push(...cls);
  } else if (entity === 'cost_centers') {
    const [peers, own, cls] = await Promise.all([usersOfCnpj(onlyDigits(item.businessDocument)), findBy('b2b_users', 'costId', docId), findBy('CL', 'costCenterId', docId)]);
    peers.users.forEach((u) => addUniq(users, u));
    peers.costCenters.forEach((c) => addUniq(costCenters, c));
    addUniq(costCenters, item);
    own.forEach((u) => addUniq(users, u));
    customers.push(...cls);
    orgIds.push(...costCenters.map((c) => str(c.organization)));
  } else if (entity === 'b2b_users') {
    users.push(item);
    const cc = await getDoc('cost_centers', str(item.costId));
    if (cc) {
      addUniq(costCenters, cc);
      const peers = await usersOfCnpj(onlyDigits(cc.businessDocument));
      peers.users.forEach((u) => addUniq(users, u));
      peers.costCenters.forEach((c) => addUniq(costCenters, c));
    }
    orgIds.push(str(item.orgId), ...costCenters.map((c) => str(c.organization)));
  }

  // Clientes dos usuários (até 50) e organizações referenciadas
  const clIds = entity === 'CL' ? [] : [...new Set(users.slice(0, 50).map((u) => str(u.clId)).filter((c) => c && !customers.some((x) => x.id === c)))];
  const oids = [...new Set(orgIds.filter((o) => o && !organizations.some((x) => x.id === o)))];
  const [cls, orgs] = await Promise.all([
    mapLimit(clIds, PARALLEL, (c) => getDoc('CL', c)),
    mapLimit(oids, PARALLEL, (o) => getDoc('organizations', o)),
  ]);
  cls.forEach((c) => addUniq(customers, c));
  orgs.forEach((o) => addUniq(organizations, o));
  return { item, customers, organizations, costCenters, users, ...(entity === 'CL' ? { peerUsers, addresses: addresses.items, addressTotal: addresses.total } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Regras de vínculo e duplicidade
// ---------------------------------------------------------------------------------------------

const ids = (docs) => docs.map((d) => d.id).join(', ');

/**
 * Relações e duplicidade conferidas na VTEX. Na edição, relações só são conferidas quando um campo de
 * relação muda: um registro antigo inconsistente ainda pode ter outros campos corrigidos, e nada novo é
 * gravado inconsistente.
 */
async function relationIssues(entity, final, mode, id, changed = []) {
  const touches = (...f) => mode === 'create' || f.some((x) => changed.includes(x));
  const issues = [];
  const err = (code, message, field, list) => issues.push({ severity: 'error', code, message, field, ...(list ? { ids: list } : {}) });
  const warn = (code, message, field) => issues.push({ severity: 'warning', code, message, field });

  if (entity === 'CL') {
    if (mode === 'create') {
      const byEmail = await findBy('CL', 'email', final.email);
      if (byEmail.length) err('DUPLICATE', `Já existe cliente com este e-mail (${ids(byEmail)}).`, 'email', byEmail.map((d) => d.id));
      for (const f of ['document', 'corporateDocument']) {
        const d = onlyDigits(final[f]);
        if (!d) continue;
        const dup = await findBy('CL', f, d);
        if (dup.length) err('DUPLICATE', `Já existe cliente com o documento ${formatDocument(d)} (${ids(dup)}).`, f, dup.map((x) => x.id));
      }
    }
    if (touches('organizationId', 'costCenterId')) {
      const org = str(final.organizationId) ? await getDoc('organizations', str(final.organizationId)) : null;
      const cc = str(final.costCenterId) ? await getDoc('cost_centers', str(final.costCenterId)) : null;
      if (str(final.organizationId) && !org) err('INVALID_RELATION', 'Organização informada não existe.', 'organizationId');
      if (str(final.costCenterId) && !cc) err('INVALID_RELATION', 'Centro de custo informado não existe.', 'costCenterId');
      if (cc && str(final.organizationId) && str(cc.organization) !== str(final.organizationId)) err('INVALID_RELATION', 'O centro de custo pertence a outra organização.', 'costCenterId');
      if (cc && !str(final.organizationId)) err('INVALID_RELATION', 'Informe a organização do centro de custo.', 'organizationId');
      if (cc && id) {
        const mine = await findBy('b2b_users', 'clId', id);
        if (!mine.some((u) => str(u.costId) === cc.id && isActiveUser(u))) warn('NO_ACTIVE_LINK', 'Não há usuário B2B ativo deste cliente para o centro de custo informado.', 'costCenterId');
      }
    }
  }

  if (entity === 'AD') {
    if (mode === 'create' && !(await getDoc('CL', str(final.userId)))) err('INVALID_RELATION', 'Cliente (CL) informado não existe. Informe o ID do cliente.', 'userId');
    if (touches('isMain') && final.isMain === true && str(final.userId)) {
      const others = (await findBy('AD', 'userId', final.userId)).filter((a) => a.id !== id && a.isMain === true);
      if (others.length) warn('OTHER_MAIN', `O cliente já tem endereço principal (${ids(others)}). Desmarque-o se este passar a ser o principal.`, 'isMain');
    }
  }

  if (entity === 'organizations') {
    const dup = (await findBy('organizations', 'name', final.name)).filter((o) => o.id !== id);
    if (dup.length) warn('POSSIBLE_DUPLICATE', `Já existe organização com este nome (${ids(dup)}).`, 'name');
    if (mode === 'edit' && touches('status') && str(final.status) !== 'active') {
      const act = (await findBy('b2b_users', 'orgId', id)).filter(isActiveUser);
      if (act.length) warn('ACTIVE_USERS', `A organização tem ${act.length} usuário(s) B2B ativo(s); eles deixarão de comprar.`, 'status');
    }
  }

  if (entity === 'cost_centers' && mode === 'create') {
    if (!(await getDoc('organizations', str(final.organization)))) err('INVALID_RELATION', 'Organização informada não existe.', 'organization');
    const d = onlyDigits(final.businessDocument);
    const dup = await findBy('cost_centers', 'businessDocument', d);
    if (dup.length) err('DUPLICATE', `Já existe centro de custo com o CNPJ ${formatDocument(d)} (${ids(dup)}).`, 'businessDocument', dup.map((x) => x.id));
  }

  if (entity === 'b2b_users' && touches('clId', 'orgId', 'costId', 'active', 'email')) {
    const cl = await getDoc('CL', str(final.clId));
    const org = await getDoc('organizations', str(final.orgId));
    const cc = await getDoc('cost_centers', str(final.costId));
    if (!cl) err('INVALID_RELATION', 'Cliente (clId) não existe.', 'clId');
    if (!org) err('INVALID_RELATION', 'Organização (orgId) não existe.', 'orgId');
    if (!cc) err('INVALID_RELATION', 'Centro de custo (costId) não existe.', 'costId');
    if (cc && org && str(cc.organization) !== org.id) err('INVALID_RELATION', 'O centro de custo pertence a outra organização.', 'costId');
    const cnpj = cc ? onlyDigits(cc.businessDocument) : '';
    if (cc && !cnpj) err('INVALID_RELATION', 'O centro de custo não tem CNPJ (businessDocument).', 'costId');
    if (cl && str(final.email) && str(cl.email).toLowerCase() !== str(final.email).toLowerCase()) warn('EMAIL_DIVERGENT', 'O e-mail difere do e-mail do cliente (CL).', 'email');
    if (cl && !onlyDigits(cl.corporateDocument) && onlyDigits(cl.document).length !== 14) warn('PF_WITH_B2B', 'O cliente não tem CNPJ; confira se é pessoa jurídica.', 'clId');
    if (org && org.status !== 'active') warn('ORG_NOT_ACTIVE', `A organização está ${str(org.status) || 'sem situação'}.`, 'orgId');
    if (mode === 'create') {
      const dup = (await findBy('b2b_users', 'email', final.email)).filter((u) => str(u.orgId) === str(final.orgId) && str(u.costId) === str(final.costId));
      if (dup.length) err('DUPLICATE', `Já existe usuário B2B com este e-mail neste centro de custo (${ids(dup)}).`, 'email', dup.map((x) => x.id));
    }
    // No máximo um vínculo ativo por CNPJ; conferido na inclusão ou quando muda active/costId. Inativar é sempre permitido.
    if (cnpj && touches('active', 'costId') && isActiveUser(final)) {
      const others = (await usersOfCnpj(cnpj)).users.filter((u) => u.id !== id && isActiveUser(u));
      if (others.length) {
        err('DUPLICATE_ACTIVE', `O CNPJ ${formatDocument(cnpj)} já tem usuário B2B ativo (${ids(others)}). Inative o vínculo existente antes de ativar ou incluir outro.`, 'active', others.map((u) => u.id));
      }
    }
  }
  return issues;
}

/** Bloqueios impedem a gravação; avisos exigem confirmação na tela. */
function assertAllowed(issues, acknowledged, entity, operation) {
  const first = issues.find((i) => i.severity === 'error');
  const op = { entity: entityLabel(entity), operation, details: issues };
  if (first) throw new ApiError(['DUPLICATE', 'DUPLICATE_ACTIVE'].includes(first.code) ? 409 : 422, first.code, first.message, op);
  if (issues.some((i) => i.severity === 'warning') && !acknowledged) {
    throw new ApiError(428, 'WARNINGS_NOT_ACKNOWLEDGED', 'Há avisos que precisam ser confirmados antes de gravar.', op);
  }
}

function field(entity, name) {
  return ENTITIES[entity].fields.find((f) => f.name === name);
}

/** Valor a gravar: vazio vira nulo; documentos só com dígitos; booleanos como booleanos. */
const clean = (entity, name, value) => normalizeValue(field(entity, name), value);

export async function validate(entity, id, body) {
  const mode = body?.mode === 'edit' ? 'edit' : 'create';
  const data = body?.data && typeof body.data === 'object' ? body.data : {};
  const issues = validateFields(entity, data, mode);
  if (issues.some((i) => i.severity === 'error')) return { issues };
  if (mode === 'edit') {
    const current = await getDoc(entity, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Registro não encontrado na VTEX.', { entity: entityLabel(entity), operation: 'validação' });
    const final = { ...current };
    for (const k of Object.keys(data)) final[k] = clean(entity, k, data[k]);
    issues.push(...(await relationIssues(entity, final, 'edit', id, Object.keys(data))));
  } else {
    issues.push(...(await relationIssues(entity, buildCreateBody(entity, data), 'create', '')));
  }
  return { issues };
}

// ---------------------------------------------------------------------------------------------
// Gravação
// ---------------------------------------------------------------------------------------------

const locks = new Set();
const recentCreates = new Map();
const RECENT_MS = 10 * 60 * 1000;

export async function withLock(key, entity, operation, fn) {
  if (locks.has(key)) throw new ApiError(409, 'LOCKED', 'Este registro está sendo gravado por outra solicitação. Aguarde e tente de novo.', { entity: entityLabel(entity), operation });
  locks.add(key);
  try {
    return await fn();
  } finally {
    locks.delete(key);
  }
}

/** Registro de gravação no console do backend: só nomes de campos, nunca valores nem cabeçalhos. */
export function audit(entity, id, operation, fields, status, result, requestId) {
  console.log(JSON.stringify({ at: new Date().toISOString(), entity, id, operation, fields, status, result, requestId }));
}

function naturalKey(entity, body) {
  if (entity === 'CL') return str(body.email).toLowerCase();
  if (entity === 'cost_centers') return onlyDigits(body.businessDocument);
  if (entity === 'b2b_users') return `${str(body.email).toLowerCase()}|${str(body.costId)}`;
  if (entity === 'AD') return [body.userId, onlyDigits(body.postalCode), body.street, body.number].map((v) => str(v).toLowerCase()).join('|');
  return str(body.name).toLowerCase();
}

export async function create(entity, body) {
  const data = body?.data && typeof body.data === 'object' ? body.data : {};
  const requestId = str(body?.requestId);
  const issues = validateFields(entity, data, 'create');
  const doc = buildCreateBody(entity, data);
  if (!issues.some((i) => i.severity === 'error')) issues.push(...(await relationIssues(entity, doc, 'create', '')));
  assertAllowed(issues, body?.acknowledgeWarnings === true, entity, 'inclusão');

  const key = `create|${entity}|${naturalKey(entity, doc)}`;
  const last = recentCreates.get(key);
  if (last && Date.now() - last < RECENT_MS) {
    throw new ApiError(409, 'DUPLICATE_SUBMIT', 'Este registro acabou de ser incluído. Atualize a pesquisa antes de incluir de novo.', { entity: entityLabel(entity), operation: 'inclusão' });
  }
  return withLock(key, entity, 'inclusão', async () => {
    let res;
    try {
      res = await vtex(ACC, 'POST', `/dataentities/${entity}/documents${qs([schemaQuery(entity)])}`, { body: doc });
    } catch (e) {
      audit(entity, '', 'create', Object.keys(doc), e.status ?? 0, 'error', requestId);
      throw fromVtex(e, entityLabel(entity), 'inclusão');
    }
    const raw = str(res.data?.DocumentId ?? res.data?.Id ?? res.data?.id);
    const newId = raw.startsWith(`${entity}-`) ? raw.slice(entity.length + 1) : raw;
    const now = Date.now();
    for (const [k, at] of recentCreates) if (now - at >= RECENT_MS) recentCreates.delete(k);
    recentCreates.set(key, now);
    audit(entity, newId, 'create', Object.keys(doc), res.status, 'ok', requestId);
    // Releitura por id: mostra o que a VTEX gravou
    const item = (await getDoc(entity, newId).catch(() => null)) ?? { ...doc, id: newId };
    return { item, issues: issues.filter((i) => i.severity !== 'error') };
  });
}

export async function patch(entity, id, body) {
  const changes = body?.changes && typeof body.changes === 'object' ? body.changes : {};
  const original = body?.original && typeof body.original === 'object' ? body.original : {};
  const requestId = str(body?.requestId);
  const names = Object.keys(changes);
  const op = { entity: entityLabel(entity), operation: 'alteração' };
  const bad = names.filter((n) => !field(entity, n)?.editable);
  if (bad.length) throw new ApiError(422, 'FIELD_NOT_EDITABLE', `Campos não editáveis: ${bad.join(', ')}.`, op);
  if (!names.length) throw new ApiError(422, 'NO_CHANGES', 'Nenhum campo alterado.', op);
  if (!isSafeId(id)) throw new ApiError(404, 'NOT_FOUND', 'Registro não encontrado na VTEX.', op);

  return withLock(`edit|${entity}|${id}`, entity, 'alteração', async () => {
    const current = await getDoc(entity, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Registro não encontrado na VTEX.', op);
    // Edição concorrente: o valor atual na VTEX tem de ser o que a tela leu
    const conflicts = [];
    const doc = {};
    const skipped = [];
    for (const n of names) {
      const now = clean(entity, n, current[n]);
      if (JSON.stringify(now) !== JSON.stringify(clean(entity, n, original[n]))) {
        conflicts.push({ severity: 'error', code: 'CONCURRENT_CHANGE', field: n, message: `${n}: valor atual na VTEX diferente do lido.` });
      } else if (JSON.stringify(now) === JSON.stringify(clean(entity, n, changes[n]))) {
        skipped.push(n);
      } else {
        doc[n] = clean(entity, n, changes[n]);
      }
    }
    if (conflicts.length) {
      throw new ApiError(409, 'CONCURRENT_CHANGE', 'O registro foi alterado na VTEX depois que você o abriu. Recarregue e refaça a alteração.', { ...op, details: conflicts });
    }
    const applied = Object.keys(doc);
    if (!applied.length) return { item: current, applied, skipped };

    const issues = validateFields(entity, doc, 'edit');
    if (!issues.some((i) => i.severity === 'error')) issues.push(...(await relationIssues(entity, { ...current, ...doc }, 'edit', id, applied)));
    assertAllowed(issues, body?.acknowledgeWarnings === true, entity, 'alteração');

    // PATCH parcial: a VTEX altera só os campos enviados
    try {
      await vtex(ACC, 'PATCH', `/dataentities/${entity}/documents/${id}${qs([schemaQuery(entity)])}`, { body: doc });
    } catch (e) {
      audit(entity, id, 'update', applied, e.status ?? 0, 'error', requestId);
      throw fromVtex(e, entityLabel(entity), 'alteração');
    }
    audit(entity, id, 'update', applied, 204, 'ok', requestId);
    const item = (await getDoc(entity, id).catch(() => null)) ?? { ...current, ...doc };
    return { item, applied, skipped };
  });
}
