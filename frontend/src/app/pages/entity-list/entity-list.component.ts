import { Component, DestroyRef, OnInit, ViewChild, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import {
  PoButtonModule, PoFieldModule, PoNotificationService, PoPageAction, PoPageModule, PoTableAction, PoTableColumn, PoTableModule, PoTagType,
} from '@po-ui/ng-components';
import { ENTITIES, EntityMeta, EntityName, VtexDoc, isActiveUser } from '../../domain/vtex-domain';
import { ApiService } from '../../services/api.service';
import { ApiError } from '../../services/api.models';
import { EntityFormComponent } from '../../components/entity-form/entity-form.component';
import { displayValue } from '../../components/field-view/field-view';

/** Linhas mantidas na tela; acima disso o operador refina os filtros (evita a lista crescer sem limite). */
export const MAX_ROWS = 1000;

/** Lista paginada (REST-Range na VTEX, até 100 por página) com filtros e ordenação no servidor. */
@Component({
  selector: 'app-entity-list',
  imports: [FormsModule, PoPageModule, PoTableModule, PoFieldModule, PoButtonModule, EntityFormComponent],
  templateUrl: './entity-list.component.html',
})
export class EntityListComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly notification = inject(PoNotificationService);
  private readonly destroyRef = inject(DestroyRef);
  @ViewChild(EntityFormComponent, { static: true }) form!: EntityFormComponent;
  /** Consulta em andamento: uma nova consulta (ou sair da tela) cancela a anterior. */
  private sub?: Subscription;

  meta!: EntityMeta;
  filters: Record<string, string> = {};
  sort = '';
  pageSize = 20;
  page = 1;
  items: Record<string, unknown>[] = [];
  columns: PoTableColumn[] = [];
  hasNext = false;
  total?: number;
  filteredOnPage = false;
  loading = signal(false);
  errorText = signal('');
  updatedAt = signal('');
  private restorePages = 1;
  readonly pageSizes = [20, 50, 100].map((n) => ({ value: n, label: `${n} por página` }));
  readonly maxRows = MAX_ROWS;
  actions: PoPageAction[] = [];
  readonly tableActions: PoTableAction[] = [{ label: 'Abrir', icon: 'an an-arrow-square-out', action: (r: Record<string, unknown>) => this.open(r) }];

  ngOnInit(): void {
    this.meta = ENTITIES[this.route.snapshot.data['entity'] as EntityName];
    this.columns = this.buildColumns();
    this.actions = [
      { label: `Incluir ${this.meta.label.toLowerCase()}`, icon: 'an an-plus', action: () => this.form.openCreate(this.meta.name, this.meta.name === 'AD' && this.filters['userId'] ? { userId: this.filters['userId'] } : undefined) },
      { label: 'Atualizar', icon: 'an an-arrows-clockwise', action: () => this.refresh(), disabled: () => this.loading() },
    ];
    this.destroyRef.onDestroy(() => this.sub?.unsubscribe());
    this.route.queryParamMap.subscribe((q) => {
      this.filters = {};
      for (const f of this.meta.filters) if (q.get(f.name)) this.filters[f.name] = q.get(f.name) as string;
      this.sort = q.get('sort') || this.meta.defaultSort;
      this.pageSize = Number(q.get('pageSize')) || 20;
      this.restorePages = Math.min(20, Number(q.get('pages')) || 1);
      this.load(true);
    });
  }

  /** Os filtros ficam na URL: voltar do detalhe mantém a pesquisa. */
  search(): void {
    const queryParams: Record<string, string | number | null> = { sort: this.sort, pageSize: this.pageSize };
    for (const f of this.meta.filters) queryParams[f.name] = this.filters[f.name]?.trim() || null;
    this.router.navigate([], { relativeTo: this.route, queryParams });
  }

  clear(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: {} });
  }

  get hasText(): boolean {
    return this.meta.filters.some((f) => f.name === 'q');
  }

  get canShowMore(): boolean {
    return this.hasNext && this.items.length < MAX_ROWS;
  }

  showMore(): void {
    if (this.canShowMore && !this.loading()) this.load(false);
  }

  /** Refaz a mesma consulta (mesmos filtros e quantidade de páginas) e substitui as linhas. */
  refresh(): void {
    if (this.loading()) return;
    this.restorePages = Math.max(1, this.page - 1);
    this.load(true);
  }

  /** Quantidade exibida: linhas carregadas e, quando a VTEX informa, o total encontrado. */
  get countText(): string {
    const n = this.items.length;
    if (this.loading() && !n) return 'Consultando a VTEX...';
    const loaded = `${n} registro(s) carregado(s) na tela`;
    if (this.filteredOnPage) return `${loaded}. Total geral indisponível: o filtro de situação "Ativo" é conferido só nas páginas carregadas.`;
    if (this.total === undefined) return `${loaded}. A VTEX não informou o total desta consulta.`;
    if (n >= this.total) return `${this.total} registro(s) encontrado(s), todos carregados.`;
    return `${loaded} de ${this.total} encontrado(s) (total informado pela VTEX).`;
  }

  load(reset: boolean): void {
    // Uma consulta por vez: a anterior é cancelada e a resposta dela nunca entra na lista
    this.sub?.unsubscribe();
    if (reset) {
      this.page = 1;
      this.items = [];
      this.total = undefined;
    }
    this.loading.set(true);
    this.errorText.set('');
    this.sub = this.api.list(this.meta.name, this.filters, this.page, this.pageSize, this.sort).subscribe({
      next: (r) => {
        this.items = [...this.items, ...r.items.map((d) => this.row(d))].slice(0, MAX_ROWS);
        this.hasNext = r.hasNext;
        this.total = r.total;
        this.filteredOnPage = r.filteredOnPage === true;
        this.page++;
        this.loading.set(false);
        // Voltando de outra página (ou Atualizar): recarrega as páginas que estavam abertas
        if (this.canShowMore && this.page <= this.restorePages) this.load(false);
        else {
          this.rememberPages();
          this.updatedAt.set(new Date().toLocaleTimeString('pt-BR'));
        }
      },
      error: (e: ApiError) => {
        this.loading.set(false);
        this.errorText.set(e.display);
        this.notification.error(e.display);
      },
    });
  }

  /** Grava na URL quantas páginas estão carregadas, sem nova navegação: o histórico guarda esse estado. */
  private rememberPages(): void {
    const pages = this.page - 1;
    this.restorePages = pages;
    const url = this.router.createUrlTree([], { relativeTo: this.route, queryParams: { pages: pages > 1 ? pages : null }, queryParamsHandling: 'merge' }).toString();
    this.location.replaceState(url);
  }

  open(row: Record<string, unknown>): void {
    this.router.navigate(['/', this.meta.route, row['id']]);
  }

  onCreated(item: VtexDoc): void {
    this.router.navigate(['/', this.meta.route, item['id']]);
  }

  private row(d: VtexDoc): Record<string, unknown> {
    const r: Record<string, unknown> = { ...d };
    for (const name of this.meta.listColumns) {
      const f = this.meta.fields.find((x) => x.name === name);
      if (f?.type === 'cpf' || f?.type === 'cnpj') r[name] = displayValue(f, d[name]);
    }
    if (this.meta.name === 'b2b_users') r['active'] = isActiveUser(d) ? 'ativo' : 'inativo';
    if (this.meta.name === 'CL') r['isCorporate'] = d['isCorporate'] === true ? 'sim' : 'não';
    if (this.meta.name === 'AD') r['postalCode'] = displayValue(this.meta.fields.find((x) => x.name === 'postalCode'), d['postalCode']);
    return r;
  }

  private buildColumns(): PoTableColumn[] {
    return this.meta.listColumns.map((name) => {
      const f = this.meta.fields.find((x) => x.name === name);
      const col: PoTableColumn = { property: name, label: f?.label ?? name };
      if (name === 'id' || f?.type === 'ref') Object.assign(col, { width: '180px' });
      if (name === this.meta.titleField) Object.assign(col, { type: 'link', action: (_v: unknown, row: Record<string, unknown>) => this.open(row) });
      else if (f?.type === 'ref' && f.ref) {
        const ref = f.ref;
        Object.assign(col, { type: 'link', action: (v: unknown) => v && this.router.navigate(['/', ENTITIES[ref].route, String(v)]) });
      }
      if (name === 'active') {
        Object.assign(col, { type: 'label', labels: [
          { value: 'ativo', label: 'Ativo', color: 'color-11', type: PoTagType.Success },
          { value: 'inativo', label: 'Inativo', color: 'color-07', type: PoTagType.Neutral },
        ] });
      }
      if (name === 'status') {
        Object.assign(col, { type: 'label', labels: [
          { value: 'active', label: 'Ativa', color: 'color-11' },
          { value: 'on-hold', label: 'Em espera', color: 'color-08' },
          { value: 'inactive', label: 'Inativa', color: 'color-07' },
        ] });
      }
      return col;
    });
  }
}
