import { Component, OnInit, computed, inject } from '@angular/core';
import { PoTooltipModule } from '@po-ui/ng-components';
import { ConnectionService } from '../../services/connection.service';

/** Indicador de conexão com a VTEX no canto superior direito. Clique para verificar de novo. */
@Component({
  selector: 'app-vtex-status',
  imports: [PoTooltipModule],
  template: `
    <button type="button" class="gv-status" [class]="'gv-status gv-' + conn.health().status" [p-tooltip]="tooltip()" p-tooltip-position="bottom"
      (click)="conn.check()" [attr.aria-label]="'Conexão com a VTEX: ' + label()" [disabled]="conn.busy()">
      <span class="gv-dot"></span>
      <span>VTEX: {{ label() }}</span>
      @if (conn.health().latencyMs !== undefined && conn.health().status !== 'offline') {
        <span class="gv-latency">{{ conn.health().latencyMs }} ms</span>
      }
    </button>
  `,
  styles: [`
    :host { position: fixed; top: 10px; right: 16px; z-index: 1000; }
    .gv-status { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #d0d0d0; border-radius: 16px; padding: 4px 12px;
      background: #fff; font-size: 12px; cursor: pointer; color: #1d1d1d; font-family: inherit; }
    .gv-status:disabled { cursor: progress; opacity: .85; }
    .gv-dot { width: 10px; height: 10px; border-radius: 50%; background: #9e9e9e; }
    .gv-online .gv-dot { background: #0f8a3c; }
    .gv-degraded .gv-dot { background: #e5a100; }
    .gv-offline .gv-dot { background: #c62828; }
    .gv-offline { border-color: #c62828; }
    .gv-checking .gv-dot { animation: gv-pulse 1s infinite; }
    .gv-latency { color: #6b6b6b; }
    @keyframes gv-pulse { 50% { opacity: .3; } }
  `],
})
export class VtexStatusComponent implements OnInit {
  readonly conn = inject(ConnectionService);

  readonly label = computed(() => ({ checking: 'verificando', online: 'conectada', degraded: 'instável', offline: 'sem conexão' })[this.conn.health().status]);

  readonly tooltip = computed(() => {
    const h = this.conn.health();
    const at = h.checkedAt ? ` Última verificação: ${new Date(h.checkedAt).toLocaleTimeString('pt-BR')}.` : '';
    return `${h.message}${at} Clique para verificar agora.`;
  });

  ngOnInit(): void {
    this.conn.start();
  }
}
