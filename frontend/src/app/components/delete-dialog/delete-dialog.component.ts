import { Component, ViewChild, inject, output, signal } from '@angular/core';
import { PoLoadingModule, PoModalAction, PoModalComponent, PoModalModule, PoTableColumn, PoTableModule } from '@po-ui/ng-components';
import { ENTITIES, EntityName } from '../../domain/vtex-domain';
import { ApiService } from '../../services/api.service';
import { ApiError, DeletePlan, DeleteResult, DeleteStep } from '../../services/api.models';
import { newRequestId } from '../../services/request-id';

type Stage = 'loading' | 'plan' | 'running' | 'result' | 'error';

/**
 * Exclusão com confirmação: carrega da VTEX os dependentes atuais, mostra o que será excluído e em que
 * ordem, executa só depois da confirmação e mostra o que foi excluído e o que ficou em caso de falha.
 */
@Component({
  selector: 'app-delete-dialog',
  imports: [PoModalModule, PoTableModule, PoLoadingModule],
  template: `
    <po-modal [p-title]="title" p-size="lg" [p-hide-close]="stage() === 'running'" [p-primary-action]="primary" [p-secondary-action]="secondary">
      @switch (stage()) {
        @case ('loading') { <po-loading-overlay p-text="Carregando os registros relacionados na VTEX..."></po-loading-overlay> }
        @case ('error') { <p class="po-font-text-bold gv-error">{{ errorText }}</p> }
        @case ('running') { <po-loading-overlay p-text="Excluindo na VTEX, um registro por vez..."></po-loading-overlay> }
        @case ('plan') {
          @if (notice) { <p class="po-font-text-bold gv-error">{{ notice }}</p> }
          @if (plan; as p) {
            <p>Excluir {{ typeLabel(p.target.entity) }} <strong>{{ p.target.label }}</strong> <span class="gv-mono">({{ p.target.id }})</span>.</p>
            @if (p.target.customer; as c) {
              <p>Cliente dono do endereço: <strong>{{ c.label }}</strong> <span class="gv-mono">({{ c.id }})</span>. O cadastro do cliente não é alterado.</p>
            }
            @if (p.steps.length > 1) {
              <p class="po-font-text-bold">Exclusão em cascata: {{ p.steps.length - 1 }} registro(s) dependente(s) também serão excluídos, nesta ordem:</p>
            } @else {
              <p>Será excluído só este registro:</p>
            }
            <po-table [p-columns]="stepColumns" [p-items]="planRows" [p-hide-columns-manager]="true" [p-striped]="true"></po-table>
            @if (p.notes.length) {
              <p class="gv-muted">Clientes (CL) não são excluídos:</p>
              <ul class="gv-muted">@for (n of p.notes; track n) { <li>{{ n }}</li> }</ul>
            }
            @if (p.blockers.length) {
              <p class="po-font-text-bold gv-error">A exclusão está bloqueada:</p>
              <ul class="gv-error">@for (b of p.blockers; track b) { <li>{{ b }}</li> }</ul>
            } @else {
              <p class="po-font-text-bold">A VTEX não desfaz exclusões nem as executa em transação: se uma falhar, a sequência para e o que já foi excluído não volta.</p>
            }
          }
        }
        @case ('result') {
          @if (result; as r) {
            @if (r.completed) {
              <p class="po-font-text-bold">Exclusão concluída: {{ r.deleted.length }} registro(s) excluído(s).</p>
            } @else {
              <p class="po-font-text-bold gv-error">A exclusão NÃO foi concluída. Falhou em {{ typeLabel(r.failed?.entity ?? '') }} {{ r.failed?.label }}: {{ r.failed?.message }}</p>
            }
            @if (r.deleted.length) {
              <p>Excluídos:</p>
              <po-table [p-columns]="stepColumns" [p-items]="deletedRows" [p-hide-columns-manager]="true" [p-striped]="true"></po-table>
            } @else if (!r.completed) {
              <p>Nenhum registro foi excluído.</p>
            }
            @if (r.absent.length) { <p class="gv-muted">Já não existiam na VTEX: {{ labels(r.absent) }}.</p> }
            @if (r.remaining.length) {
              <p>Permanecem na VTEX:</p>
              <po-table [p-columns]="stepColumns" [p-items]="remainingRows" [p-hide-columns-manager]="true" [p-striped]="true"></po-table>
            }
          }
        }
      }
    </po-modal>
  `,
})
export class DeleteDialogComponent {
  private readonly api = inject(ApiService);
  @ViewChild(PoModalComponent, { static: true }) modal!: PoModalComponent;

