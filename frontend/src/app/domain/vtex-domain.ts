/**
 * Domínio do painel: metadados das entidades VTEX, comparação de campos (PATCH parcial),
 * validação de CPF/CNPJ e análise dos vínculos B2B.
 *
 * Arquivo sem dependências e só com sintaxe TypeScript "apagável": é importado pelo Angular e
 * executado direto pelo Node no backend (server/), que aplica as mesmas regras antes de gravar.
 */

export type EntityName = 'CL' | 'organizations' | 'cost_centers' | 'b2b_users' | 'AD';
export type FieldType = 'string' | 'email' | 'cpf' | 'cnpj' | 'cep' | 'phone' | 'boolean' | 'select' | 'ref' | 'datetime' | 'json';
export type VtexDoc = Record<string, unknown>;

export interface FieldMeta {
  name: string;
  label: string;
  type: FieldType;
  /** Pode ser alterado por PATCH. */
  editable?: boolean;
  /** Pode ser informado na inclusão. */
  creatable?: boolean;
  /** Obrigatório na inclusão (e não pode ser apagado na edição). */
  required?: boolean;
  /** Campo de sistema da VTEX: só leitura e exibido à parte. */
  system?: boolean;
  options?: { value: string; label: string }[];
  ref?: EntityName;
  maxLength?: number;
  help?: string;
  /** Campo virtual de inclusão gravado dentro de outro campo (ex.: endereço do centro de custo). */
  group?: string;
  defaultValue?: unknown;
}

export interface EntityMeta {
  name: EntityName;
  label: string;
  plural: string;
  route: string;
  apiPath: string;
  /** Campo exibido como título do registro. */
  titleField: string;
  fields: FieldMeta[];
  /** Filtros de pesquisa aceitos pelo servidor (igualdade, exceto `q`). */
  filters: { name: string; label: string; type?: 'select' | 'text'; options?: { value: string; label: string }[] }[];
  sortFields: { value: string; label: string }[];
  defaultSort: string;
  listColumns: string[];
}

const SYSTEM_FIELDS: FieldMeta[] = [
  { name: 'id', label: 'ID', type: 'string', system: true },
  { name: 'createdIn', label: 'Criado em', type: 'datetime', system: true },
  { name: 'updatedIn', label: 'Atualizado em', type: 'datetime', system: true },
  { name: 'lastInteractionIn', label: 'Última interação', type: 'datetime', system: true },
  { name: 'accountName', label: 'Conta', type: 'string', system: true },
  { name: 'dataEntityId', label: 'Entidade', type: 'string', system: true },
];

export const ORG_STATUS = [
  { value: 'active', label: 'Ativa' },
  { value: 'on-hold', label: 'Em espera' },
  { value: 'inactive', label: 'Inativa' },
];

export const B2B_ROLES = [
  { value: 'customer-admin', label: 'Administrador do cliente' },
  { value: 'customer-approver', label: 'Aprovador do cliente' },
  { value: 'customer-buyer', label: 'Comprador do cliente' },
  { value: 'sales-admin', label: 'Administrador de vendas' },
  { value: 'sales-manager', label: 'Gerente de vendas' },
  { value: 'sales-representative', label: 'Representante de vendas' },
];

export const ADDRESS_TYPES = [
  { value: 'residential', label: 'Residencial' },
  { value: 'commercial', label: 'Comercial' },
  { value: 'invoice', label: 'Cobrança' },
  { value: 'giftRegistry', label: 'Lista de presentes' },
  { value: 'pickup', label: 'Retirada' },
];

const UF = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'
  .split(' ')
  .map((uf) => ({ value: uf, label: uf }));

