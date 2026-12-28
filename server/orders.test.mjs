import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DETAIL_MAX, customerOf, mainOrderId, markCollisions, paymentOf, qrzId, slimOrder } from './orders.mjs';
import { VtexError, fromVtex } from './errors.mjs';

test('qrzId acrescenta QRZ- só quando falta e nunca duplica', () => {
  assert.equal(qrzId('1234567890-01'), 'QRZ-1234567890-01');
  assert.equal(qrzId('QRZ-1234567890-01'), 'QRZ-1234567890-01');
  assert.equal(qrzId('qrz-1234567890-01'), 'QRZ-1234567890-01');
  assert.equal(qrzId('  1234567890-01 '), 'QRZ-1234567890-01');
  assert.equal(qrzId('QRZ-'), '');
  assert.equal(qrzId(''), '');
  assert.equal(qrzId('../x/1'), 'QRZ-x1');
});

test('markCollisions marca o mesmo id em contas diferentes, com ou sem prefixo', () => {
  const rows = [
    { orderId: 'QRZ-1-01', account: 'b2bqueirozam' },
    { orderId: '1-01', account: 'b2bqueirozrr' },
    { orderId: 'QRZ-2-01', account: 'b2bqueirozam' },
  ];
  assert.deepEqual(markCollisions(rows), ['QRZ-1-01']);
  assert.deepEqual(rows.map((r) => r.collision), [true, true, false]);
});

const pay = (payments, giftCards) => ({ paymentData: { transactions: [{ payments }], giftCards } });

test('paymentOf segue o mapeamento da integração ERP (C5_XFORMA)', () => {
  assert.deepEqual(paymentOf(pay([{ group: 'creditCard', paymentSystemName: 'Visa', installments: 3 }])), { code: 'CC', group: 'creditCard', name: 'Visa', condition: 'A03', issue: '' });
  assert.equal(paymentOf(pay([{ group: 'promissory', paymentSystemName: 'Promissória' }])).code, 'R$');
  assert.equal(paymentOf(pay([{ group: 'instantPayment', paymentSystemName: 'Pix' }])).code, 'PX');
  const bo = paymentOf(pay([{ group: 'creditCard', installments: 1 }, { group: 'giftCard', paymentSystemName: 'Boleto' }], [{ id: 'cond028', inUse: true }]));
  assert.deepEqual([bo.code, bo.condition], ['BO', '028']);
});

test('paymentOf sinaliza o que a integração ERP rejeita, sem inventar valor', () => {
  assert.match(paymentOf(pay([{ group: 'bankInvoice' }])).issue, /não mapeada/);
  assert.match(paymentOf(pay([{ group: 'creditCard', installments: 0 }])).issue, /parcelas/);
  assert.match(paymentOf(pay([{ group: 'giftCard' }], [])).issue, /Condição/);
  assert.match(paymentOf({}).issue, /sem pagamento/);
});

test('mainOrderId é o id do pedido na b2bqueiroz, sem QRZ-', () => {
  assert.equal(mainOrderId('QRZ-1234567890-01'), '1234567890-01');
  assert.equal(mainOrderId('1234567890-01'), '1234567890-01');
  assert.equal(mainOrderId(''), '');
});

test('customerOf localiza o CL pelo userProfileId e recusa ambiguidade', () => {
  const order = { clientProfileData: { userProfileId: 'u1' } };
  const cl = { id: 'cl1', userId: 'u1', document: '52998224725' };
  assert.deepEqual(customerOf(order, new Map([['u1', [cl]]])), { customerId: 'cl1', document: '52998224725', documentField: 'document', documentIssue: '' });
  assert.match(customerOf(order, new Map([['u1', [cl, { ...cl, id: 'cl2' }]]])).documentIssue, /Mais de um CL/);
  assert.match(customerOf(order, new Map()).documentIssue, /não encontrado/);
  assert.match(customerOf({}, new Map()).documentIssue, /userProfileId/);
});

test('slimOrder guarda só os campos usados pelo painel', () => {
  const full = {
    orderId: 'QRZ-1-01', value: 1000, status: 'invoiced', marketplace: { x: 'grande' }, itemMetadata: { Items: new Array(50).fill({ big: 'x'.repeat(100) }) },
    clientProfileData: { userProfileId: 'u1', email: 'a@x.com', phone: '9' },
    items: [{ refId: 'A', name: 'P', quantity: 1, price: 10, sellingPrice: 10, imageUrl: 'http://img', attachments: [] }],
    paymentData: { transactions: [{ transactionId: 't', payments: [{ group: 'creditCard', installments: 3, paymentSystemName: 'Visa', cardNumber: '****' }] }], giftCards: [{ id: 'g028', inUse: true, redemptionCode: 'segredo' }] },
  };
  const s = slimOrder(full);
  assert.equal(s.marketplace, undefined);
  assert.equal(s.itemMetadata, undefined);
  assert.deepEqual(s.clientProfileData, { email: 'a@x.com', userProfileId: 'u1' });
  assert.deepEqual(s.items[0], { refId: 'A', name: 'P', quantity: 1, price: 10, sellingPrice: 10 });
  assert.deepEqual(s.paymentData.giftCards, [{ id: 'g028', inUse: true }]);
  assert.equal(paymentOf(s).condition, 'A03');
  assert.ok(JSON.stringify(s).length < JSON.stringify(full).length / 4);
  assert.ok(DETAIL_MAX <= 500);
});

test('403 na exclusão explica a permissão da chave e não fala em credencial inválida', () => {
  const e = fromVtex(new VtexError('b2bqueiroz', 403, 'Forbidden'), 'usuário B2B', 'exclusão');
  assert.equal(e.code, 'VTEX_FORBIDDEN');
  assert.match(e.message, /permissão para remover documentos/);
  assert.equal(fromVtex(new VtexError('b2bqueiroz', 401, ''), 'x', 'consulta').code, 'VTEX_AUTH');
});
