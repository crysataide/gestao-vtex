import { FieldMeta, formatDocument, ORG_STATUS } from '../../domain/vtex-domain';

/** Formata um valor da VTEX para exibição. */
export function displayValue(field: FieldMeta | undefined, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (!field) return typeof value === 'object' ? JSON.stringify(value) : String(value);
  switch (field.type) {
    case 'boolean':
      return value === true || value === 'true' ? 'Sim' : 'Não';
    case 'cpf':
    case 'cnpj':
      return formatDocument(value);
    case 'cep': {
      const d = String(value).replace(/\D/g, '');
      return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : String(value);
    }
    case 'datetime': {
      const d = new Date(String(value));
      return isNaN(d.getTime()) ? String(value) : d.toLocaleString('pt-BR');
    }
    case 'select':
      return (field.options ?? ORG_STATUS).find((o) => o.value === value)?.label ?? String(value);
    case 'json':
      return Array.isArray(value) ? (value.length ? `${value.length} item(ns): ${JSON.stringify(value).slice(0, 300)}` : 'vazio') : JSON.stringify(value).slice(0, 300);
    default:
      return String(value);
  }
}
