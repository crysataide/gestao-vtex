import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertDeletable, buildPlan } from './deletion.mjs';

const org = { id: 'o1', name: 'Org 1' };
const cc1 = { id: 'c1', name: 'CC 1', organization: 'o1', businessDocument: '11222333000181' };

test('CL nunca é excluído', () => {
  assert.throws(() => assertDeletable('CL'), (e) => e.code === 'DELETE_NOT_ALLOWED' && e.status === 405);
  assert.throws(() => buildPlan('CL', { id: 'x' }, {}), (e) => e.code === 'DELETE_NOT_ALLOWED');
});

test('organização: usuários B2B, depois centros de custo, por último a organização; CL só como aviso', () => {
  const p = buildPlan('organizations', org, {
    users: [{ id: 'u1', email: 'a@x.com', orgId: 'o1', costId: 'c1', clId: 'cl1' }],
    costCenters: [cc1],
    customers: [{ id: 'cl1', email: 'a@x.com', organizationId: 'o1', costCenterId: 'c1' }],
  });
  assert.deepEqual(p.steps.map((s) => `${s.entity}:${s.id}`), ['b2b_users:u1', 'cost_centers:c1', 'organizations:o1']);
  assert.deepEqual(p.blockers, []);
  assert.ok(p.steps.every((s) => s.entity !== 'CL'));
  assert.ok(p.notes.some((n) => n.includes('será mantido')));
});

test('organização: usuário ligado a outra organização bloqueia', () => {
  const p = buildPlan('organizations', org, {
    users: [{ id: 'u2', email: 'b@x.com', orgId: 'o2', costId: 'c1' }, { id: 'u3', email: 'c@x.com', orgId: 'o1', costId: 'c9' }],
    costCenters: [cc1],
    customers: [],
  });
  assert.equal(p.blockers.length, 2);
  assert.ok(!p.steps.some((s) => s.id === 'u2' || s.id === 'u3'));
});

test('busca truncada bloqueia a cascata', () => {
  assert.equal(buildPlan('organizations', org, { truncated: true }).blockers.length, 1);
});

test('centro de custo: exclui os usuários dele e depois o centro', () => {
  const p = buildPlan('cost_centers', cc1, { users: [{ id: 'u1', orgId: 'o1', costId: 'c1' }], costCenters: [cc1], customers: [] });
  assert.deepEqual(p.steps.map((s) => s.id), ['u1', 'c1']);
});

test('endereço (AD): exclui só o documento do endereço e informa o cliente mantido', () => {
  const ad = { id: 'ad1', userId: 'cl1', street: 'Rua A', number: '10', city: 'Manaus', state: 'AM', postalCode: '69000000', isMain: true };
  const p = buildPlan('AD', ad, { customers: [{ id: 'cl1', email: 'a@x.com', firstName: 'Ana' }] });
  assert.deepEqual(p.steps.map((s) => `${s.entity}:${s.id}`), ['AD:ad1']);
  assert.equal(p.target.customer.id, 'cl1');
  assert.match(p.notes[0], /não é alterado nem excluído/);
  assert.match(p.notes[1], /principal/);
  assert.match(p.target.label, /Rua A, 10/);
});
