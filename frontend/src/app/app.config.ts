import { ApplicationConfig, importProvidersFrom, inject, provideAppInitializer, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { PoHttpInterceptorModule, PoHttpRequestModule, PoI18nModule } from '@po-ui/ng-components';
import { ProAppConfigService, ProtheusLibCoreModule } from '@totvs/protheus-lib-core';
import { routes } from './app.routes';
import { BackendConfigService } from './services/backend-config.service';

/** Mesmo bootstrap dos apps Agenda, Entregas e Bolepix (ProtheusLibCore + interceptors PO UI). */
export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptorsFromDi()),
    importProvidersFrom([ProtheusLibCoreModule, PoHttpRequestModule, PoHttpInterceptorModule, PoI18nModule]),
    provideZoneChangeDetection({ eventCoalescing: true }),
    // Fora do Protheus a lib carrega o appConfig.json (dentro, a configuração vem do FwCallApp).
    // Em ambos, o endereço do backend do gestao-vtex vem do mesmo arquivo.
    provideAppInitializer(async () => {
      const config = inject(ProAppConfigService);
      const backend = inject(BackendConfigService);
      if (!config.insideProtheus()) await config.loadAppConfig();
      await backend.load();
    }),
  ],
};
