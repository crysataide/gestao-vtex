import { Injectable, inject } from '@angular/core';
import { Location } from '@angular/common';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';

const KEY = 'gestao-vtex.history';
const MAX = 50;

/**
 * Fila das páginas abertas, com filtros e paginação (ficam na URL). Ao sair de uma página, guarda a URL
 * atual do navegador (inclui o "Carregar mais" gravado por replaceState). Voltar abre a última e a remove.
 * Mudança só de filtros na mesma página não cria entrada nova.
 */
@Injectable({ providedIn: 'root' })
export class NavigationHistoryService {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private stack: string[] = this.read();
  private goingBack = false;

  constructor() {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart) {
        if (this.goingBack) return;
        if (e.navigationTrigger === 'popstate') {
          // Voltar do navegador: consome a mesma entrada
          if (this.stack.at(-1) === e.url) this.stack.pop();
          this.save();
          return;
        }
        // Navegação que substitui a URL atual (ex.: cliente aberto pelo userId) não cria entrada nova
        if (this.router.getCurrentNavigation()?.extras.replaceUrl) return;
        const current = this.location.path();
        if (current && path(current) !== path(e.url)) {
          this.stack.push(current);
          if (this.stack.length > MAX) this.stack.shift();
          this.save();
        }
      } else if (e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) {
        this.goingBack = false;
      }
    });
  }

  get canGoBack(): boolean {
    return this.stack.length > 0;
  }

  /** Volta à última página aberta; sem histórico, abre o fallback (a lista da entidade). */
  back(fallback: string): void {
    const previous = this.stack.pop();
    this.save();
    this.goingBack = true;
    void this.router.navigateByUrl(previous ?? fallback);
  }

  /** Remove do histórico as páginas de um registro que deixou de existir. */
  forget(pagePath: string): void {
    this.stack = this.stack.filter((u) => path(u) !== pagePath);
    this.save();
  }

  private read(): string[] {
    try {
      const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  private save(): void {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(this.stack));
    } catch {
      // Sem sessionStorage o histórico vale só enquanto a página estiver aberta
    }
  }
}

function path(url: string): string {
  return url.split(/[?#]/)[0];
}