export const ENTITIES: Record<EntityName, EntityMeta> = {
  CL: {
    name: 'CL',
    label: 'Cliente',
    plural: 'Clientes',
    route: 'clientes',
    apiPath: 'customers',
    titleField: 'email',
    fields: [
      ...SYSTEM_FIELDS,
      { name: 'userId', label: 'ID do usuário (VTEX ID)', type: 'string', system: true },
      { name: 'email', label: 'E-mail', type: 'email', creatable: true, required: true, maxLength: 120, help: 'Identidade de login. Não é alterado pelo painel.' },
      { name: 'isCorporate', label: 'Pessoa jurídica (isCorporate)', type: 'boolean', creatable: true, defaultValue: false, help: 'Usado só como informação: o tipo de pessoa é conferido pelos documentos.' },
      { name: 'document', label: 'CPF (document)', type: 'cpf', creatable: true, help: 'Identidade do cliente. Não é alterado pelo painel.' },
      { name: 'documentType', label: 'Tipo de documento', type: 'string', system: true },
      { name: 'corporateDocument', label: 'CNPJ (corporateDocument)', type: 'cnpj', creatable: true, help: 'Identidade do cliente. Não é alterado pelo painel.' },
      { name: 'firstName', label: 'Nome', type: 'string', editable: true, creatable: true, required: true, maxLength: 100 },
      { name: 'lastName', label: 'Sobrenome', type: 'string', editable: true, creatable: true, maxLength: 100 },
      { name: 'corporateName', label: 'Razão social', type: 'string', editable: true, creatable: true, maxLength: 150 },
      { name: 'tradeName', label: 'Nome fantasia', type: 'string', editable: true, creatable: true, maxLength: 150 },
      { name: 'stateRegistration', label: 'Inscrição estadual', type: 'string', editable: true, creatable: true, maxLength: 30 },
      { name: 'phone', label: 'Telefone', type: 'phone', editable: true, creatable: true, maxLength: 20 },
      { name: 'homePhone', label: 'Telefone residencial', type: 'phone', editable: true, creatable: true, maxLength: 20 },
      { name: 'organizationId', label: 'Organização (organizationId)', type: 'ref', ref: 'organizations', editable: true, creatable: true },
      { name: 'costCenterId', label: 'Centro de custo (costCenterId)', type: 'ref', ref: 'cost_centers', editable: true, creatable: true },
    ],
    filters: [
      { name: 'q', label: 'Texto (nome, e-mail, documento)' },
      { name: 'email', label: 'E-mail' },
      { name: 'document', label: 'CPF' },
      { name: 'corporateDocument', label: 'CNPJ' },
      { name: 'organizationId', label: 'ID da organização' },
      { name: 'id', label: 'ID do cliente' },
    ],
    sortFields: [
      { value: 'createdIn DESC', label: 'Mais recentes' },
      { value: 'createdIn ASC', label: 'Mais antigos' },
      { value: 'firstName ASC', label: 'Nome (A-Z)' },
      { value: 'email ASC', label: 'E-mail (A-Z)' },
    ],
    defaultSort: 'createdIn DESC',
    listColumns: ['email', 'firstName', 'lastName', 'document', 'corporateDocument', 'isCorporate', 'organizationId', 'id'],
  },
  organizations: {
    name: 'organizations',
    label: 'Organização',
    plural: 'Organizações',
    route: 'organizacoes',
    apiPath: 'organizations',
    titleField: 'name',
    fields: [
      ...SYSTEM_FIELDS,
      { name: 'name', label: 'Nome', type: 'string', editable: true, creatable: true, required: true, maxLength: 150 },
      { name: 'tradeName', label: 'Nome fantasia', type: 'string', editable: true, creatable: true, maxLength: 150 },
      { name: 'status', label: 'Situação', type: 'select', options: ORG_STATUS, editable: true, creatable: true, required: true, defaultValue: 'active' },
      { name: 'costCenters', label: 'Centros de custo (lista)', type: 'json', system: true },
      { name: 'collections', label: 'Coleções', type: 'json', system: true },
      { name: 'priceTables', label: 'Tabelas de preço', type: 'json', system: true },
      { name: 'paymentTerms', label: 'Condições de pagamento', type: 'json', system: true },
      { name: 'customFields', label: 'Campos personalizados', type: 'json', system: true },
    ],
    filters: [
      { name: 'q', label: 'Nome ou nome fantasia' },
      { name: 'status', label: 'Situação', type: 'select', options: ORG_STATUS },
      { name: 'id', label: 'ID da organização' },
    ],
    sortFields: [
      { value: 'name ASC', label: 'Nome (A-Z)' },
      { value: 'name DESC', label: 'Nome (Z-A)' },
      { value: 'createdIn DESC', label: 'Mais recentes' },
    ],
    defaultSort: 'name ASC',
    listColumns: ['name', 'tradeName', 'status', 'id'],
  },
  cost_centers: {
    name: 'cost_centers',
    label: 'Centro de custo',
    plural: 'Centros de custo',
    route: 'centros-de-custo',
    apiPath: 'cost-centers',
    titleField: 'name',
    fields: [
      ...SYSTEM_FIELDS,
      { name: 'name', label: 'Nome', type: 'string', editable: true, creatable: true, required: true, maxLength: 150 },
      { name: 'organization', label: 'Organização', type: 'ref', ref: 'organizations', creatable: true, required: true, help: 'Definida na inclusão. Não é alterada pelo painel.' },
      { name: 'businessDocument', label: 'CNPJ (businessDocument)', type: 'cnpj', creatable: true, required: true, help: 'Chave de unicidade dos vínculos B2B. Não é alterado pelo painel.' },
      { name: 'stateRegistration', label: 'Inscrição estadual', type: 'string', editable: true, creatable: true, maxLength: 30 },
      { name: 'phoneNumber', label: 'Telefone', type: 'phone', editable: true, creatable: true, maxLength: 20 },
      { name: 'addresses', label: 'Endereços', type: 'json', system: true },
      { name: 'receiverName', label: 'Recebedor', type: 'string', creatable: true, required: true, group: 'address', maxLength: 100 },
      { name: 'postalCode', label: 'CEP', type: 'string', creatable: true, required: true, group: 'address', maxLength: 9 },
      { name: 'street', label: 'Logradouro', type: 'string', creatable: true, required: true, group: 'address', maxLength: 150 },
      { name: 'number', label: 'Número', type: 'string', creatable: true, required: true, group: 'address', maxLength: 20 },
      { name: 'complement', label: 'Complemento', type: 'string', creatable: true, group: 'address', maxLength: 100 },
      { name: 'neighborhood', label: 'Bairro', type: 'string', creatable: true, required: true, group: 'address', maxLength: 100 },
      { name: 'city', label: 'Cidade', type: 'string', creatable: true, required: true, group: 'address', maxLength: 100 },
      { name: 'state', label: 'UF', type: 'select', options: UF, creatable: true, required: true, group: 'address' },
    ],
    filters: [
      { name: 'q', label: 'Nome' },
      { name: 'businessDocument', label: 'CNPJ' },
      { name: 'organization', label: 'ID da organização' },
      { name: 'id', label: 'ID do centro de custo' },
    ],
    sortFields: [
      { value: 'name ASC', label: 'Nome (A-Z)' },
      { value: 'createdIn DESC', label: 'Mais recentes' },
    ],
    defaultSort: 'name ASC',
    listColumns: ['name', 'businessDocument', 'organization', 'id'],
  },
  b2b_users: {
    name: 'b2b_users',
    label: 'Usuário B2B',
    plural: 'Usuários B2B',
    route: 'usuarios-b2b',
    apiPath: 'b2b-users',
    titleField: 'email',
    fields: [
      ...SYSTEM_FIELDS,
      { name: 'userId', label: 'ID do usuário (VTEX ID)', type: 'string', system: true },
      { name: 'email', label: 'E-mail', type: 'email', creatable: true, required: true, maxLength: 120, help: 'Deve ser o mesmo e-mail do cliente (CL).' },
      { name: 'name', label: 'Nome', type: 'string', editable: true, creatable: true, maxLength: 150 },
      { name: 'roleId', label: 'Papel (roleId)', type: 'string', editable: true, creatable: true, required: true, maxLength: 60, help: 'Ex.: customer-admin, customer-buyer.' },
      { name: 'active', label: 'Ativo', type: 'boolean', editable: true, creatable: true, defaultValue: true, help: 'Só um vínculo ativo por CNPJ.' },
      { name: 'clId', label: 'Cliente (clId)', type: 'ref', ref: 'CL', editable: true, creatable: true, required: true },
      { name: 'orgId', label: 'Organização (orgId)', type: 'ref', ref: 'organizations', editable: true, creatable: true, required: true },
      { name: 'costId', label: 'Centro de custo (costId)', type: 'ref', ref: 'cost_centers', editable: true, creatable: true, required: true },
    ],
    filters: [
      { name: 'email', label: 'E-mail' },
      { name: 'clId', label: 'ID do cliente' },
      { name: 'orgId', label: 'ID da organização' },
      { name: 'costId', label: 'ID do centro de custo' },
      { name: 'active', label: 'Situação', type: 'select', options: [{ value: 'true', label: 'Ativo' }, { value: 'false', label: 'Inativo' }] },
      { name: 'id', label: 'ID do usuário B2B' },
    ],
    sortFields: [
      { value: 'email ASC', label: 'E-mail (A-Z)' },
      { value: 'createdIn DESC', label: 'Mais recentes' },
    ],
    defaultSort: 'email ASC',
    listColumns: ['email', 'name', 'roleId', 'active', 'clId', 'orgId', 'costId', 'id'],
  },
  // Endereços: entidade AD do Master Data v1, um documento por endereço, ligado ao cliente por
  // AD.userId = id do CL (a mesma chave da integração ERP, vtexCustomer:SyncAddressesVTEX).
  AD: {
    name: 'AD',
    label: 'Endereço',
    plural: 'Endereços',
    route: 'enderecos',
    apiPath: 'addresses',
    titleField: 'street',
    fields: [
      ...SYSTEM_FIELDS,
      { name: 'userId', label: 'Cliente (userId)', type: 'ref', ref: 'CL', creatable: true, required: true, help: 'ID do cliente (CL) dono do endereço. Definido na inclusão; não é alterado pelo painel.' },
      { name: 'addressName', label: 'Nome do endereço', type: 'string', editable: true, creatable: true, maxLength: 50 },
      { name: 'addressType', label: 'Tipo', type: 'select', options: ADDRESS_TYPES, editable: true, creatable: true, defaultValue: 'residential' },
      { name: 'receiverName', label: 'Recebedor', type: 'string', editable: true, creatable: true, maxLength: 100 },
      { name: 'postalCode', label: 'CEP', type: 'cep', editable: true, creatable: true, required: true },
      { name: 'street', label: 'Logradouro', type: 'string', editable: true, creatable: true, required: true, maxLength: 150 },
      { name: 'number', label: 'Número', type: 'string', editable: true, creatable: true, maxLength: 20 },
      { name: 'complement', label: 'Complemento', type: 'string', editable: true, creatable: true, maxLength: 100 },
      { name: 'reference', label: 'Referência', type: 'string', editable: true, creatable: true, maxLength: 100 },
      { name: 'neighborhood', label: 'Bairro', type: 'string', editable: true, creatable: true, maxLength: 100 },
      { name: 'city', label: 'Cidade', type: 'string', editable: true, creatable: true, required: true, maxLength: 100 },
      { name: 'state', label: 'UF', type: 'select', options: UF, editable: true, creatable: true, required: true },
      { name: 'country', label: 'País', type: 'string', editable: true, creatable: true, maxLength: 3, defaultValue: 'BRA' },
      { name: 'isMain', label: 'Principal (isMain)', type: 'boolean', editable: true, creatable: true, help: 'Usado pela integração ERP para escolher o endereço do cliente.' },
    ],
    filters: [
      { name: 'userId', label: 'ID do cliente (CL)' },
      { name: 'postalCode', label: 'CEP' },
      { name: 'city', label: 'Cidade' },
      { name: 'id', label: 'ID do endereço' },
    ],
    sortFields: [
      { value: 'createdIn DESC', label: 'Mais recentes' },
      { value: 'createdIn ASC', label: 'Mais antigos' },
    ],
    defaultSort: 'createdIn DESC',
    listColumns: ['street', 'number', 'neighborhood', 'city', 'state', 'postalCode', 'addressName', 'userId', 'id'],
  },
};

