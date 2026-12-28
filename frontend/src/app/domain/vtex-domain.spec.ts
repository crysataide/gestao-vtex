import {
  addressText, analyzeCustomer, buildCreateBody, customerDocument, changesToPatch, checkActiveUniqueness, computeChanges, isActiveUser, isValidCnpj, isValidCpf,
  validateFields,
} from './vtex-domain';

const CNPJ_A = '11222333000181';
const CNPJ_B = '45723174000110';
const CPF = '52998224725';

describe('documentos', () => {
  it('valida CPF e CNPJ pelos dígitos verificadores', () => {
    expect(isValidCpf(CPF)).toBe(true);
    expect(isValidCpf('529.982.247-25')).toBe(true);
    expect(isValidCpf('52998224724')).toBe(false);
    expect(isValidCpf('11111111111')).toBe(false);
    expect(isValidCnpj(CNPJ_A)).toBe(true);
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11222333000180')).toBe(false);
  });
});

describe('PATCH parcial', () => {
  const original = { id: 'x', email: 'a@b.com', firstName: 'Ana', lastName: 'Silva', phone: null, document: CPF, updatedIn: '2026-01-01' };

  it('envia só o nome quando só o nome mudou', () => {
    const edited = { ...original, firstName: 'Ana Maria', updatedIn: '2030-01-01', email: 'outro@b.com' };
    const changes = computeChanges('CL', original, edited);
    expect(changes.map((c) => c.field)).toEqual(['firstName']);
    expect(changesToPatch(changes)).toEqual({ firstName: 'Ana Maria' });
  });

  it('ignora diferenças só de espaços e vazio versus nulo', () => {
    const edited = { ...original, firstName: ' Ana ', phone: '', lastName: 'Silva' };
    expect(computeChanges('CL', original, edited)).toEqual([]);
  });

  it('não envia campos de sistema nem de identidade', () => {
    const edited = { ...original, id: 'y', document: '00000000000', email: 'z@z.com' };
    expect(computeChanges('CL', original, edited)).toEqual([]);
  });

  it('trata active de b2b_users como booleano', () => {
    const u = { id: 'u', active: true, roleId: 'customer-admin' };
    expect(changesToPatch(computeChanges('b2b_users', u, { ...u, active: false }))).toEqual({ active: false });
  });
});

describe('validação de inclusão', () => {
  it('exige CPF para pessoa física e bloqueia organização em PF', () => {
    const issues = validateFields('CL', { email: 'a@b.com', firstName: 'Ana', isCorporate: false, organizationId: 'org' }, 'create');
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['REQUIRED', 'PERSON_TYPE']));
  });

  it('exige CNPJ válido no centro de custo e monta o endereço', () => {
    expect(validateFields('cost_centers', { name: 'X', organization: 'o', businessDocument: '123' }, 'create').some((i) => i.code === 'INVALID_CNPJ')).toBe(true);
    const body = buildCreateBody('cost_centers', { name: 'X', organization: 'o', businessDocument: '11.222.333/0001-81', postalCode: '69000-000', street: 'R', number: '1', neighborhood: 'B', city: 'C', state: 'AM', receiverName: 'R' });
    expect(body['businessDocument']).toBe(CNPJ_A);
    expect(body['addresses']).toEqual([expect.objectContaining({ postalCode: '69000000', country: 'BRA', state: 'AM' })]);
    expect(body['postalCode']).toBeUndefined();
  });
});