  /** Emitido ao fechar depois de uma execução (concluída ou parcial). */
  readonly finished = output<{ entity: EntityName; id: string; result: DeleteResult | null }>();

  stage = signal<Stage>('loading');
  entity: EntityName = 'organizations';
  id = '';
  plan: DeletePlan | null = null;
  result: DeleteResult | null = null;
  errorText = '';
  notice = '';
  /** Linhas montadas quando o plano/resultado chega (método no template criaria array novo a cada ciclo). */
  planRows: Record<string, unknown>[] = [];
  deletedRows: Record<string, unknown>[] = [];
  remainingRows: Record<string, unknown>[] = [];
  private ran = false;
  private requestId = '';

  readonly stepColumns: PoTableColumn[] = [
    { property: 'order', label: '#', width: '50px' },
    { property: 'type', label: 'Tipo' },
    { property: 'label', label: 'Identificação' },
    { property: 'id', label: 'ID' },
  ];

  get title(): string {
    return `Excluir ${this.typeLabel(this.entity)}`;
  }

  get primary(): PoModalAction {
    if (this.stage() === 'plan') {
      const blocked = !this.plan || this.plan.blockers.length > 0;
      return { label: this.plan && this.plan.steps.length > 1 ? `Excluir ${this.plan.steps.length} registros` : 'Excluir', danger: true, disabled: blocked, action: () => this.run() };
    }
    if (this.stage() === 'result' || this.stage() === 'error') return { label: 'Fechar', action: () => this.close() };
    return { label: 'Aguarde', disabled: true, action: () => undefined };
  }

  get secondary(): PoModalAction | undefined {
    return this.stage() === 'plan' ? { label: 'Cancelar', action: () => this.close() } : undefined;
  }

  open(entity: EntityName, id: string, notice = ''): void {
    this.notice = notice;
    if (!notice) this.ran = false;
    this.entity = entity;
    this.id = id;
    this.plan = null;
    this.result = null;
    this.errorText = '';
    this.requestId = newRequestId();
    this.stage.set('loading');
    this.modal.open();
    this.api.deletePlan(entity, id).subscribe({
      next: (p) => {
        this.plan = p;
        this.planRows = this.rows(p.steps);
        this.stage.set('plan');
      },
      error: (e: ApiError) => this.fail(e),
    });
  }

  typeLabel(entity: string): string {
    return ENTITIES[entity as EntityName]?.label.toLowerCase() ?? entity;
  }

  rows(steps: DeleteStep[]): Record<string, unknown>[] {
    return steps.map((s, i) => ({ ...s, order: i + 1, type: ENTITIES[s.entity]?.label ?? s.entity }));
  }

  labels(steps: DeleteStep[]): string {
    return steps.map((s) => s.label).join(', ');
  }

  private run(): void {
    const p = this.plan;
    if (!p || p.blockers.length) return;
    this.stage.set('running');
    this.ran = true;
    this.api.deleteConfirmed(this.entity, this.id, p.steps.map((s) => `${s.entity}:${s.id}`), this.requestId).subscribe({
      next: (r) => {
        this.result = r;
        this.deletedRows = this.rows(r.deleted);
        this.remainingRows = this.rows(r.remaining);
        this.stage.set('result');
      },
      error: (e: ApiError) => {
        // Plano mudou: mostra o novo resumo para nova confirmação
        if (e.code === 'PLAN_CHANGED') {
          this.open(this.entity, this.id, 'Os registros relacionados mudaram desde o resumo anterior. Nada foi excluído. Confira o novo resumo.');
          return;
        }
        this.fail(e);
      },
    });
  }

  private fail(e: ApiError): void {
    this.errorText = e.display;
    this.stage.set('error');
  }

  private close(): void {
    this.modal.close();
    // Depois de uma execução (mesmo com erro de comunicação) a tela recarrega da VTEX
    if (this.ran) this.finished.emit({ entity: this.entity, id: this.id, result: this.result });
  }
}