/** Texto curto do endereço para listas e confirmações. */
export function addressText(ad: VtexDoc | null | undefined): string {
  if (!ad) return '';
  const s = (k: string) => (ad[k] === undefined || ad[k] === null ? '' : String(ad[k]).trim());
  const line = [s('street'), s('number')].filter(Boolean).join(', ');
  const place = [s('neighborhood'), [s('city'), s('state')].filter(Boolean).join('/')].filter(Boolean).join(' — ');
  const cep = onlyDigits(ad['postalCode']);
  return [line, place, cep ? `CEP ${cep.length === 8 ? cep.slice(0, 5) + '-' + cep.slice(5) : cep}` : ''].filter(Boolean).join(' · ') || s('id');
}

export function entityByRoute(route: string): EntityMeta | undefined {
  return Object.values(ENTITIES).find((e) => e.route === route);
}

export function entityByApiPath(path: string): EntityMeta | undefined {
  return Object.values(ENTITIES).find((e) => e.apiPath === path);
}

// ---------------------------------------------------------------------------------------------
// Documentos
// ---------------------------------------------------------------------------------------------

export function onlyDigits(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).replace(/\D/g, '');
}

export function isValidCpf(value: unknown): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  for (const size of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(cpf[i]) * (size + 1 - i);
    const digit = ((sum * 10) % 11) % 10;
    if (digit !== Number(cpf[size])) return false;
  }
  return true;
}

