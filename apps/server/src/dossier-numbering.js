export function dossierNumberPeriod(value = new Date()) {
  const date=value instanceof Date?value:new Date(`${String(value).slice(0,10)}T00:00:00Z`);
  if(Number.isNaN(date.valueOf()))throw new Error('A valid dossier opening date is required.');
  return `${date.getUTCFullYear()}.${String(date.getUTCMonth()+1).padStart(2,'0')}`;
}

export function formatDossierNumber(period, sequence) {
  if(!/^\d{4}\.\d{2}$/.test(String(period))||!Number.isInteger(sequence)||sequence<1||sequence>9999)throw new Error('Invalid dossier number components.');
  return `${period}.${String(sequence).padStart(4,'0')}`;
}
