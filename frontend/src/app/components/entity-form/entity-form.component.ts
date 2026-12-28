import { Component, ViewChild, inject, output, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import {
  PoCheckboxModule, PoDividerModule, PoDynamicFormField, PoDynamicModule, PoLoadingModule, PoModalAction, PoModalComponent,
  PoModalModule, PoNotificationService, PoTableColumn, PoTableModule, PoWidgetModule,
} from '@po-ui/ng-components';
import {
  ENTITIES, EntityMeta, EntityName, FieldChange, FieldMeta, Issue, VtexDoc, buildCreateBody, changesToPatch, computeChanges, validateFields,
} from '../../domain/vtex-domain';
import { ApiService } from '../../services/api.service';
import { ApiError } from '../../services/api.models';
import { newRequestId } from '../../services/request-id';
import { IssuesComponent } from '../issues/issues.component';
import { displayValue } from '../field-view/field-view';

type Step = 'form' | 'confirm' | 'result';

/**
 * Janela de inclusão e edição. Fluxo: formulário → revisão (campos que serão enviados, avisos e
 * bloqueios do servidor) → gravação → resultado relido da VTEX.
 */
@Component({
  selector: 'app-entity-form',
  imports: [FormsModule, PoModalModule, PoDynamicModule, PoTableModule, PoCheckboxModule, PoDividerModule, PoLoadingModule, PoWidgetModule, IssuesComponent],
  templateUrl: './entity-form.component.html',
})
export class EntityFormComponent {
  private readonly api = inject(ApiService);
  private readonly notification = inject(PoNotificationService);
  @ViewChild(PoModalComponent, { static: true }) modal!: PoModalComponent;

  /** Registro gravado e confirmado pela VTEX (edição). */
  readonly saved = output<VtexDoc>();
  /** Registro incluído e relido da VTEX. */
  readonly created = output<VtexDoc>();

  meta!: EntityMeta;
  mode: 'create' | 'edit' = 'edit';
  step = signal<Step>('form');
  fields: PoDynamicFormField[] = [];
  value: VtexDoc = {};
  original: VtexDoc = {};
  changes: FieldChange[] = [];
  createBody: VtexDoc = {};
  issues = signal<Issue[]>([]);
  resultRows: { label: string; value: string; changed: boolean }[] = [];
  acknowledge = false;
  busy = signal(false);
  private form?: NgForm;
  private requestId = '';

  readonly changeColumns: PoTableColumn[] = [
    { property: 'label', label: 'Campo' },
    { property: 'field', label: 'Nome na VTEX' },
    { property: 'beforeText', label: 'Valor atual' },
    { property: 'afterText', label: 'Novo valor' },
  ];
  readonly resultColumns: PoTableColumn[] = [
    { property: 'label', label: 'Campo' },
    { property: 'value', label: 'Valor confirmado pela VTEX' },
    { property: 'changed', label: 'Alterado', type: 'boolean', boolean: { trueLabel: 'Sim', falseLabel: '' } },
  ];

  get title(): string {
    const s = this.step();
    if (s === 'result') return this.mode === 'edit' ? `${this.meta.label}: alteração confirmada` : `${this.meta.label}: inclusão confirmada`;
    if (s === 'confirm') return this.mode === 'edit' ? `Confirmar alteração de ${this.meta.label}` : `Confirmar inclusão de ${this.meta.label}`;
    return this.mode === 'edit' ? `Editar ${this.meta.label}` : `Incluir ${this.meta.label}`;
  }

  get primary(): PoModalAction {
    const s = this.step();
    if (s === 'result') return { label: 'Fechar', action: () => this.modal.close() };
    if (s === 'confirm') {
      const warnings = this.issues().some((i) => i.severity === 'warning');
      const errors = this.issues().some((i) => i.severity === 'error');
      return {
        label: this.mode === 'edit' ? 'Confirmar e gravar' : 'Confirmar inclusão',
        action: () => this.save(),
        loading: this.busy(),
        disabled: this.busy() || errors || (warnings && !this.acknowledge),
      };
    }
    return { label: 'Revisar', action: () => this.review(), loading: this.busy(), disabled: this.busy() };
  }

  get secondary(): PoModalAction | undefined {
    const s = this.step();
    if (s === 'result') return undefined;
    if (s === 'confirm') return { label: 'Voltar', action: () => this.step.set('form'), disabled: this.busy() };
    return { label: 'Cancelar', action: () => this.modal.close(), disabled: this.busy() };
  }

  /** Mesmo array enquanto as alterações não mudam (um array novo a cada ciclo faria o po-table entrar em laço). */
  private rowsCache: { mode: string; src: unknown; rows: Record<string, unknown>[] } | null = null;

  get changeRows(): Record<string, unknown>[] {
    const src = this.mode === 'edit' ? this.changes : this.createBody;
    if (this.rowsCache && this.rowsCache.mode === this.mode && this.rowsCache.src === src) return this.rowsCache.rows;
    const rows = this.mode === 'edit'
      ? this.changes.map((c) => ({ ...c, beforeText: this.show(c.field, c.before), afterText: this.show(c.field, c.after) }))
      : Object.entries(this.createBody).map(([field, v]) => ({ field, label: this.fieldMeta(field)?.label ?? field, beforeText: '', afterText: this.show(field, v) }));
    this.rowsCache = { mode: this.mode, src, rows };
    return rows;
  }

  get hasWarnings(): boolean {
    return this.issues().some((i) => i.severity === 'warning');
  }

  /** `suggested` preenche valores sugeridos (ex.: alinhar o CL ao vínculo ativo); o operador ainda revisa e confirma. */
  openEdit(entity: EntityName, original: VtexDoc, suggested: VtexDoc = {}): void {
    this.reset(entity, 'edit');
    this.original = { ...original };
    this.value = {};
    for (const f of this.meta.fields) if (!f.system && !f.group) this.value[f.name] = original[f.name] ?? null;
    for (const [k, v] of Object.entries(suggested)) if (this.meta.fields.some((f) => f.name === k && f.editable)) this.value[k] = v;
    this.fields = this.meta.fields.filter((f) => !f.system && !f.group).map((f) => this.toDynamic(f, !f.editable));
    this.modal.open();
  }

  openCreate(entity: EntityName, prefill: VtexDoc = {}): void {
    this.reset(entity, 'create');
    this.value = {};
    for (const f of this.meta.fields) if (f.creatable) this.value[f.name] = prefill[f.name] ?? f.defaultValue ?? null;
    const creatable = this.meta.fields.filter((f) => f.creatable);
    this.fields = creatable.map((f, i) => {
      const d = this.toDynamic(f, false);
      if (f.group === 'address' && creatable[i - 1]?.group !== 'address') d.divider = 'Endereço de entrega (obrigatório para o centro de custo)';
      return d;
    });
    this.modal.open();
  }

  onForm(form: NgForm): void {
    this.form = form;
  }

  /** Passo 1 → 2: compara, valida localmente e no servidor (duplicidade e relações). */
  review(): void {
    if (this.busy()) return;
    const data = { ...this.value };
    let local: Issue[];
    if (this.mode === 'edit') {
      this.changes = computeChanges(this.meta.name, this.original, data);
      if (!this.changes.length) {
        this.notification.warning('Nenhum campo foi alterado.');
        return;
      }
      local = validateFields(this.meta.name, changesToPatch(this.changes), 'edit');
    } else {
      local = validateFields(this.meta.name, data, 'create');
      this.createBody = buildCreateBody(this.meta.name, data);
    }
    if (local.some((i) => i.severity === 'error')) {
      this.issues.set(local);
      this.notification.error('Corrija os campos indicados antes de continuar.');
      return;
    }
    this.busy.set(true);
    const payload = this.mode === 'edit' ? changesToPatch(this.changes) : data;
    this.api.validate(this.meta.name, this.mode, payload, this.mode === 'edit' ? String(this.original['id']) : undefined).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.issues.set([...local, ...r.issues]);
        this.acknowledge = false;
        this.requestId = newRequestId();
        this.step.set('confirm');
      },
      error: (e: ApiError) => this.fail(e),
    });
  }

  /** Passo 2 → 3: grava. Protegido contra clique duplo; a gravação nunca é repetida automaticamente. */
  save(): void {
    if (this.busy()) return;
    this.busy.set(true);
    if (this.mode === 'edit') {
      const id = String(this.original['id']);
      const changes = changesToPatch(this.changes);
      const original: VtexDoc = {};
      for (const c of this.changes) original[c.field] = this.original[c.field] ?? null;
      this.api.patch(this.meta.name, id, changes, original, this.acknowledge, this.requestId).subscribe({
        next: (r) => {
          this.busy.set(false);
          this.showResult(r.item, r.applied);
          if (r.applied.length) this.notification.success(`${this.meta.label} alterado na VTEX: ${r.applied.length} campo(s).`);
          else this.notification.information('Os valores já estavam iguais na VTEX; nada foi enviado.');
          this.saved.emit(r.item);
        },
        error: (e: ApiError) => this.fail(e),
      });
    } else {
      this.api.create(this.meta.name, { ...this.value }, this.acknowledge, this.requestId).subscribe({
        next: (r) => {
          this.busy.set(false);
          this.showResult(r.item, Object.keys(this.createBody));
          this.notification.success(`${this.meta.label} incluído na VTEX (ID ${r.item['id']}).`);
          this.created.emit(r.item);
        },
        error: (e: ApiError) => this.fail(e),
      });
    }
  }

  private showResult(item: VtexDoc, changed: string[]): void {
    const names = new Set(changed);
    this.resultRows = this.meta.fields
      .filter((f) => !f.group && (names.has(f.name) || f.name === 'id' || f.name === 'updatedIn'))
      .map((f) => ({ label: f.label, value: displayValue(f, item[f.name]), changed: names.has(f.name) }));
    this.step.set('result');
  }

  private fail(e: ApiError): void {
    this.busy.set(false);
    const details = e.details?.length ? e.details : [{ severity: 'error' as const, code: e.code, message: e.message }];
    if (e.code === 'WARNINGS_NOT_ACKNOWLEDGED') {
      this.issues.set(details);
      this.step.set('confirm');
      this.notification.warning('Confirme os avisos para gravar.');
      return;
    }
    this.issues.set(details);
    if (e.code === 'CONCURRENT_CHANGE') {
      this.notification.error(`${e.display} Feche a janela, recarregue o registro e refaça a alteração.`);
    } else if (e.code === 'TIMEOUT') {
      this.notification.error(`${e.display}`);
    } else {
      this.notification.error(e.display);
    }
  }

  private reset(entity: EntityName, mode: 'create' | 'edit'): void {
    this.meta = ENTITIES[entity];
    this.mode = mode;
    this.step.set('form');
    this.issues.set([]);
    this.changes = [];
    this.createBody = {};
    this.acknowledge = false;
    this.busy.set(false);
  }

  private fieldMeta(name: string): FieldMeta | undefined {
    return this.meta.fields.find((f) => f.name === name);
  }

  private show(field: string, v: unknown): string {
    return displayValue(this.fieldMeta(field), v);
  }

  private toDynamic(f: FieldMeta, disabled: boolean): PoDynamicFormField {
    const field: PoDynamicFormField = {
      property: f.name,
      label: f.label,
      disabled,
      required: !disabled && !!f.required,
      showRequired: !disabled && !!f.required,
      help: disabled ? `${f.help ?? 'Somente leitura.'}` : f.help,
      gridColumns: f.type === 'json' ? 12 : 6,
      maxLength: f.maxLength,
    };
    if (f.type === 'boolean') Object.assign(field, { type: 'boolean', booleanTrue: 'Sim', booleanFalse: 'Não' });
    else if (f.type === 'select') Object.assign(field, { options: f.options });
    else if (f.type === 'ref') field.help = `${disabled ? 'Somente leitura. ' : ''}Informe o ID do registro de ${ENTITIES[f.ref as EntityName].label.toLowerCase()}.`;
    return field;
  }
}