export function isValidCnpj(value: unknown): boolean {
  const cnpj = onlyDigits(value);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const calc = (size: number): number => {
    const weights = size === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(cnpj[i]) * weights[i];
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13]);
}

export function isValidEmail(value: unknown): boolean {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function formatDocument(value: unknown): string {
  const d = onlyDigits(value);
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return value === null || value === undefined ? '' : String(value);
}

// ---------------------------------------------------------------------------------------------
// Comparação de campos (PATCH parcial)
// ---------------------------------------------------------------------------------------------

export interface FieldChange {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
}

/** Normaliza para comparação: vazio, nulo e indefinido são equivalentes; textos sem espaços nas pontas. */
export function normalizeValue(field: FieldMeta | undefined, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    const v = value.trim();
    if (v === '') return null;
    if (field && (field.type === 'cpf' || field.type === 'cnpj' || field.type === 'cep')) return onlyDigits(v);
    if (field && field.type === 'boolean') return v === 'true';
    return v;
  }
  if (field && field.type === 'boolean') return Boolean(value);
  return value;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

/**
 * Compara o documento original com o editado e devolve só os campos editáveis que mudaram.
 * Campos de sistema, somente leitura ou desconhecidos são ignorados.
 */
export function computeChanges(entity: EntityName, original: VtexDoc, edited: VtexDoc): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of ENTITIES[entity].fields) {
    if (!field.editable || field.system) continue;
    if (!(field.name in edited)) continue;
    const before = normalizeValue(field, original[field.name]);
    const after = normalizeValue(field, edited[field.name]);
    if (!sameValue(before, after)) changes.push({ field: field.name, label: field.label, before, after });
  }
  return changes;
}

