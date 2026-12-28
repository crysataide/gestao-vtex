import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { PoButtonModule, PoFieldModule, PoNotificationService, PoPageAction, PoPageModule, PoTableColumn, PoTableModule } from '@po-ui/ng-components';
import { ORDER_STATUS, VtexDoc, formatDocument, orderStatusLabel } from '../../domain/vtex-domain';
import { ApiService } from '../../services/api.service';
import { ApiError, OrderAccount } from '../../services/api.models';

const DAY = 24 * 3600 * 1000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Linhas mantidas na tela; acima disso o operador refina os filtros. */
const MAX_ROWS = 1000;

/**
 * Pedidos da VTEX (OMS) somente para consulta, nas contas b2bqueirozam e b2bqueirozrr, com a conta
 * de cada pedido. Padrão: "Pronto para manuseio" dos últimos 7 dias, a seleção que o job de importação usa.
 * O ID do pedido pode ser informado com ou sem o prefixo QRZ-: o servidor normaliza.
 */
@Component({
  selector: 'app-order-list',
  imports: [FormsModule, PoPageModule, PoTableModule, PoFieldModule, PoButtonModule],
  templateUrl: './order-list.component.html',
})
export class OrderListComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly notification = inject(PoNotificationService);
  private readonly destroyRef = inject(DestroyRef);
  /** Consulta em andamento: uma nova consulta (ou sair da tela) cancela a anterior. */
  private sub?: Subscription;
  private paramsSub?: Subscription;

  readonly statusOptions = ORDER_STATUS;
  readonly pageSizes = [20, 50, 100].map((n) => ({ value: n, label: `${n} por página` }));
  accounts: { value: string; label: string }[] = [];
  unavailable: OrderAccount[] = [];
  accountErrors: string[] = [];
  collisions: string[] = [];
  f: Record<string, string> = {};
  statuses: string[] = [];
  pageSize = 20;
  page = 1;
  items: Record<string, unknown>[] = [];
  hasNext = false;
  total?: number;
  totalNote = '';
  loading = signal(false);
  errorText = signal('');
  updatedAt = signal('');
  readonly maxRows = MAX_ROWS;
  private restorePages = 1;
  readonly actions: PoPageAction[] = [{ label: 'Atualizar', icon: 'an an-arrows-clockwise', action: () => this.refresh(), disabled: () => this.loading() }];

  readonly columns: PoTableColumn[] = [
    { property: 'orderId', label: 'Pedido', type: 'link', action: (_v: unknown, r: Record<string, unknown>) => this.open(r) },
    { property: 'account', label: 'Conta VTEX' },
    { property: 'collisionText', label: 'Colisão', type: 'label', labels: [{ value: 'sim', label: 'Mesmo ID em outra conta', color: 'color-07' }] },
    { property: 'creationDate', label: 'Criado em', type: 'dateTime' },
    { property: 'status', label: 'Status VTEX', type: 'label', labels: ORDER_STATUS.map((s) => ({ value: s.value, label: s.label, color: s.value === 'ready-for-handling' ? 'color-01' : s.value === 'canceled' ? 'color-07' : s.value === 'invoiced' ? 'color-11' : 'color-08' })) },
    { property: 'clientName', label: 'Cliente' },
    { property: 'docText', label: 'Documento (CL)' },
    { property: 'docAlert', label: 'Situação do documento', type: 'label', labels: [{ value: 'inconsistente', label: 'Inconsistente', color: 'color-07' }] },
    { property: 'value', label: 'Valor', type: 'currency', format: 'BRL' },
    { property: 'paymentText', label: 'Pagamento (regra do ERP)' },
    { property: 'sequence', label: 'Sequência' },
  ];

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      this.sub?.unsubscribe();
      this.paramsSub?.unsubscribe();
    });
    this.sub = this.api.orderAccounts().subscribe({
      next: (r) => {
        const ok = r.items.filter((a) => a.available);
        this.unavailable = r.items.filter((a) => !a.available);
        this.accounts = [{ value: 'all', label: 'Todas as contas' }, ...ok.map((a) => ({ value: a.account, label: a.account }))];
        this.paramsSub = this.route.queryParamMap.subscribe((q) => {
          const has = (k: string) => q.has(k);
          this.f = {
            account: q.get('account') || 'all',
            dateFrom: has('dateFrom') ? (q.get('dateFrom') as string) : iso(new Date(Date.now() - 7 * DAY)),
            dateTo: has('dateTo') ? (q.get('dateTo') as string) : iso(new Date()),
            name: q.get('name') || '',
            document: q.get('document') || '',
            customerId: q.get('customerId') || '',
            orderId: q.get('orderId') || '',
          };
          this.statuses = has('status') ? (q.get('status') || '').split(',').filter(Boolean) : ['ready-for-handling'];
          this.pageSize = Number(q.get('pageSize')) || 20;
          this.restorePages = Math.min(30, Number(q.get('pages')) || 1);
          this.load(true);
        });
      },
      error: (e: ApiError) => this.fail(e),
    });
  }

  search(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { ...this.f, status: this.statuses.join(','), pageSize: this.pageSize } });
  }

  defaults(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { account: this.f['account'] } });
  }

  get canShowMore(): boolean {
    return this.hasNext && this.items.length < MAX_ROWS;
  }

  showMore(): void {
    if (this.canShowMore && !this.loading()) this.load(false);
  }

  /** Refaz a mesma consulta, relendo os pedidos na VTEX (sem o cache curto do backend). */
  refresh(): void {
    if (this.loading()) return;
    this.restorePages = Math.max(1, this.page - 1);
    this.load(true, true);
  }

  /** Quantidade exibida: pedidos carregados e, quando o OMS informa, o total encontrado nas contas. */
  get countText(): string {
    const n = this.items.length;
    if (this.loading() && !n) return 'Consultando a VTEX...';
    const loaded = `${n} pedido(s) carregado(s) na tela`;
    if (this.total === undefined) return `${loaded}. ${this.totalNote || 'Total não informado pela VTEX.'}`;
    if (n >= this.total) return `${this.total} pedido(s) encontrado(s), todos carregados.`;
    return `${loaded} de ${this.total} encontrado(s) (soma do total informado pelo OMS de cada conta).`;
  }

  load(reset: boolean, fresh = false): void {
    // Uma consulta por vez: a anterior é cancelada e a resposta dela nunca entra na lista
    this.sub?.unsubscribe();
    if (reset) {
      this.page = 1;
      this.items = [];
      this.accountErrors = [];
      this.collisions = [];
      this.total = undefined;
    }
    this.loading.set(true);
    this.errorText.set('');
    this.sub = this.api.orders({ ...this.f, status: this.statuses.join(',') }, this.page, this.pageSize, fresh).subscribe({
      next: (r) => {
        this.items = [...this.items, ...r.items.map((o) => this.row(o))].slice(0, MAX_ROWS);
        this.hasNext = r.hasNext;
        this.total = r.total;
        this.totalNote = r.totalNote ?? '';
        this.collisions = [...new Set([...this.collisions, ...(r.collisions ?? [])])];
        this.accountErrors = (r.accountErrors ?? []).map((a) => `${a.account}: ${a.message}${a.vtexStatus ? ` (VTEX ${a.vtexStatus})` : ''}`);
        if (this.accountErrors.length) this.notification.warning(`Falha ao consultar ${this.accountErrors.length === 1 ? 'uma conta' : 'contas'}; os resultados mostrados são só das demais.`);
        this.page++;
        this.loading.set(false);
        if (this.canShowMore && this.page <= this.restorePages) this.load(false, fresh);
        else {
          this.rememberPages();
          this.updatedAt.set(new Date().toLocaleTimeString('pt-BR'));
        }
      },
      error: (e: ApiError) => this.fail(e),
    });
  }

  private rememberPages(): void {
    const pages = this.page - 1;
    this.restorePages = pages;
    const url = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { pages: pages > 1 ? pages : null }, queryParamsHandling: 'merge' }).toString();
    this.location.replaceState(url);
  }

  open(r: Record<string, unknown>): void {
    this.router.navigate(['/pedidos', r['account'], r['orderId']]);
  }

  statusLabel(s: string): string {
    return orderStatusLabel(s);
  }

  private row(o: VtexDoc): Record<string, unknown> {
    // Documento do CL do pedido; sem decisão segura, mostra o motivo no lugar do valor
    const doc = String(o['document'] ?? '');
    const issue = String(o['documentIssue'] ?? '');
    return {
      ...o,
      docText: doc ? formatDocument(doc) + (issue ? ` (${issue})` : '') : issue || '—',
      docAlert: !doc || issue ? 'inconsistente' : '',
      paymentText: String(o['paymentText'] ?? '') || '—',
      collisionText: o['collision'] ? 'sim' : '',
    };
  }

  private fail(e: ApiError): void {
    this.loading.set(false);
    this.errorText.set(e.display);
    this.notification.error(e.display);
  }
}
