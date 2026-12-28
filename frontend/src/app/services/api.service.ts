import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable, TimeoutError, throwError, timer } from 'rxjs';
import { catchError, retry, timeout } from 'rxjs/operators';
import { ENTITIES, EntityName, Issue, VtexDoc } from '../domain/vtex-domain';
import { BackendConfigService } from './backend-config.service';
import { ConnectionService } from './connection.service';
import { ApiError, CreateResult, DeletePlan, DeleteResult, OrderAccount, OrderPage, PagedResult, PatchResult, Relations } from './api.models';

const READ_TIMEOUT_MS = 45000;
const WRITE_TIMEOUT_MS = 60000;
/** As mensagens são tratadas aqui; o PoHttpInterceptor não exibe a própria notificação. */
const HEADERS = new HttpHeaders({ 'X-PO-No-Message': 'true' });

const OPERATION: Record<string, string> = { GET: 'consulta', POST: 'inclusão', PATCH: 'alteração' };

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly connection = inject(ConnectionService);
  private readonly backend = inject(BackendConfigService);

  list(entity: EntityName, filters: Record<string, string>, page: number, pageSize: number, sort: string): Observable<PagedResult<VtexDoc>> {
    const params = this.params({ ...filters, page: String(page), pageSize: String(pageSize), sort });
    return this.get(`/${ENTITIES[entity].apiPath}`, ENTITIES[entity].plural, params);
  }

  getOne(entity: EntityName, id: string): Observable<{ item: VtexDoc }> {
    return this.get(`/${ENTITIES[entity].apiPath}/${encodeURIComponent(id)}`, ENTITIES[entity].label);
  }

  relations(entity: EntityName, id: string): Observable<Relations> {
    return this.get(`/${ENTITIES[entity].apiPath}/${encodeURIComponent(id)}/relations`, ENTITIES[entity].label);
  }

  validate(entity: EntityName, mode: 'create' | 'edit', data: VtexDoc, id?: string): Observable<{ issues: Issue[] }> {
    const path = id ? `/${ENTITIES[entity].apiPath}/${encodeURIComponent(id)}/validate` : `/${ENTITIES[entity].apiPath}/validate`;
    return this.write('POST', path, ENTITIES[entity].label, { mode, data, id }, 'validação');
  }

  create(entity: EntityName, data: VtexDoc, acknowledgeWarnings: boolean, requestId: string): Observable<CreateResult> {
    return this.write('POST', `/${ENTITIES[entity].apiPath}`, ENTITIES[entity].label, { data, acknowledgeWarnings, requestId });
  }

  patch(entity: EntityName, id: string, changes: VtexDoc, original: VtexDoc, acknowledgeWarnings: boolean, requestId: string): Observable<PatchResult> {
    return this.write('PATCH', `/${ENTITIES[entity].apiPath}/${encodeURIComponent(id)}`, ENTITIES[entity].label, { changes, original, acknowledgeWarnings, requestId });
  }

  /** Resumo do que será excluído (com dependentes, na ordem de exclusão). */
  deletePlan(entity: EntityName, id: string): Observable<DeletePlan> {
    return this.get(`/${ENTITIES[entity].apiPath}/${encodeURIComponent(id)}/delete-plan`, ENTITIES[entity].label);
  }

  /** Executa a exclusão confirmada; o backend recusa se os registros mudaram desde o resumo. */
  deleteConfirmed(entity: EntityName, id: string, confirmIds: string[], requestId: string): Observable<DeleteResult> {
    return this.write('POST', `/${ENTITIES[entity].apiPath}/${encodeURIComponent(id)}/delete`, ENTITIES[entity].label, { confirmIds, requestId }, 'exclusão');
  }

  /** Contas VTEX pesquisadas nos pedidos e se o backend tem credencial para cada uma. */
  orderAccounts(): Observable<{ items: OrderAccount[] }> {
    return this.get('/order-accounts', 'contas de pedidos');
  }

  /** fresh: o backend relê os pedidos na VTEX em vez de usar o cache curto (Atualizar). */
  orders(filters: Record<string, string>, page: number, pageSize: number, fresh = false): Observable<OrderPage> {
    return this.get('/orders', 'pedidos', this.params({ ...filters, page: String(page), pageSize: String(pageSize), fresh: fresh ? '1' : '' }));
  }

  order(account: string, orderId: string, fresh = false): Observable<{ item: VtexDoc }> {
    return this.get(`/orders/${encodeURIComponent(orderId)}`, 'pedido', this.params({ account, fresh: fresh ? '1' : '' }));
  }

  /** Falhas de VTEX atualizam o indicador de conexão. */
  private track(e: ApiError): ApiError {
    this.connection.reportFailure(e.code, e.message);
    return e;
  }

  private params(values: Record<string, string>): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(values)) if (v !== undefined && v !== null && String(v).trim() !== '') p = p.set(k, String(v).trim());
    return p;
  }

  /** Leituras: timeout e até 2 novas tentativas para falhas transitórias (rede, 429, 502, 503, 504). */
  private get<T>(path: string, entity: string, params?: HttpParams): Observable<T> {
    return this.http.get<T>(this.backend.url + path, { params, headers: HEADERS }).pipe(
      timeout(READ_TIMEOUT_MS),
      retry({ count: 2, delay: (err, n) => (isTransient(err) ? timer(800 * 2 ** (n - 1)) : throwError(() => err)) }),
      catchError((err) => throwError(() => this.track(toApiError(err, entity, 'consulta', this.backend.url)))),
    );
  }

  /** Gravações: nunca repetidas automaticamente pela tela, para não duplicar inclusões. */
  private write<T>(method: 'POST' | 'PATCH', path: string, entity: string, body: unknown, operation?: string): Observable<T> {
    return this.http.request<T>(method, this.backend.url + path, { body, headers: HEADERS }).pipe(
      timeout(WRITE_TIMEOUT_MS),
      catchError((err) => throwError(() => this.track(toApiError(err, entity, operation ?? OPERATION[method], this.backend.url)))),
    );
  }
}

function isTransient(err: unknown): boolean {
  return err instanceof HttpErrorResponse && [0, 429, 502, 503, 504].includes(err.status);
}

export function toApiError(err: unknown, entity: string, operation: string, backendUrl = ""): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof TimeoutError) {
    return new ApiError(0, 'TIMEOUT', 'O backend não respondeu no tempo limite. Confira a conexão; numa gravação, atualize o registro antes de tentar de novo, pois ela pode ter sido concluída.', entity, operation);
  }
  if (err instanceof HttpErrorResponse) {
    const b = (err.error ?? {}) as Record<string, unknown>;
    const message = typeof b['message'] === 'string' && b['message'] ? (b['message'] as string)
      : err.status === 0 ? `Sem comunicação com o backend do gestao-vtex (${backendUrl}). Confira se ele está em execução.`
      : 'Erro inesperado no backend.';
    return new ApiError(err.status, String(b['code'] ?? (err.status === 0 ? 'BACKEND_OFFLINE' : `HTTP_${err.status}`)), message,
      String(b['entity'] ?? entity), String(b['operation'] ?? operation), Array.isArray(b['details']) ? (b['details'] as Issue[]) : [],
      typeof b['vtexStatus'] === 'number' ? (b['vtexStatus'] as number) : undefined);
  }
  return new ApiError(0, 'UNKNOWN', err instanceof Error ? err.message : 'Erro desconhecido.', entity, operation);
}