export function changesToPatch(changes: FieldChange[]): VtexDoc {
  const body: VtexDoc = {};
  for (const c of changes) body[c.field] = c.after;
  return body;
}

// ---------------------------------------------------------------------------------------------
// Validação de formato (inclusão e edição)
// ---------------------------------------------------------------------------------------------

export interface Issue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  field?: string;
  ids?: string[];
}

/** Valida formato e obrigatoriedade. `mode` = create valida campos de inclusão; edit valida só os alterados. */
export function validateFields(entity: EntityName, data: VtexDoc, mode: 'create' | 'edit'): Issue[] {
  const issues: Issue[] = [];
  const meta = ENTITIES[entity];
  for (const field of meta.fields) {
    const allowed = mode === 'create' ? field.creatable : field.editable;
    if (!allowed) continue;
    const present = field.name in data;
    if (mode === 'edit' && !present) continue;
    const value = normalizeValue(field, data[field.name]);
    if (value === null) {
      if (field.required) issues.push({ severity: 'error', code: 'REQUIRED', field: field.name, message: `Informe ${field.label}.` });
      continue;
    }
    if (field.type === 'email' && !isValidEmail(value)) {
      issues.push({ severity: 'error', code: 'INVALID_EMAIL', field: field.name, message: `${field.label}: e-mail inválido.` });
    }
    if (field.type === 'cpf' && !isValidCpf(value)) {
      issues.push({ severity: 'error', code: 'INVALID_CPF', field: field.name, message: `${field.label}: CPF inválido.` });
    }
    if (field.type === 'cep' && String(value).length !== 8) {
      issues.push({ severity: 'error', code: 'INVALID_CEP', field: field.name, message: `${field.label}: informe os 8 dígitos do CEP.` });
    }
    if (field.type === 'cnpj' && !isValidCnpj(value)) {
      issues.push({ severity: 'error', code: 'INVALID_CNPJ', field: field.name, message: `${field.label}: CNPJ inválido.` });
    }
    if (field.type === 'select' && field.options && !field.options.some((o) => o.value === value)) {
      issues.push({ severity: 'error', code: 'INVALID_OPTION', field: field.name, message: `${field.label}: valor não permitido.` });
    }
    if (field.maxLength && typeof value === 'string' && value.length > field.maxLength) {
      issues.push({ severity: 'error', code: 'TOO_LONG', field: field.name, message: `${field.label}: máximo de ${field.maxLength} caracteres.` });
    }
  }
  if (entity === 'CL' && mode === 'create') {
    const corporate = data['isCorporate'] === true || data['isCorporate'] === 'true';
    const cpf = normalizeValue(undefined, data['document']);
    const cnpj = normalizeValue(undefined, data['corporateDocument']);
    if (corporate && !cnpj) issues.push({ severity: 'error', code: 'REQUIRED', field: 'corporateDocument', message: 'Pessoa jurídica: informe o CNPJ.' });
    if (!corporate && !cpf) issues.push({ severity: 'error', code: 'REQUIRED', field: 'document', message: 'Pessoa física: informe o CPF.' });
    if (!corporate && cnpj) issues.push({ severity: 'error', code: 'PERSON_TYPE', field: 'corporateDocument', message: 'Pessoa física não deve ter CNPJ. Marque pessoa jurídica ou remova o CNPJ.' });
    if (!corporate && (data['organizationId'] || data['costCenterId'])) {
      issues.push({ severity: 'error', code: 'PERSON_TYPE', field: 'organizationId', message: 'Pessoa física não pode ter organização nem centro de custo.' });
    }
  }
  return issues;
}

/** Monta o corpo de inclusão só com os campos permitidos. Campos de endereço viram `addresses[0]`. */
export function buildCreateBody(entity: EntityName, data: VtexDoc): VtexDoc {
  const body: VtexDoc = {};
  const address: VtexDoc = {};
  for (const field of ENTITIES[entity].fields) {
    if (!field.creatable) continue;
    const value = normalizeValue(field, data[field.name] ?? field.defaultValue);
    if (value === null) continue;
    if (field.group === 'address') address[field.name] = value;
    else body[field.name] = value;
  }
  if (entity === 'cost_centers' && Object.keys(address).length) {
    body['addresses'] = [{ addressType: 'commercial', country: 'BRA', ...address, postalCode: onlyDigits(address['postalCode']) }];
  }
  if (entity === 'CL') {
    body['documentType'] = body['document'] ? 'cpf' : body['corporateDocument'] ? 'cnpj' : undefined;
    if (body['documentType'] === undefined) delete body['documentType'];
  }
  return body;
}

