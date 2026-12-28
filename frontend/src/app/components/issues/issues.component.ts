import { Component, input } from '@angular/core';
import { PoTagModule, PoTagType } from '@po-ui/ng-components';
import { Issue } from '../../domain/vtex-domain';

/** Lista de erros, avisos e informações em linguagem de operador. */
@Component({
  selector: 'app-issues',
  imports: [PoTagModule],
  template: `
    @for (issue of issues(); track $index) {
      <div class="gv-issue">
        <po-tag [p-type]="type(issue)" [p-value]="label(issue)"></po-tag>
        <span>{{ issue.message }}</span>
      </div>
    } @empty {
      @if (emptyText()) { <span class="gv-muted">{{ emptyText() }}</span> }
    }
  `,
})
export class IssuesComponent {
  readonly issues = input<Issue[]>([]);
  readonly emptyText = input<string>('');

  type(i: Issue): PoTagType {
    return i.severity === 'error' ? PoTagType.Danger : i.severity === 'warning' ? PoTagType.Warning : PoTagType.Info;
  }

  label(i: Issue): string {
    return i.severity === 'error' ? 'Bloqueio' : i.severity === 'warning' ? 'Atenção' : 'Info';
  }
}
