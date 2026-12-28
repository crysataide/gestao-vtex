import { Component, DestroyRef, OnInit, ViewChild, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { ActivatedRoute, Router } from '@angular/router';
import {
  PoButtonModule, PoDividerModule, PoLoadingModule, PoNotificationService, PoPageAction, PoPageModule, PoTableAction, PoTableColumn, PoTableModule,
  PoTabsModule, PoTagModule, PoTagType, PoWidgetModule,
} from '@po-ui/ng-components';
import {
  ADDRESS_TYPES, B2BLinkView, ENTITIES, EntityMeta, EntityName, FieldMeta, Issue, VtexDoc, activeConflicts, addressText, analyzeCustomer, describeLink, formatDocument,
  isActiveUser, onlyDigits,
} from '../../domain/vtex-domain';
import { ApiService } from '../../services/api.service';
import { ApiError, DeleteResult, Relations } from '../../services/api.models';
import { NavigationHistoryService } from '../../services/navigation-history.service';
import { DeleteDialogComponent } from '../../components/delete-dialog/delete-dialog.component';
import { EntityFormComponent } from '../../components/entity-form/entity-form.component';
import { IssuesComponent } from '../../components/issues/issues.component';
import { displayValue } from '../../components/field-view/field-view';

/** Registro com seus campos, vínculos navegáveis e diagnóstico B2B. */
@Component({
  selector: 'app-entity-detail',
  imports: [PoPageModule, PoTableModule, PoTabsModule, PoWidgetModule, PoTagModule, PoDividerModule, PoButtonModule, PoLoadingModule, EntityFormComponent, IssuesComponent, DeleteDialogComponent],
  templateUrl: './entity-detail.component.html',
})
export class EntityDetailComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly notification = inject(PoNotificationService);
  private readonly history = inject(NavigationHistoryService);
  private readonly destroyRef = inject(DestroyRef);
  /** Consulta em andamento: Atualizar (ou trocar de registro) cancela a anterior. */
  private sub?: Subscription;
  @ViewChild(EntityFormComponent, { static: true }) form!: EntityFormComponent;
  @ViewChild(DeleteDialogComponent, { static: true }) deleteDialog!: DeleteDialogComponent;

  meta!: EntityMeta;
  id = '';
  item = signal<VtexDoc | null>(null);
  rel: Relations | null = null;
  loading = signal(false);
  errorText = signal('');
  updatedAt = signal('');
  actions: PoPageAction[] = [];
  /** Limite de cada busca de vínculos no backend (uma página da VTEX). */
  readonly relationLimit = 100;
  issues: Issue[] = [];
  links: (B2BLinkView & { clId: string; statusText: string; problemsText: string })[] = [];
  editableFields: FieldMeta[] = [];
  readonlyFields: FieldMeta[] = [];
  systemFields: FieldMeta[] = [];
  suggestion: VtexDoc | null = null;
  readonly neutralTag = PoTagType.Neutral;

  /**
   * Ações por linha nas abas de vínculos: edição (PATCH só com o que mudar) e exclusão pelo mesmo fluxo
   * do detalhe (resumo dos dependentes, confirmação e resultado parcial). CL não tem exclusão.
   */
  readonly orgActions = this.rowActions('organizations', 'id');
  readonly costActions = this.rowActions('cost_centers', 'id');
  readonly userActions = this.rowActions('b2b_users', 'userId');
  readonly addressActions = this.rowActions('AD', 'id');

  readonly addressColumns: PoTableColumn[] = [
    { property: 'text', label: 'Endereço', type: 'link', action: (_v: unknown, r: Record<string, unknown>) => this.go('AD', r['id'] as string) },
    { property: 'typeText', label: 'Tipo' },
    { property: 'mainText', label: 'Principal', type: 'label', labels: [{ value: 'sim', label: 'Principal', color: 'color-11' }] },
    { property: 'receiverName', label: 'Recebedor' },
    { property: 'addressName', label: 'Nome' },
    { property: 'id', label: 'ID' },
  ];

  readonly userColumns: PoTableColumn[] = [
    { property: 'email', label: 'E-mail', type: 'link', action: (_v: unknown, r: Record<string, unknown>) => this.go('b2b_users', r['userId'] as string) },
    { property: 'statusText', label: 'Situação', type: 'label', labels: [
      { value: 'ativo', label: 'Ativo', color: 'color-11' },
      { value: 'inativo', label: 'Inativo', color: 'color-07' },
    ] },
    { property: 'cnpjText', label: 'CNPJ (centro de custo)' },
    { property: 'coherentText', label: 'Coerência', type: 'label', labels: [
      { value: 'ok', label: 'Coerente', color: 'color-11' },
      { value: 'erro', label: 'Incoerente', color: 'color-07' },
    ] },
    { property: 'problemsText', label: 'Observações' },
    { property: 'userId', label: 'ID b2b_users' },
    { property: 'clId', label: 'clId', type: 'link', action: (v: unknown) => this.go('CL', v as string) },
    { property: 'orgId', label: 'orgId', type: 'link', action: (v: unknown) => this.go('organizations', v as string) },
    { property: 'costId', label: 'costId', type: 'link', action: (v: unknown) => this.go('cost_centers', v as string) },
  ];
  readonly customerColumns: PoTableColumn[] = [
    { property: 'email', label: 'E-mail', type: 'link', action: (_v: unknown, r: Record<string, unknown>) => this.go('CL', r['id'] as string) },
    { property: 'name', label: 'Nome' },
    { property: 'docText', label: 'Documento' },
    { property: 'organizationId', label: 'CL.organizationId' },
    { property: 'costCenterId', label: 'CL.costCenterId' },
    { property: 'id', label: 'ID' },
  ];
  readonly orgColumns: PoTableColumn[] = [
    { property: 'name', label: 'Nome', type: 'link', action: (_v: unknown, r: Record<string, unknown>) => this.go('organizations', r['id'] as string) },
    { property: 'status', label: 'Situação', type: 'label', labels: [
      { value: 'active', label: 'Ativa', color: 'color-11' },
      { value: 'on-hold', label: 'Em espera', color: 'color-08' },
      { value: 'inactive', label: 'Inativa', color: 'color-07' },
    ] },
    { property: 'id', label: 'ID' },
  ];
  readonly costColumns: PoTableColumn[] = [
    { property: 'name', label: 'Nome', type: 'link', action: (_v: unknown, r: Record<string, unknown>) => this.go('cost_centers', r['id'] as string) },
    { property: 'cnpjText', label: 'CNPJ' },
    { property: 'organization', label: 'Organização', type: 'link', action: (v: unknown) => this.go('organizations', v as string) },
    { property: 'id', label: 'ID' },
  ];

  private rowActions(entity: EntityName, idField: string): PoTableAction[] {
    return [
      { label: 'Editar', icon: 'an an-pencil-simple', action: (r: Record<string, unknown>) => this.editRelated(entity, r[idField] as string) },
      { label: 'Excluir', icon: 'an an-trash', type: 'danger', action: (r: Record<string, unknown>) => this.deleteRelated(entity, r[idField] as string) },
    ];
  }

  /** Ações da página, recalculadas só quando o registro muda (não a cada ciclo de tela). */
  private buildActions(): void {
    this.actions = this.computeActions();
  }

  private computeActions(): PoPageAction[] {
    const a: PoPageAction[] = [
      { label: 'Voltar', icon: 'an an-arrow-left', action: () => this.back() },
      { label: 'Atualizar', icon: 'an an-arrows-clockwise', action: () => this.load(true), disabled: () => this.loading() },
    ];
    const item = this.item();
    if (!item) return a;
    a.splice(1, 0, { label: 'Editar', icon: 'an an-pencil-simple', action: () => this.form.openEdit(this.meta.name, item) });
    // CL não tem exclusão
    if (this.meta.name !== 'CL') a.push({ label: 'Excluir', icon: 'an an-trash', type: 'danger', action: () => this.deleteDialog.open(this.meta.name, this.id) });
    if (this.meta.name === 'organizations') {
      a.push({ label: 'Incluir centro de custo', action: () => this.form.openCreate('cost_centers', { organization: item['id'] }) });
      a.push({ label: 'Incluir usuário B2B', action: () => this.form.openCreate('b2b_users', { orgId: item['id'] }) });
    }
    if (this.meta.name === 'cost_centers') {
      a.push({ label: 'Incluir usuário B2B', action: () => this.form.openCreate('b2b_users', { orgId: item['organization'], costId: item['id'] }) });
    }
    if (this.meta.name === 'CL') {
      a.push({ label: 'Incluir usuário B2B', action: () => this.form.openCreate('b2b_users', { clId: item['id'], email: item['email'], name: [item['firstName'], item['lastName']].filter(Boolean).join(' '), orgId: item['organizationId'], costId: item['costCenterId'] }) });
      a.push({ label: 'Ver pedidos', icon: 'an an-shopping-cart', action: () => this.router.navigate(['/pedidos'], { queryParams: { customerId: item['id'], status: '' } }) });
      a.push({ label: 'Incluir endereço', icon: 'an an-map-pin', action: () => this.form.openCreate('AD', { userId: item['id'], receiverName: [item['firstName'], item['lastName']].filter(Boolean).join(' ') }) });
      a.push({ label: 'Ver endereços', icon: 'an an-map-pin', action: () => this.router.navigate(['/enderecos'], { queryParams: { userId: item['id'] } }) });
    }
    if (this.meta.name === 'AD' && this.customers[0]) {
      const clId = String(this.customers[0]['id']);
      a.push({ label: 'Abrir cliente', icon: 'an an-user', action: () => this.go('CL', clId) });
    }
    return a;
  }

  get title(): string {
    const item = this.item();
    if (!item) return this.meta?.label ?? '';
    const name = this.meta.name === 'CL' ? [item['firstName'], item['lastName']].filter(Boolean).join(' ') || item['email']
      : this.meta.name === 'AD' ? addressText(item) : item[this.meta.titleField];
    return `${this.meta.label}: ${name ?? item['id']}`;
  }

  ngOnInit(): void {
    this.meta = ENTITIES[this.route.snapshot.data['entity'] as EntityName];
    this.editableFields = this.meta.fields.filter((f) => f.editable && !f.system);
    this.readonlyFields = this.meta.fields.filter((f) => !f.editable && !f.system && !f.group);
    this.systemFields = this.meta.fields.filter((f) => f.system);
    this.buildActions();
    this.destroyRef.onDestroy(() => this.sub?.unsubscribe());
    this.route.paramMap.subscribe((p) => {
      this.id = p.get('id') ?? '';
      this.load();
    });
  }

  /**
   * Consulta o registro e os vínculos. Atualizar (manual=true) ignora cliques repetidos enquanto consulta,
   * cancela a resposta anterior, e mostra o horário e uma confirmação ao terminar.
   */
  load(manual = false): void {
    if (manual && this.loading()) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.errorText.set('');
    this.sub = this.api.relations(this.meta.name, this.id).subscribe({
      next: (r) => {
        // Cliente aberto pelo userId (link de endereço): passa a usar o ID do CL na URL
        if (r.item?.['id'] && r.item['id'] !== this.id) {
          this.router.navigate(['/', this.meta.route, r.item['id']], { replaceUrl: true });
          return;
        }
        this.rel = r;
        this.item.set(r.item);
        this.analyze();
        this.buildRows();
        this.loading.set(false);
        this.updatedAt.set(new Date().toLocaleTimeString('pt-BR'));
        this.buildActions();
        if (manual) this.notification.success('Dados atualizados com a consulta atual da VTEX.');
      },
      error: (e: ApiError) => {
        this.loading.set(false);
        this.item.set(null);
        this.rel = null;
        this.links = [];
        this.buildRows();
        this.errorText.set(e.display);
        this.buildActions();
        this.notification.error(e.display);
      },
    });
  }

  /** Rótulo de aba com a quantidade; no limite da busca, avisa que pode haver mais. */
  tabLabel(label: string, n: number, total?: number): string {
    if (total !== undefined && total > n) return `${label} (${n} de ${total})`;
    return n >= this.relationLimit ? `${label} (${n}+)` : `${label} (${n})`;
  }

  /** Exclusão a partir da linha: o diálogo carrega os dependentes atuais antes de pedir confirmação. */
  deleteRelated(entity: EntityName, id: string): void {
    if (id) this.deleteDialog.open(entity, id);
  }

  /** Após o PATCH, mostra o registro confirmado pela VTEX e recarrega vínculos e diagnóstico. */
  onSaved(item: VtexDoc): void {
    if (item['id'] === this.id) this.item.set(item);
    this.load();
  }

  back(): void {
    this.history.back('/' + this.meta.route);
  }

  /** Edição a partir da linha: relê o registro por id (consistência forte) antes de abrir a janela. */
  editRelated(entity: EntityName, id: string): void {
    if (!id) return;
    this.api.getOne(entity, id).subscribe({
      next: (r) => this.form.openEdit(entity, r.item),
      error: (e: ApiError) => this.notification.error(e.display),
    });
  }

  /** Depois da exclusão: se o registro da página saiu, volta à página anterior; senão recarrega. */
  onDeleted(ev: { entity: EntityName; id: string; result: DeleteResult | null }): void {
    const gone = ev.result?.completed && ev.entity === this.meta.name && ev.id === this.id;
    if (gone) {
      this.notification.success('Exclusão concluída.');
      this.history.forget('/' + this.meta.route + '/' + this.id);
      this.back();
      return;
    }
    if (ev.result && !ev.result.completed) this.notification.error('A exclusão não foi concluída. Veja o que foi excluído e o que ficou na janela de resultado.');
    this.load();
  }

  onCreated(item: VtexDoc): void {
    this.notification.information('Registro incluído. Vínculos atualizados abaixo; a pesquisa pode levar alguns instantes para mostrá-lo.');
    this.load();
    void item;
  }

  addAddress(): void {
    const item = this.item();
    if (item) this.form.openCreate('AD', { userId: item['id'], receiverName: [item['firstName'], item['lastName']].filter(Boolean).join(' ') });
  }

  openAddressPanel(): void {
    this.router.navigate(['/enderecos'], { queryParams: { userId: this.id } });
  }

  alignCustomer(): void {
    const item = this.item();
    if (item && this.suggestion) this.form.openEdit('CL', item, this.suggestion);
  }

  value(f: FieldMeta): string {
    return displayValue(f, this.item()?.[f.name]);
  }

  refLink(f: FieldMeta): void {
    const v = this.item()?.[f.name];
    if (f.ref && v) this.go(f.ref, String(v));
  }

  /**
   * Linhas das tabelas, montadas uma vez por consulta. Não podem ser getters: o po-table agenda um
   * timer a cada novo array recebido, e um array novo a cada ciclo de tela gerava um laço infinito
   * de atualização (CPU ocupada e memória crescendo com a tela parada).
   */
  customers: Record<string, unknown>[] = [];
  organizations: Record<string, unknown>[] = [];
  costCenters: Record<string, unknown>[] = [];
  addresses: Record<string, unknown>[] = [];
  userRows: Record<string, unknown>[] = [];

  private buildRows(): void {
    const r = this.rel;
    this.customers = (r?.customers ?? []).map((c) => ({ ...c, name: [c['firstName'], c['lastName']].filter(Boolean).join(' '), docText: formatDocument(c['corporateDocument'] || c['document']) }));
    this.organizations = r?.organizations ?? [];
    this.costCenters = (r?.costCenters ?? []).map((c) => ({ ...c, cnpjText: formatDocument(c['businessDocument']) }));
    this.addresses = (r?.addresses ?? []).map((a) => ({
      ...a,
      text: addressText(a),
      typeText: ADDRESS_TYPES.find((t) => t.value === a['addressType'])?.label ?? String(a['addressType'] ?? '—'),
      mainText: a['isMain'] === true ? 'sim' : '',
    }));
    this.userRows = this.links.map((l) => ({ ...l, cnpjText: l.cnpj ? formatDocument(l.cnpj) : '—', coherentText: l.coherent ? 'ok' : 'erro' }));
  }

  get activeTag(): { text: string; type: PoTagType } | null {
    const item = this.item();
    if (!item) return null;
    if (this.meta.name === 'b2b_users') return isActiveUser(item) ? { text: 'Ativo', type: PoTagType.Success } : { text: 'Inativo', type: PoTagType.Neutral };
    if (this.meta.name === 'organizations') {
      const s = String(item['status'] ?? '');
      return { text: displayValue(this.meta.fields.find((f) => f.name === 'status'), s), type: s === 'active' ? PoTagType.Success : PoTagType.Warning };
    }
    return null;
  }

  private analyze(): void {
    const r = this.rel;
    const item = this.item();
    if (!r || !item) return;
    const users = r.users ?? [];
    const ccs = r.costCenters ?? [];
    const orgs = r.organizations ?? [];
    this.suggestion = null;
    if (this.meta.name === 'AD') {
      this.links = [];
      this.issues = (r.customers ?? []).length ? [] : [{ severity: 'error', code: 'NO_CUSTOMER', message: `Nenhum cliente (CL) encontrado para userId ${String(item['userId'] ?? '') || '(vazio)'}.` }];
      return;
    }
    if (this.meta.name === 'CL') {
      const a = analyzeCustomer({ cl: item, users, costCenters: ccs, organizations: orgs, peerUsers: r.peerUsers });
      this.issues = a.issues;
      this.links = this.decorate(a.links, users);
      const coherent = a.links.filter((l) => l.active && l.coherent);
      if (coherent.length === 1 && a.issues.some((i) => i.code === 'CL_ORG_DIVERGENT' || i.code === 'CL_COST_DIVERGENT' || i.code === 'CL_WITHOUT_LINK')) {
        this.suggestion = { organizationId: coherent[0].orgId, costCenterId: coherent[0].costId };
      }
      this.issues = [{ severity: 'info', code: 'PERSON_TYPE', message: `Tipo de pessoa pelos documentos: ${a.personType}.` }, ...this.issues];
      return;
    }
    const views = users.map((u) => describeLink(u, ccs, orgs));
    this.links = this.decorate(views, users);
    const issues: Issue[] = [];
    for (const c of activeConflicts(views)) {
      issues.push({ severity: 'error', code: 'DUPLICATE_ACTIVE', ids: c.userIds, message: `CNPJ ${formatDocument(c.cnpj)} tem ${c.userIds.length} usuários B2B ativos (${c.userIds.join(', ')}). Deve haver no máximo um: inative os excedentes.` });
    }
    for (const v of views.filter((x) => x.active && !x.coherent)) {
      issues.push({ severity: 'error', code: 'INCOHERENT_LINK', ids: [v.userId], message: `Usuário B2B ativo ${v.email || v.userId} incoerente: ${v.problems.join(', ')}.` });
    }
    if (this.meta.name === 'organizations') {
      if (!ccs.length) issues.push({ severity: 'warning', code: 'NO_COST_CENTER', message: 'Organização sem centro de custo. Inclua um centro de custo para que ela possa comprar.' });
      if (item['status'] !== 'active' && views.some((v) => v.active)) issues.push({ severity: 'warning', code: 'ORG_NOT_ACTIVE', message: 'Organização não ativa com usuários B2B ativos.' });
    }
    if (this.meta.name === 'cost_centers') {
      if (!onlyDigits(item['businessDocument'])) issues.push({ severity: 'error', code: 'NO_CNPJ', message: 'Centro de custo sem CNPJ (businessDocument): os vínculos dele não podem ser validados.' });
      if (ccs.length > 1) issues.push({ severity: 'info', code: 'SAME_CNPJ', message: `Há ${ccs.length} centros de custo com este CNPJ; os usuários de todos eles contam para a unicidade.` });
    }
    if (this.meta.name === 'b2b_users') {
      const me = views.find((v) => v.userId === item['id']);
      if (me && !me.coherent) issues.push({ severity: me.active ? 'error' : 'warning', code: 'INCOHERENT_LINK', message: `Vínculo incoerente: ${me.problems.join(', ')}.` });
      if (!me?.active) issues.push({ severity: 'info', code: 'INACTIVE', message: 'Usuário inativo: tratado só como histórico, não como vínculo operacional.' });
    }
    this.issues = issues;
  }

  private decorate(views: B2BLinkView[], users: VtexDoc[]) {
    return views.map((v) => ({
      ...v,
      clId: String(users.find((u) => u['id'] === v.userId)?.['clId'] ?? ''),
      statusText: v.active ? 'ativo' : 'inativo',
      problemsText: v.problems.join('; ') || '—',
    }));
  }

  private go(entity: EntityName, id: string): void {
    if (id) this.router.navigate(['/', ENTITIES[entity].route, id]);
  }
}