// ---------------------------------------------------------------------------------------------
// Vínculos B2B
// ---------------------------------------------------------------------------------------------

/** `active` ausente conta como ativo: a integração cria b2b_users sem esse campo. */
export function isActiveUser(user: VtexDoc): boolean {
  const a = user['active'];
  return !(a === false || a === 'false' || a === 0);
}

export interface B2BContext {
  cl?: VtexDoc | null;
  users: VtexDoc[];
  costCenters: VtexDoc[];
  organizations: VtexDoc[];
  /** Usuários B2B de OUTROS clientes cujo centro de custo tem o mesmo CNPJ (a unicidade é por CNPJ). */
  peerUsers?: VtexDoc[];
}

export interface B2BLinkView {
  userId: string;
  email: string;
  active: boolean;
  cnpj: string;
  orgId: string;
  costId: string;
  coherent: boolean;
  problems: string[];
}

export interface B2BAnalysis {
  links: B2BLinkView[];
  conflicts: { cnpj: string; userIds: string[] }[];
  issues: Issue[];
  personType: 'PF' | 'PJ' | 'indefinido';
}

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

/** Analisa um usuário B2B contra os centros de custo e organizações conhecidos. */
export function describeLink(user: VtexDoc, costCenters: VtexDoc[], organizations: VtexDoc[], clId?: string): B2BLinkView {
  const problems: string[] = [];
  const cc = costCenters.find((c) => str(c['id']) === str(user['costId']));
  const org = organizations.find((o) => str(o['id']) === str(user['orgId']));
  if (!str(user['costId'])) problems.push('sem centro de custo (costId)');
  else if (!cc) problems.push('centro de custo não encontrado');
  if (!str(user['orgId'])) problems.push('sem organização (orgId)');
  else if (!org) problems.push('organização não encontrada');
  if (cc && str(cc['organization']) !== str(user['orgId'])) problems.push('centro de custo pertence a outra organização');
  if (cc && !onlyDigits(cc['businessDocument'])) problems.push('centro de custo sem CNPJ');
  if (clId && str(user['clId']) !== clId) problems.push('clId diferente do cliente');
  const coherent = problems.length === 0;
  // Situação da organização é aviso, não incoerência estrutural do vínculo.
  if (org && str(org['status']) && str(org['status']) !== 'active') problems.push(`organização ${str(org['status'])}`);
  return {
    userId: str(user['id']),
    email: str(user['email']),
    active: isActiveUser(user),
    cnpj: cc ? onlyDigits(cc['businessDocument']) : '',
    orgId: str(user['orgId']),
    costId: str(user['costId']),
    coherent,
    problems,
  };
}

/** Agrupa vínculos ativos por CNPJ e aponta CNPJs com mais de um ativo. */
export function activeConflicts(links: B2BLinkView[]): { cnpj: string; userIds: string[] }[] {
  const map = new Map<string, string[]>();
  for (const l of links) {
    if (!l.active || !l.cnpj) continue;
    map.set(l.cnpj, [...(map.get(l.cnpj) ?? []), l.userId]);
  }
  return [...map.entries()].filter(([, ids]) => ids.length > 1).map(([cnpj, userIds]) => ({ cnpj, userIds: userIds.sort() }));
}

/**
 * Diagnóstico de um cliente (CL) e seus vínculos. Não altera nada: só descreve divergências
 * entre tipo de pessoa, documentos e relações B2B.
 */
