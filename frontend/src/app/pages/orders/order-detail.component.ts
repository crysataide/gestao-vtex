import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { PoInfoModule, PoLoadingModule, PoNotificationService, PoPageAction, PoPageModule, PoTableColumn, PoTableModule, PoTagModule, PoWidgetModule } from '@po-ui/ng-components';
import { formatDocument, orderStatusLabel } from '../../domain/vtex-domain';
import { ApiService } from '../../services/api.service';
import { ApiError } from '../../services/api.models';
import { NavigationHistoryService } from '../../services/navigation-history.service';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

/** Detalhe do pedido (OMS) da conta indicada. Somente consulta. */
@Component({
  selector: 'app-order-detail',
  imports: [PoPageModule, PoWidgetModule, PoInfoModule, PoTableModule, PoTagModule, PoLoadingModule, CurrencyPipe, DatePipe],
  templateUrl: './order-detail.component.html',
})
export class OrderDetailComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly notification = inject(PoNotificationService);
  private readonly history = inject(NavigationHistoryService);
  private readonly destroyRef = inject(DestroyRef);
  private sub?: Subscription;

  account = '';
  orderId = '';
  order = signal<AnyRecord | null>(null);
  loading = signal(false);
  errorText = signal('');
  updatedAt = signal('');
  actions: PoPageAction[] = [];

  readonly itemColumns: PoTableColumn[] = [
    { property: 'refId', label: 'Código' },
    { property: 'name', label: 'Produto' },
    { property: 'quantity', label: 'Qtd.', type: 'number' },
    { property: 'unit', label: 'Preço', type: 'currency', format: 'BRL' },
    { property: 'total', label: 'Total', type: 'currency', format: 'BRL' },
  ];

  /** Ações recalculadas só quando o pedido muda (não a cada ciclo de tela). */
  private buildActions(): void {
    const a: PoPageAction[] = [
      { label: 'Voltar', icon: 'an an-arrow-left', action: () => this.history.back('/pedidos') },
      { label: 'Atualizar', icon: 'an an-arrows-clockwise', action: () => this.load(true), disabled: () => this.loading() },
    ];
    // Cliente pelo CL com userId = userProfileId do pedido (identificador único do usuário VTEX)
    if (this.customerId) a.splice(1, 0, { label: 'Abrir cliente', icon: 'an an-user', action: () => this.openCustomer() });
    this.actions = a;
  }

  get client(): AnyRecord {
    return (this.order()?.['clientProfileData'] ?? {}) as AnyRecord;
  }

  get address(): AnyRecord {
    return ((this.order()?.['shippingData'] as AnyRecord | undefined)?.['address'] ?? {}) as AnyRecord;
  }

  get customerId(): string {
    return String(this.order()?.['customerId'] ?? '');
  }

  /** Documento do CL; sem decisão segura, o motivo. */
  get documentText(): string {
    const o = this.order();
    const doc = String(o?.['document'] ?? '');
    const issue = String(o?.['documentIssue'] ?? '');
    if (!doc) return issue ? `Inconsistente: ${issue}` : '—';
    return formatDocument(doc) + (o?.['documentField'] ? ` (${o['documentField']})` : '') + (issue ? ` — ${issue}` : '');
  }

  /** Forma de pagamento pela regra da integração ERP (C5_XFORMA) e os pagamentos como vieram da VTEX. */
  get paymentRule(): string {
    return String(this.order()?.['paymentText'] ?? '') || '—';
  }

  get payments(): string {
    const tx = ((this.order()?.['paymentData'] as AnyRecord | undefined)?.['transactions'] ?? []) as AnyRecord[];
    return tx.flatMap((t) => ((t['payments'] ?? []) as AnyRecord[]).map((p) => `${p['paymentSystemName'] ?? '?'} [${p['group'] ?? '?'}] ${p['installments'] ?? 1}x`)).join(', ') || '—';
  }

  openCustomer(): void {
    if (this.customerId) this.router.navigate(['/clientes', this.customerId]);
  }

  /** Linhas montadas uma vez por consulta (um array novo a cada ciclo faria o po-table entrar em laço). */
  items: AnyRecord[] = [];

  private buildItems(): void {
    this.items = ((this.order()?.['items'] ?? []) as AnyRecord[]).map((i) => ({
      ...i, unit: Number(i['sellingPrice'] ?? i['price'] ?? 0) / 100, total: (Number(i['sellingPrice'] ?? i['price'] ?? 0) * Number(i['quantity'] ?? 0)) / 100,
    }));
  }

  doc(v: unknown): string {
    return formatDocument(v) || '—';
  }

  statusLabel(s: unknown): string {
    return orderStatusLabel(String(s ?? ''));
  }

  ngOnInit(): void {
    this.buildActions();
    this.destroyRef.onDestroy(() => this.sub?.unsubscribe());
    this.route.paramMap.subscribe((p) => {
      this.account = p.get('account') ?? '';
      this.orderId = p.get('orderId') ?? '';
      this.load();
    });
  }

  /** fresh (Atualizar): relê o pedido na VTEX em vez do cache curto do backend. */
  load(fresh = false): void {
    if (fresh && this.loading()) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.errorText.set('');
    this.sub = this.api.order(this.account, this.orderId, fresh).subscribe({
      next: (r) => {
        this.order.set(r.item);
        this.buildItems();
        this.loading.set(false);
        this.updatedAt.set(new Date().toLocaleTimeString('pt-BR'));
        this.buildActions();
        if (fresh) this.notification.success('Pedido atualizado com os dados atuais da VTEX.');
      },
      error: (e: ApiError) => {
        this.loading.set(false);
        this.buildActions();
        this.errorText.set(e.display);
        this.notification.error(e.display);
      },
    });
  }
}
