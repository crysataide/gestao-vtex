// Contas e credenciais. As contas são fixas (não são segredo); as credenciais vêm só do ambiente.

/** Conta das entidades B2B do Master Data (CL, organizations, cost_centers, b2b_users). */
export const MASTER_DATA_ACCOUNT = 'b2bqueiroz';
/** Contas pesquisadas na consulta de pedidos (OMS). */
export const ORDER_ACCOUNTS = ['b2bqueirozam', 'b2bqueirozrr'];
export const ALL_ACCOUNTS = [MASTER_DATA_ACCOUNT, ...ORDER_ACCOUNTS];

/** Versões de schema das entidades Master Data v2 (as mesmas da integração vtexCustomer). CL é v1. */
export const SCHEMAS = { organizations: 'v0.0.8', cost_centers: 'v0.0.8', b2b_users: 'v0.1.2' };

export const PORT = 3001;
export const HOST = '127.0.0.1';
export const TIMEOUT_MS = 30000;

/** Origens que podem chamar o backend (ng serve e a página do Protheus que abre o app). */
export const ALLOWED_ORIGINS = (process.env.GESTAOVTEX_ORIGINS || 'http://localhost:4200')
  .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

export function baseUrl(account) {
  return `https://${account}.vtexcommercestable.com.br/api`;
}

/** Credenciais da conta, lidas do ambiente a cada uso. Nunca são devolvidas nem registradas. */
export function credentials(account) {
  const prefix = `VTEX_${account.toUpperCase()}`;
  const appKey = process.env[`${prefix}_APP_KEY`];
  const appToken = process.env[`${prefix}_APP_TOKEN`];
  return appKey && appToken ? { appKey, appToken } : null;
}

export function missingCredentials() {
  return ALL_ACCOUNTS.filter((a) => !credentials(a)).map((a) => `VTEX_${a.toUpperCase()}_APP_KEY/_APP_TOKEN`);
}
