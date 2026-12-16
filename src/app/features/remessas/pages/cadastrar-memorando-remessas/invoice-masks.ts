/** UI only: the API always receives unformatted CPF/CNPJ and decimal strings. */
export function invoiceDocument(value: string | null | undefined): string {
  return (value ?? '').toUpperCase().replace(/[./\s-]/g, '');
}
export function formatInvoiceDocument(value: string | null | undefined): string {
  const doc = invoiceDocument(value);
  if (!/^[A-Z0-9]{0,14}$/.test(doc)) return doc;
  if (/^\d{0,11}$/.test(doc)) {
    return [doc.slice(0, 3), doc.slice(3, 6), doc.slice(6, 9)].filter(Boolean).join('.') + (doc.length > 9 ? '-' + doc.slice(9) : '');
  }
  return doc.replace(/^(.{2})(?=.)/, '$1.').replace(/^(.{2}\..{3})(?=.)/, '$1.').replace(/^(.{2}\..{3}\..{3})(?=.)/, '$1/').replace(/(\/.{4})(?=.)/, '$1-');
}
export function formatInvoiceAmount(value: string | null | undefined): string {
  const text = String(value ?? '').trim();
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return '';
  return m[1].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + (m[2] ?? '').padEnd(2, '0');
}
export function invoiceAmountFromInput(value: string): string | null {
  const digits = value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 15);
  if (!digits) return null;
  const cents = digits.padStart(3, '0');
  return cents.slice(0, -2) + '.' + cents.slice(-2);
}
