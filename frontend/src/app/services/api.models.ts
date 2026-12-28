import { Issue, VtexDoc } from '../domain/vtex-domain';

export interface PagedResult<T> {
  items: T[];
  hasNext: boolean;
  total?: number;
  page: number;
  pageSize: number;
  filteredOnPage?: boolean;
}

export interface Relations {
  item: VtexDoc;
  customers?: VtexDoc[];
  organizations?: VtexDoc[];
  costCenters?: VtexDoc[];
  users?: VtexDoc[];
  peerUsers?: VtexDoc[];
  /** Endereços (AD) do cliente, até 100; addressTotal é o total informado pela VTEX. */
  addresses?: VtexDoc[];
  addressTotal?: number;
}

export interface PatchResult {
  item: VtexDoc;
  applied: string[];
  skipped: string[];
}

export interface CreateResult {
  item: VtexDoc;
  issues: Issue[];
}

/** Erro de API normalizado: sempre diz operação, entidade e status. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly entity: string,
    readonly operation: string,
    readonly details: Issue[] = [],
    readonly vtexStatus?: number,
  ) {
    super(message);
  }

  /** Texto para o operador: o que falhou, onde e o que fazer. */
  get display(): string {
    const status = this.status ? `HTTP ${this.status}` : 'sem resposta';
    const vtex = this.vtexStatus ? `, VTEX ${this.vtexStatus}` : '';
    return `Falha na ${this.operation} de ${this.entity} (${status}${vtex}): ${this.message}`;
  }
}

/** Conta VTEX de pedidos. available=false quando o backend não tem as credenciais dela. */
export interface OrderAccount {
  account: string;
  available: boolean;
  message?: string;
}

/** Página de pedidos de uma ou mais contas. accountErrors: contas que falharam; as demais vêm normalmente. */
export interface OrderPage extends PagedResult<Record<string, unknown>> {
  collisions?: string[];
  /** Motivo de não haver total exato (falha de conta, nome conferido na página). */
  totalNote?: string;
  accountErrors?: { account: string; code: string; message: string; vtexStatus?: number }[];
}

/** Passo de uma exclusão: só organizations, cost_centers, b2b_users e endereços (CL nunca). */
export interface DeleteStep {
  entity: 'organizations' | 'cost_centers' | 'b2b_users' | 'AD';
  id: string;
  label: string;
}

export interface DeletePlan {
  target: { entity: string; id: string; label: string; customer?: { id: string; label: string } };
  /** Na ordem em que serão excluídos: usuários B2B, centros de custo, organização. */
  steps: DeleteStep[];
  /** Impedem a exclusão (registro compartilhado com outra organização, busca incompleta). */
  blockers: string[];
  /** Efeitos que não são exclusão (CLs mantidos). */
  notes: string[];
}

export interface DeleteResult {
  completed: boolean;
  deleted: DeleteStep[];
  /** Já não existiam na VTEX quando chegou a vez deles. */
  absent: DeleteStep[];
  failed: (DeleteStep & { message: string }) | null;
  /** Não excluídos: o que falhou e os seguintes. */
  remaining: DeleteStep[];
}
