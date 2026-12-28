// Exclusão de organizations, cost_centers, b2b_users e endereços (AD). CL nunca é excluído.
// Master Data v2: DELETE /api/dataentities/{entidade}/documents/{id}, um documento por chamada (204),
// sem cascata nem transação. A ordem (usuários B2B → centros de custo → organização) segue as referências
// entre as entidades: nenhum registro fica apontando para outro já excluído durante a sequência.
// Endereço (AD, Master Data v1, mesmo DELETE) é um documento próprio: excluí-lo não altera o CL.
import { addressText, formatDocument } from '../frontend/src/app/domain/vtex-domain.ts';
import { ApiError, fromVtex } from './errors.mjs';
import { MASTER_DATA_ACCOUNT } from './config.mjs';
import { audit, customerOfAddress, entityLabel, findAllBy, getDoc, isSafeId, withLock } from './masterdata.mjs';
import { vtex } from './vtex.mjs';

export const DELETABLE = ['organizations', 'cost_centers', 'b2b_users', 'AD'];
const MAX_RELATED = 500;
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

export function assertDeletable(entity, operation = 'exclusão') {
  if (!DELETABLE.includes(entity)) {
    throw new ApiError(405, 'DELETE_NOT_ALLOWED', entity === 'CL' ? 'Clientes (CL) não são excluídos pelo painel.' : 'Exclusão não permitida para esta entidade.', { entity: entityLabel(entity), operation });
  }
}

function label(entity, doc) {
  if (entity === 'b2b_users') return str(doc.email) || str(doc.name) || str(doc.id);
  if (entity === 'cost_centers') return [str(doc.name), doc.businessDocument ? `CNPJ ${formatDocument(doc.businessDocument)}` : ''].filter(Boolean).join(' · ') || str(doc.id);
  if (entity === 'organizations') return str(doc.name) || str(doc.id);
  if (entity === 'AD') return addressText(doc);
  return [str(doc.firstName), str(doc.lastName)].filter(Boolean).join(' ') || str(doc.email) || str(doc.id);
}

const step = (entity, doc, owner) => ({ entity, id: str(doc.id), label: label(entity, doc), owner });

/**
 * Plano de exclusão (função pura). related: usuários, centros de custo e clientes ligados ao alvo;
 * truncated quando alguma busca passou do limite. Registros que também pertencem a outra organização
 * bloqueiam a exclusão: não há regra que autorize removê-los.
 */
export function buildPlan(entity, target, related) {
  assertDeletable(entity);
  const users = related.users ?? [];
  const costCenters = related.costCenters ?? [];
  const customers = related.customers ?? [];
  const steps = [];
  const blockers = [];
  const notes = [];
  const id = str(target.id);

  if (related.truncated) blockers.push(`Mais de ${MAX_RELATED} registros relacionados: a exclusão em cascata não é feita pelo painel.`);

  if (entity === 'AD') {
    steps.push(step('AD', target, { userId: str(target.userId) }));
    const cl = customers[0];
    notes.push(`O cliente (CL) ${cl ? `${label('CL', cl)} (${str(cl.id)})` : str(target.userId) || '(não identificado)'} não é alterado nem excluído; os outros endereços dele são mantidos.`);
    if (target.isMain === true) notes.push('Este é o endereço principal (isMain): o cliente fica sem endereço principal até outro ser marcado.');
  } else if (entity === 'b2b_users') {
    steps.push(step('b2b_users', target, { orgId: str(target.orgId), costId: str(target.costId) }));
  } else if (entity === 'cost_centers') {
    const orgId = str(target.organization);
    for (const u of users) {
      if (str(u.costId) !== id) continue;
      if (orgId && str(u.orgId) && str(u.orgId) !== orgId) {
        blockers.push(`Usuário B2B ${label('b2b_users', u)} usa este centro de custo, mas está na organização ${str(u.orgId)}.`);
      } else steps.push(step('b2b_users', u, { costId: id }));
    }
    steps.push(step('cost_centers', target, { organization: orgId }));
  } else {
    const ccIds = new Set(costCenters.filter((c) => str(c.organization) === id).map((c) => str(c.id)));
    for (const u of users) {
      const ofOrg = str(u.orgId) === id;
      const ofCc = ccIds.has(str(u.costId));
      if (ofOrg && (ofCc || !str(u.costId))) steps.push(step('b2b_users', u, { orgId: id }));
      else if (ofOrg) blockers.push(`Usuário B2B ${label('b2b_users', u)} é desta organização, mas usa o centro de custo ${str(u.costId)}, de outra organização.`);
      else if (ofCc) blockers.push(`Usuário B2B ${label('b2b_users', u)} usa um centro de custo desta organização, mas está na organização ${str(u.orgId) || '(vazia)'}.`);
    }
    for (const c of costCenters) if (ccIds.has(str(c.id))) steps.push(step('cost_centers', c, { organization: id }));
    steps.push(step('organizations', target, {}));
  }

  for (const c of entity === 'AD' ? [] : customers) {
    const refs = [];
    if (entity === 'organizations' && str(c.organizationId) === id) refs.push('organizationId');
    if (steps.some((s) => s.entity === 'cost_centers' && s.id === str(c.costCenterId))) refs.push('costCenterId');
    if (refs.length) notes.push(`Cliente (CL) ${label('CL', c)} será mantido, com ${refs.join(' e ')} apontando para registro excluído.`);
  }
  for (const s of steps.filter((x) => x.entity === 'b2b_users')) {
    const u = users.find((x) => str(x.id) === s.id) ?? target;
    if (str(u.clId)) notes.push(`O cliente (CL) ${str(u.clId)} do usuário B2B ${s.label} será mantido.`);
  }
  // Garantia: nenhum passo exclui CL
  if (steps.some((s) => !DELETABLE.includes(s.entity))) throw new ApiError(500, 'INTERNAL', 'Plano de exclusão inválido.');
  const cl = entity === 'AD' ? customers[0] : null;
  return { target: { entity, id, label: label(entity, target), ...(cl ? { customer: { id: str(cl.id), label: label('CL', cl) } } : {}) }, steps, blockers, notes };
}