describe('vínculos B2B', () => {
  const orgs = [{ id: 'o1', status: 'active' }, { id: 'o2', status: 'active' }];
  const ccs = [
    { id: 'c1', organization: 'o1', businessDocument: CNPJ_A },
    { id: 'c2', organization: 'o1', businessDocument: CNPJ_B },
    { id: 'c3', organization: 'o2', businessDocument: CNPJ_A },
  ];

  it('active ausente conta como ativo', () => {
    expect(isActiveUser({})).toBe(true);
    expect(isActiveUser({ active: false })).toBe(false);
  });

  it('aceita vários usuários na mesma organização com CNPJs diferentes', () => {
    const cl = { id: 'cl1', corporateDocument: CNPJ_A, isCorporate: true, organizationId: 'o1', costCenterId: 'c1' };
    const users = [
      { id: 'u1', clId: 'cl1', orgId: 'o1', costId: 'c1' },
      { id: 'u2', clId: 'cl1', orgId: 'o1', costId: 'c2', active: true },
    ];
    const a = analyzeCustomer({ cl, users, costCenters: ccs, organizations: orgs });
    expect(a.conflicts).toEqual([]);
    expect(a.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(a.personType).toBe('PJ');
  });

  it('inativo antigo não conta como operacional', () => {
    const cl = { id: 'cl1', corporateDocument: CNPJ_A, isCorporate: true };
    const users = [
      { id: 'u1', clId: 'cl1', orgId: 'o1', costId: 'c1', active: true },
      { id: 'u0', clId: 'cl1', orgId: 'o1', costId: 'c1', active: false },
    ];
    expect(analyzeCustomer({ cl, users, costCenters: ccs, organizations: orgs }).conflicts).toEqual([]);
  });

  it('aponta dois ativos no mesmo CNPJ, inclusive em outro cliente e centro de custo', () => {
    const cl = { id: 'cl1', corporateDocument: CNPJ_A, isCorporate: true };
    const users = [{ id: 'u1', clId: 'cl1', orgId: 'o1', costId: 'c1' }];
    const peerUsers = [{ id: 'u9', clId: 'cl2', orgId: 'o2', costId: 'c3', active: true }];
    const a = analyzeCustomer({ cl, users, costCenters: ccs, organizations: orgs, peerUsers });
    expect(a.conflicts).toEqual([{ cnpj: CNPJ_A, userIds: ['u1', 'u9'] }]);
    expect(a.issues.some((i) => i.code === 'DUPLICATE_ACTIVE')).toBe(true);
  });

  it('não usa isCorporate sozinho para o tipo de pessoa', () => {
    const a = analyzeCustomer({ cl: { id: 'c', document: CPF, isCorporate: true }, users: [], costCenters: [], organizations: [] });
    expect(a.personType).toBe('PF');
    expect(a.issues.some((i) => i.code === 'PERSON_TYPE')).toBe(true);
    const b = analyzeCustomer({ cl: { id: 'c', document: CNPJ_A, isCorporate: false }, users: [], costCenters: [], organizations: [] });
    expect(b.personType).toBe('PJ');
    expect(b.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['DOC_CNPJ_IN_DOCUMENT', 'PERSON_TYPE']));
  });

  it('aponta CL desatualizado em relação ao vínculo ativo', () => {
    const cl = { id: 'cl1', corporateDocument: CNPJ_A, isCorporate: true, organizationId: 'o2', costCenterId: 'c3' };
    const users = [{ id: 'u1', clId: 'cl1', orgId: 'o1', costId: 'c1' }];
    const codes = analyzeCustomer({ cl, users, costCenters: ccs, organizations: orgs }).issues.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['CL_COST_DIVERGENT', 'CL_ORG_DIVERGENT']));
  });

  it('aponta vínculo incoerente (centro de custo de outra organização)', () => {
    const users = [{ id: 'u1', clId: 'cl1', orgId: 'o2', costId: 'c1' }];
    const a = analyzeCustomer({ cl: { id: 'cl1', corporateDocument: CNPJ_A }, users, costCenters: ccs, organizations: orgs });
    expect(a.issues.some((i) => i.code === 'INCOHERENT_LINK')).toBe(true);
  });

  it('impede gravação que deixaria dois ativos no CNPJ e permite inativar', () => {
    const existing = [{ id: 'u1', costId: 'c1', active: true }, { id: 'u2', costId: 'c3', active: true }];
    expect(checkActiveUniqueness({ id: 'u3', active: true }, existing, CNPJ_A)[0].code).toBe('DUPLICATE_ACTIVE');
    expect(checkActiveUniqueness({ id: 'u1', active: false }, existing, CNPJ_A)).toEqual([]);
    expect(checkActiveUniqueness({ id: 'u1', active: true }, [existing[0]], CNPJ_A)).toEqual([]);
    // Conflito já existente: reativar ou editar um ativo continua bloqueado.
    expect(checkActiveUniqueness({ id: 'u1', active: true }, existing, CNPJ_A)[0].ids).toEqual(['u2']);
  });
});


