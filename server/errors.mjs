// Erro devolvido à tela: sempre com status, código, entidade, operação e, se houver, o status da VTEX.

export class ApiError extends Error {
  constructor(status, code, message, { entity = '', operation = '', details = [], vtexStatus } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.entity = entity;
    this.operation = operation;
    this.details = details;
    this.vtexStatus = vtexStatus;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      detailedMessage: this.details.map((d) => d.message).join(' | '),
      entity: this.entity,
      operation: this.operation,
      httpStatus: this.status,
      ...(this.vtexStatus !== undefined ? { vtexStatus: this.vtexStatus } : {}),
      details: this.details,
    };
  }
}

/** Falha de chamada à VTEX (status 0 = sem resposta ou tempo esgotado). */
export class VtexError extends Error {
  constructor(account, status, vtexMessage, config = false) {
    super(vtexMessage || `VTEX respondeu ${status}`);
    /** Falha de configuração do backend (credencial ausente): a VTEX nem foi chamada. */
    this.config = config;
    this.account = account;
    this.status = status;
    this.vtexMessage = vtexMessage;
  }
}

const WRITES = ['inclusão', 'alteração', 'exclusão'];

/** Converte a falha da VTEX em erro para o operador, sem esconder o status original. */
export function fromVtex(err, entity, operation) {
  if (!(err instanceof VtexError)) return err;
  if (err.config) {
    return new ApiError(503, "VTEX_CONFIG", `Credenciais da conta ${err.account} não configuradas no backend (VTEX_${err.account.toUpperCase()}_APP_KEY e _APP_TOKEN).`, { entity, operation });
  }
  const s = err.status;
  const details = err.vtexMessage ? [{ severity: 'error', code: `VTEX_${s}`, message: err.vtexMessage }] : [];
  let r;
  if (s === 0) r = [502, 'VTEX_TIMEOUT', 'A VTEX não respondeu no tempo limite.'];
  else if (s === 400) r = [422, 'VTEX_REJECTED', 'A VTEX recusou os dados enviados. Confira os campos indicados.'];
  else if (s === 401) r = [502, 'VTEX_AUTH', `A VTEX recusou as credenciais da conta ${err.account}. Confira as variáveis do backend.`];
  else if (s === 403 && operation === 'exclusão') r = [502, 'VTEX_FORBIDDEN', `A VTEX recusou a exclusão: a chave da conta ${err.account} não tem permissão para remover documentos do Master Data. No License Manager, o papel da chave precisa do recurso do Dynamic Storage que permite exclusão ("Full access to all documents"); "Insert or update document (not remove)" não basta.`];
  else if (s === 403) r = [502, 'VTEX_FORBIDDEN', `A chave da conta ${err.account} não tem permissão para esta ${operation} na VTEX. Confira o papel da chave no License Manager.`];
  else if (s === 404) r = [404, 'NOT_FOUND', 'Registro não encontrado na VTEX.'];
  else if (s === 429) r = [503, 'VTEX_RATE_LIMIT', 'Limite de requisições da VTEX atingido. Aguarde alguns instantes e tente de novo.'];
  else if (s >= 500) r = [502, 'VTEX_UNAVAILABLE', 'A VTEX está indisponível no momento. Tente de novo em alguns minutos.'];
  else r = [502, 'VTEX_ERROR', 'A VTEX devolveu um erro inesperado.'];
  let message = r[2];
  if (WRITES.includes(operation) && (s === 0 || s >= 500)) message += ' A gravação pode ter sido concluída: atualize o registro antes de repetir.';
  return new ApiError(r[0], r[1], message, { entity, operation, details, vtexStatus: s });
}