async function loadRelated(entity, target) {
  const id = str(target.id);
  let truncated = false;
  const all = async (e, f, v) => {
    const r = await findAllBy(e, f, v, MAX_RELATED);
    if (!r.complete) truncated = true;
    return r.items;
  };
  const uniq = (list) => [...new Map(list.map((d) => [str(d.id), d])).values()];
  if (entity === 'AD') {
    const cl = await customerOfAddress(target);
    return { users: [], costCenters: [], customers: cl ? [cl] : [], truncated };
  }
  if (entity === 'b2b_users') return { users: [], costCenters: [], customers: [], truncated };
  if (entity === 'cost_centers') {
    return { users: await all('b2b_users', 'costId', id), costCenters: [target], customers: await all('CL', 'costCenterId', id), truncated };
  }
  const costCenters = await all('cost_centers', 'organization', id);
  const users = [...(await all('b2b_users', 'orgId', id))];
  const customers = [...(await all('CL', 'organizationId', id))];
  for (const c of costCenters) {
    users.push(...(await all('b2b_users', 'costId', str(c.id))));
    customers.push(...(await all('CL', 'costCenterId', str(c.id))));
  }
  return { users: uniq(users), costCenters: uniq(costCenters), customers: uniq(customers), truncated };
}

async function target(entity, id, operation) {
  assertDeletable(entity, operation);
  const doc = isSafeId(id) ? await getDoc(entity, id) : null;
  if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Registro não encontrado na VTEX.', { entity: entityLabel(entity), operation });
  return doc;
}

export async function plan(entity, id) {
  const doc = await target(entity, id, 'exclusão');
  return buildPlan(entity, doc, await loadRelated(entity, doc));
}

/** Mensagem da falha com o status e o texto devolvidos pela VTEX (sem cabeçalhos nem credenciais). */
function vtexFailure(e, entity) {
  const err = fromVtex(e, entityLabel(entity), 'exclusão');
  const vtexText = err.details?.[0]?.message;
  return [err.message, e.status ? `HTTP ${e.status} da VTEX.` : '', vtexText ? `Resposta da VTEX: ${vtexText}` : ''].filter(Boolean).join(' ');
}

/** Confere, antes de cada exclusão, se o registro ainda existe e ainda pertence ao que foi confirmado. */
function stillOwned(current, s) {
  return Object.entries(s.owner).every(([k, v]) => !v || str(current[k]) === v);
}

/**
 * Executa o plano confirmado. Recalcula o plano e recusa se mudou. Para na primeira falha e devolve
 * o que foi excluído, o que falhou e o que ficou.
 */
export async function execute(entity, id, body) {
  const op = { entity: entityLabel(entity), operation: 'exclusão' };
  const doc = await target(entity, id, 'exclusão');
  const p = buildPlan(entity, doc, await loadRelated(entity, doc));
  if (p.blockers.length) throw new ApiError(409, 'DELETE_BLOCKED', 'A exclusão está bloqueada.', { ...op, details: p.blockers.map((m) => ({ severity: 'error', code: 'DELETE_BLOCKED', message: m })) });
  const confirmed = Array.isArray(body?.confirmIds) ? body.confirmIds.map(str).sort().join(',') : '';
  if (confirmed !== p.steps.map((s) => `${s.entity}:${s.id}`).sort().join(',')) {
    throw new ApiError(409, 'PLAN_CHANGED', 'Os registros relacionados mudaram desde a confirmação. Revise o novo resumo antes de excluir.', op);
  }
  const requestId = str(body?.requestId);
  return withLock(`delete|${entity}|${id}`, entity, 'exclusão', async () => {
    const deleted = [];
    const absent = [];
    for (let i = 0; i < p.steps.length; i++) {
      const s = p.steps[i];
      let failure = '';
      try {
        const current = await getDoc(s.entity, s.id);
        if (!current) {
          absent.push(s);
          continue;
        }
        if (!stillOwned(current, s)) failure = 'o vínculo do registro mudou na VTEX depois da confirmação.';
        else {
          await vtex(MASTER_DATA_ACCOUNT, 'DELETE', `/dataentities/${s.entity}/documents/${s.id}`);
          audit(s.entity, s.id, 'delete', [], 204, 'ok', requestId);
          deleted.push(s);
        }
      } catch (e) {
        audit(s.entity, s.id, 'delete', [], e.status ?? 0, 'error', requestId);
        failure = e instanceof ApiError ? e.message : vtexFailure(e, s.entity);
        // Sem resposta ou erro 5xx: a exclusão pode ter acontecido. A releitura por id decide.
        if (!(e instanceof ApiError) && (!e.status || e.status >= 500)) {
          try {
            if (!(await getDoc(s.entity, s.id))) {
              deleted.push(s);
              failure = '';
            } else {
              failure = `${fromVtex(e, entityLabel(s.entity), 'consulta').message} O registro continua na VTEX (conferido por releitura).`;
            }
          } catch {
            failure += ' Não foi possível confirmar se este registro foi excluído.';
          }
        }
      }
      if (failure) {
        return { completed: false, deleted, absent, failed: { ...s, message: failure }, remaining: p.steps.slice(i) };
      }
    }
    return { completed: true, deleted, absent, failed: null, remaining: [] };
  });
}