describe('documento do cliente (CL)', () => {
  const cpf = '52998224725';
  const cnpj = '11222333000181';
  it('usa o único documento válido, de qualquer campo', () => {
    expect(customerDocument({ document: cpf })).toEqual({ value: cpf, field: 'document', issue: '' });
    expect(customerDocument({ corporateDocument: cnpj, isCorporate: true })).toEqual({ value: cnpj, field: 'corporateDocument', issue: '' });
    expect(customerDocument({ document: cnpj })).toMatchObject({ value: cnpj, field: 'document' });
    expect(customerDocument({ document: cpf, corporateDocument: cpf })).toMatchObject({ value: cpf });
  });
  it('com CPF e CNPJ, escolhe o CNPJ só quando isCorporate=true', () => {
    expect(customerDocument({ document: cpf, corporateDocument: cnpj, isCorporate: true })).toMatchObject({ value: cnpj, field: 'corporateDocument', issue: '' });
    const r = customerDocument({ document: cpf, corporateDocument: cnpj, isCorporate: false });
    expect(r.value).toBe('');
    expect(r.issue).toContain('divergentes');
  });
  it('sinaliza em vez de mostrar valor inválido ou ausente', () => {
    expect(customerDocument({ document: '123' })).toMatchObject({ value: '', issue: 'CL sem CPF ou CNPJ válido.' });
    expect(customerDocument({})).toMatchObject({ value: '', issue: 'CL sem documento.' });
    expect(customerDocument(null).issue).toContain('não encontrado');
    expect(customerDocument({ document: cpf, isCorporate: true })).toMatchObject({ value: cpf, issue: 'CL marcado como pessoa jurídica, mas só tem CPF.' });
  });
});

describe('endereço (AD)', () => {
  it('exige cliente, CEP de 8 dígitos, logradouro, cidade e UF na inclusão', () => {
    const codes = validateFields('AD', { postalCode: '690' }, 'create').map((i) => i.field + ':' + i.code);
    expect(codes).toEqual(expect.arrayContaining(['userId:REQUIRED', 'postalCode:INVALID_CEP', 'street:REQUIRED', 'city:REQUIRED', 'state:REQUIRED']));
  });
  it('monta o corpo com CEP só com dígitos, tipo e país padrão, e o cliente informado', () => {
    const body = buildCreateBody('AD', { userId: 'cl1', postalCode: '69000-000', street: 'Rua A', city: 'Manaus', state: 'AM' });
    expect(body).toMatchObject({ userId: 'cl1', postalCode: '69000000', addressType: 'residential', country: 'BRA' });
  });
  it('não permite mudar o cliente do endereço na edição', () => {
    expect(computeChanges('AD', { userId: 'cl1', city: 'A' }, { userId: 'cl2', city: 'B' }).map((c) => c.field)).toEqual(['city']);
  });
  it('texto do endereço para listas e confirmação', () => {
    expect(addressText({ street: 'Rua A', number: '10', neighborhood: 'Centro', city: 'Manaus', state: 'AM', postalCode: '69000000' })).toBe('Rua A, 10 · Centro — Manaus/AM · CEP 69000-000');
  });
});