export function analyzeCustomer(ctx: B2BContext): B2BAnalysis {
  const cl = ctx.cl ?? {};
  const clId = str(cl['id']);
  const links = ctx.users
    .slice()
    .sort((a, b) => str(a['id']).localeCompare(str(b['id'])))
    .map((u) => describeLink(u, ctx.costCenters, ctx.organizations, clId || undefined));
  const issues: Issue[] = [];
  const cpf = onlyDigits(cl['document']);
  const cnpj = onlyDigits(cl['corporateDocument']);
  const corporate = cl['isCorporate'] === true || cl['isCorporate'] === 'true';
  const hasB2B = links.length > 0 || !!str(cl['organizationId']) || !!str(cl['costCenterId']);

  let personType: B2BAnalysis['personType'] = 'indefinido';
  const cpfOk = isValidCpf(cpf);
  const cnpjOk = isValidCnpj(cnpj);
  const docLooksCnpj = cpf.length === 14 && isValidCnpj(cpf);
  if (cnpjOk || docLooksCnpj) personType = 'PJ';
  else if (cpfOk) personType = 'PF';

  if (cpf && !cpfOk && !docLooksCnpj) issues.push({ severity: 'warning', code: 'DOC_INVALID', field: 'document', message: 'O campo document não contém um CPF válido.' });
  if (docLooksCnpj) issues.push({ severity: 'warning', code: 'DOC_CNPJ_IN_DOCUMENT', field: 'document', message: 'O campo document contém um CNPJ. Confira se o cadastro é de pessoa jurídica.' });
  if (cnpj && !cnpjOk) issues.push({ severity: 'warning', code: 'DOC_INVALID', field: 'corporateDocument', message: 'O campo corporateDocument não contém um CNPJ válido.' });
  if (!cpf && !cnpj) issues.push({ severity: 'warning', code: 'DOC_MISSING', message: 'Cliente sem CPF e sem CNPJ.' });
  if (corporate && personType === 'PF') issues.push({ severity: 'warning', code: 'PERSON_TYPE', field: 'isCorporate', message: 'Marcado como pessoa jurídica, mas só tem CPF válido.' });
  if (!corporate && personType === 'PJ') issues.push({ severity: 'warning', code: 'PERSON_TYPE', field: 'isCorporate', message: 'Tem CNPJ válido, mas não está marcado como pessoa jurídica.' });
  if (personType === 'PF' && hasB2B) issues.push({ severity: 'warning', code: 'PF_WITH_B2B', message: 'Pessoa física com organização, centro de custo ou usuário B2B.' });

  const active = links.filter((l) => l.active);
  const peerLinks = (ctx.peerUsers ?? [])
    .filter((u) => !ctx.users.some((own) => str(own['id']) === str(u['id'])))
    .map((u) => describeLink(u, ctx.costCenters, ctx.organizations));
  const ownCnpjs = new Set(active.map((l) => l.cnpj).filter(Boolean));
  const conflicts = activeConflicts([...links, ...peerLinks]).filter((c) => ownCnpjs.has(c.cnpj));
  for (const c of conflicts) {
    issues.push({ severity: 'error', code: 'DUPLICATE_ACTIVE', ids: c.userIds, message: `CNPJ ${formatDocument(c.cnpj)} tem ${c.userIds.length} usuários B2B ativos. Deve haver no máximo um. Inative os vínculos excedentes.` });
  }
  for (const l of active.filter((x) => !x.coherent)) {
    issues.push({ severity: 'error', code: 'INCOHERENT_LINK', ids: [l.userId], message: `Usuário B2B ativo ${l.userId} incoerente: ${l.problems.join(', ')}.` });
  }
  if (personType === 'PJ' && active.length === 0) {
    const inactive = links.length - active.length;
    issues.push({ severity: 'warning', code: 'NO_ACTIVE_LINK', message: inactive ? `Pessoa jurídica sem usuário B2B ativo (${inactive} vínculo(s) inativo(s) só como histórico).` : 'Pessoa jurídica sem usuário B2B.' });
  }
  if (personType === 'PJ' && cnpjOk) {
    const own = active.filter((l) => l.cnpj === cnpj);
    if (active.length > 0 && own.length === 0) issues.push({ severity: 'info', code: 'OTHER_CNPJ', message: 'Os vínculos ativos deste cliente são de outro CNPJ.' });
  }

  const clOrg = str(cl['organizationId']);
  const clCost = str(cl['costCenterId']);
  const coherentActive = active.filter((l) => l.coherent);
  if (clCost && !coherentActive.some((l) => l.costId === clCost)) {
    issues.push({ severity: 'warning', code: 'CL_COST_DIVERGENT', field: 'costCenterId', message: 'CL.costCenterId não corresponde a nenhum usuário B2B ativo e coerente deste cliente.' });
  }
  if (clOrg && !coherentActive.some((l) => l.orgId === clOrg)) {
    issues.push({ severity: 'warning', code: 'CL_ORG_DIVERGENT', field: 'organizationId', message: 'CL.organizationId não corresponde a nenhum usuário B2B ativo e coerente deste cliente.' });
  }
  if (clCost) {
    const cc = ctx.costCenters.find((c) => str(c['id']) === clCost);
    if (cc && clOrg && str(cc['organization']) !== clOrg) {
      issues.push({ severity: 'warning', code: 'CL_COST_OTHER_ORG', field: 'costCenterId', message: 'O centro de custo do CL pertence a outra organização.' });
    }
  }
  if (!clCost && !clOrg && coherentActive.length > 0) {
    issues.push({ severity: 'info', code: 'CL_WITHOUT_LINK', message: 'CL sem organização e centro de custo preenchidos, embora haja vínculo ativo.' });
  }
  return { links, conflicts, issues, personType };
}

