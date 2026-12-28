import { Component, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { PoMenuItem, PoMenuModule, PoNotificationService, PoPageModule, PoToolbarModule } from '@po-ui/ng-components';
import { ProAppConfigService } from '@totvs/protheus-lib-core';
import { VtexStatusComponent } from './components/vtex-status/vtex-status.component';
import { NavigationHistoryService } from './services/navigation-history.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, PoToolbarModule, PoMenuModule, PoPageModule, VtexStatusComponent],
  templateUrl: './app.component.html',
})
export class AppComponent {
  private readonly router = inject(Router);
  private readonly proAppConfig = inject(ProAppConfigService);
  private readonly notification = inject(PoNotificationService);
  // Começa a registrar a fila de páginas desde a primeira navegação
  private readonly history = inject(NavigationHistoryService);

  readonly menus: PoMenuItem[] = [
    { label: 'Clientes', icon: 'an an-users', shortLabel: 'Clientes', action: () => this.router.navigate(['/clientes']) },
    { label: 'Organizações', icon: 'an an-buildings', shortLabel: 'Organiz.', action: () => this.router.navigate(['/organizacoes']) },
    { label: 'Centros de custo', icon: 'an an-tree-structure', shortLabel: 'C. custo', action: () => this.router.navigate(['/centros-de-custo']) },
    { label: 'Usuários B2B', icon: 'an an-user-circle-gear', shortLabel: 'Usuários', action: () => this.router.navigate(['/usuarios-b2b']) },
    { label: 'Endereços', icon: 'an an-map-pin', shortLabel: 'Endereços', action: () => this.router.navigate(['/enderecos']) },
    { label: 'Pedidos', icon: 'an an-shopping-cart', shortLabel: 'Pedidos', action: () => this.router.navigate(['/pedidos']) },
    { label: 'Sair', icon: 'an an-sign-out', shortLabel: 'Sair', action: () => this.close() },
  ];

  private close(): void {
    if (this.proAppConfig.insideProtheus()) {
      this.proAppConfig.callAppClose();
    } else {
      this.notification.information('Feche a aba do navegador para sair.');
    }
  }
}
