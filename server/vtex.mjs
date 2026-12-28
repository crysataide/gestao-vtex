// Cliente HTTP da VTEX. Única parte do projeto que usa as credenciais.
import { TIMEOUT_MS, baseUrl, credentials } from './config.mjs';
import { VtexError } from './errors.mjs';

const RETRY_STATUS = (s) => s === 0 || s === 429 || s >= 500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Chamada à VTEX. Leituras: até 3 tentativas em 0/429/5xx. Gravações: só repete 429 (não processada);
 * 0 e 5xx não são repetidos, porque o resultado é incerto.
 * @returns {{ status: number, data: any, headers: Headers }}
 */
export async function vtex(account, method, path, { body, headers = {}, tries } = {}) {
  const cred = credentials(account);
  if (!cred) throw new VtexError(account, 0, `Credenciais da conta ${account} não configuradas no backend.`, true);
  const max = tries ?? (method === 'GET' ? 3 : 2);
  for (let attempt = 1; ; attempt++) {
    let status = 0;
    let res;
    try {
      res = await fetch(baseUrl(account) + path, {
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-VTEX-API-AppKey': cred.appKey,
          'X-VTEX-API-AppToken': cred.appToken,
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
    } catch {
      status = 0;
    }
    const retry = method === 'GET' ? RETRY_STATUS(status) : status === 429;
    if (retry && attempt < max) {
      const after = Number(res?.headers.get('retry-after'));
      await sleep(Math.min(10000, after > 0 ? after * 1000 : 500 * 2 ** (attempt - 1)));
      continue;
    }
    const text = res ? await res.text() : '';
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (status >= 200 && status < 300) return { status, data, headers: res.headers };
    throw new VtexError(account, status, vtexMessage(data, text));
  }
}

/** Mensagem da VTEX para o operador (só o corpo da resposta; nunca cabeçalhos). */
function vtexMessage(data, text) {
  if (data && typeof data === 'object') {
    const m = data.Message ?? data.message ?? data.error?.message ?? data.error ?? data.errors?.[0]?.message;
    if (m) return String(typeof m === 'object' ? JSON.stringify(m) : m).slice(0, 500);
  }
  return text ? text.slice(0, 300) : '';
}
