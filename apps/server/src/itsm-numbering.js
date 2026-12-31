const recordPrefixes = {
  incident: 'I',
  change: 'W',
  change_activity: 'WA',
  problem: 'P',
  event: 'E',
  operation: 'OPS',
  knowledge: 'KB',
  news: 'NEWS'
};

const ubmPrefixes = {
  initiative: 'INI',
  epic: 'EPI',
  feature: 'FEA',
  story: 'STO',
  subtask: 'TSK'
};

export function itsmNumberPrefix(recordType, fields = {}) {
  if (recordType === 'ubm') return ubmPrefixes[fields?.itemType] || 'TSK';
  const prefix = recordPrefixes[recordType];
  if (!prefix) throw new Error(`No ITSM number prefix is configured for ${recordType}.`);
  return prefix;
}

export function itsmNumberPeriod(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.valueOf())) throw new Error('Cannot generate an ITSM number for an invalid date.');
  return `${String(date.getFullYear()).slice(-2)}${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function formatItsmRecordNumber(prefix, period, sequence) {
  if (!/^[A-Z]{1,8}$/.test(prefix) || !/^\d{4}$/.test(period) || !Number.isInteger(sequence) || sequence < 1 || sequence > 9999) {
    throw new Error('Invalid ITSM record-number components.');
  }
  return `${prefix}${period} ${String(sequence).padStart(4, '0')}`;
}