/**
 * Regra de unicidade para gravar um usuário B2B (inclusão ou edição).
 * `candidate` é o estado final do usuário; `sameCnpjUsers` são os demais usuários cujos centros de
 * custo têm o mesmo CNPJ (o próprio candidato pode estar na lista e é ignorado).
 * Bloqueia quando o resultado deixaria o CNPJ com mais de um ativo. Inativar é sempre permitido.
 */
export function checkActiveUniqueness(candidate: VtexDoc, sameCnpjUsers: VtexDoc[], cnpj: string): Issue[] {
  if (!isActiveUser(candidate)) return [];
  const others = sameCnpjUsers.filter((u) => str(u['id']) !== str(candidate['id']) && isActiveUser(u));
  if (others.length === 0) return [];
  const ids = others.map((u) => str(u['id'])).sort();
  return [{
    severity: 'error',
    code: 'DUPLICATE_ACTIVE',
    ids,
    message: `O CNPJ ${formatDocument(cnpj)} já tem usuário B2B ativo (${ids.join(', ')}). Inative o vínculo existente antes de ativar ou incluir outro.`,
  }];
}

// ---------------------------------------------------------------------------------------------
// Pedidos (somente consulta)
// ---------------------------------------------------------------------------------------------

/** Status do OMS da VTEX com rótulo em português. */
export const ORDER_STATUS = [
  { value: 'ready-for-handling', label: 'Pronto para manuseio' },
  { value: 'handling', label: 'Em manuseio' },
  { value: 'invoiced', label: 'Faturado' },
  { value: 'canceled', label: 'Cancelado' },
  { value: 'cancellation-requested', label: 'Cancelamento solicitado' },
  { value: 'payment-pending', label: 'Pagamento pendente' },
  { value: 'payment-approved', label: 'Pagamento aprovado' },
  { value: 'waiting-for-sellers-confirmation', label: 'Aguardando confirmação do seller' },
  { value: 'window-to-cancel', label: 'Janela de cancelamento' },
  { value: 'invoice', label: 'Faturando' },
];


export function orderStatusLabel(status: string): string {
  return ORDER_STATUS.find((s) => s.value === status)?.label ?? status;
}

// ---------------------------------------------------------------------------------------------
// Documento do cliente (CL) para exibição em pedidos
// ---------------------------------------------------------------------------------------------

export interface CustomerDocument {
  /** Só dígitos; vazio quando não é possível decidir com segurança. */
  value: string;
  field: 'document' | 'corporateDocument' | '';
  /** Inconsistência que impediu a escolha ou que acompanha o valor escolhido. */
  issue: string;
}

/**
 * Documento do CL. Mesma base da integração ERP (vtexOrder:ResolveDocument): um único documento vale;
 * CPF e CNPJ diferentes no mesmo CL são ambíguos. Aqui o desempate só acontece com isCorporate=true
 * e CNPJ válido, porque isCorporate=false é o valor padrão e não comprova pessoa física.
 */
export function customerDocument(cl: VtexDoc | null | undefined): CustomerDocument {
  if (!cl) return { value: '', field: '', issue: 'Cliente (CL) não encontrado.' };
  const doc = onlyDigits(cl['document']);
  const corp = onlyDigits(cl['corporateDocument']);
  const corporate = cl['isCorporate'] === true || cl['isCorporate'] === 'true';
  const candidates: { value: string; field: CustomerDocument['field']; kind: 'PF' | 'PJ' }[] = [];
  if (isValidCnpj(corp)) candidates.push({ value: corp, field: 'corporateDocument', kind: 'PJ' });
  if (isValidCpf(doc)) candidates.push({ value: doc, field: 'document', kind: 'PF' });
  else if (isValidCnpj(doc)) candidates.push({ value: doc, field: 'document', kind: 'PJ' });
  const distinct = [...new Map(candidates.map((c) => [c.value, c])).values()];

  if (!distinct.length) {
    return { value: '', field: '', issue: doc || corp ? 'CL sem CPF ou CNPJ válido.' : 'CL sem documento.' };
  }
  if (distinct.length === 1) {
    const c = distinct[0];
    return { value: c.value, field: c.field, issue: corporate && c.kind === 'PF' ? 'CL marcado como pessoa jurídica, mas só tem CPF.' : '' };
  }
  const pj = distinct.filter((c) => c.kind === 'PJ');
  if (corporate && pj.length === 1) {
    return { value: pj[0].value, field: pj[0].field, issue: '' };
  }
  return { value: '', field: '', issue: `CL com documentos divergentes (document ${formatDocument(doc)} / corporateDocument ${formatDocument(corp)}).` };
}
