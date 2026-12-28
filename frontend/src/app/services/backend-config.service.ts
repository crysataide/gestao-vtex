import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

const DEFAULT_URL = 'http://localhost:3001/api';

/**
 * Endereço do backend do gestao-vtex, lido de assets/data/appConfig.json (chave gestaovtex_api).
 * Dentro e fora do Protheus o app chama esse backend com URL absoluta: a protheus-lib-core
 * não troca o host de URLs que começam com http(s).
 */
@Injectable({ providedIn: 'root' })
export class BackendConfigService {
  private readonly http = inject(HttpClient);
  url = DEFAULT_URL;

  async load(): Promise<void> {
    try {
      const cfg = await firstValueFrom(this.http.get<Record<string, unknown>>('assets/data/appConfig.json'));
      const url = typeof cfg?.['gestaovtex_api'] === 'string' ? (cfg['gestaovtex_api'] as string).trim() : '';
      if (url) this.url = url.replace(/\/+$/, '');
    } catch {
      // Sem o arquivo, fica o padrão (backend local)
    }
  }
}
