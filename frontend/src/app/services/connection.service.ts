import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Subscription, interval, timeout } from 'rxjs';
import { BackendConfigService } from './backend-config.service';

export type VtexState = 'checking' | 'online' | 'degraded' | 'offline';

export interface VtexHealth {
  status: VtexState;
  message: string;
  latencyMs?: number;
  vtexStatus?: number;
  checkedAt?: string;
}

const CHECK_EVERY_MS = 60000;

/**
 * Estado da conexão com a VTEX, medido pelo servidor Protheus (GET /health). O navegador nunca
 * chama a VTEX diretamente. Falhas de VTEX em outras telas também atualizam o estado na hora.
 */
@Injectable({ providedIn: 'root' })
export class ConnectionService {
  private readonly http = inject(HttpClient);
  private readonly backend = inject(BackendConfigService);
  private sub?: Subscription;
  readonly health = signal<VtexHealth>({ status: 'checking', message: 'Verificando conexão com a VTEX...' });
  readonly busy = signal(false);

  start(): void {
    if (this.sub) return;
    this.check();
    this.sub = interval(CHECK_EVERY_MS).subscribe(() => this.check());
  }

  check(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.http
      .get<VtexHealth>(`${this.backend.url}/health`, { headers: new HttpHeaders({ 'X-PO-No-Message': 'true' }) })
      .pipe(timeout(20000))
      .subscribe({
        next: (h) => {
          this.health.set(h);
          this.busy.set(false);
        },
        error: (e: { status?: number }) => {
          this.busy.set(false);
          this.health.set({
            status: 'offline',
            message: e?.status === 403 ? 'Origem não autorizada no backend (GESTAOVTEX_ORIGINS).' : `Backend do gestao-vtex não respondeu (${this.backend.url}).`,
            checkedAt: new Date().toISOString(),
          });
        },
      });
  }

  /** Chamado quando uma operação falha por indisponibilidade da VTEX. */
  reportFailure(code: string, message: string): void {
    const offline = ['VTEX_UNAVAILABLE', 'VTEX_TIMEOUT', 'VTEX_AUTH', 'VTEX_CONFIG', 'BACKEND_OFFLINE'].includes(code);
    const degraded = code === 'VTEX_RATE_LIMIT';
    if (offline || degraded) {
      this.health.set({ status: offline ? 'offline' : 'degraded', message, checkedAt: new Date().toISOString() });
    }
  }
}
