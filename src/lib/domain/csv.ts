// #1147 FR3 — RFC 4180 CSV fields.
//
// A field that holds a comma, a double quote, a CR or an LF is wrapped in
// double quotes, and every double quote inside it is doubled. Anything else
// is written as is. Records are joined with CRLF, as RFC 4180 §2.1 asks.
//
// Pure, framework-free, strict-ready.

export type CsvValue = string | number | null | undefined;

const NEEDS_QUOTES = /[",\r\n]/;

/** One field, quoted only when RFC 4180 requires it. `null`/`undefined` are empty. */
export const csvField = (value: CsvValue): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** One record: fields joined with commas. */
export const csvRecord = (values: readonly CsvValue[]): string => values.map(csvField).join(',');

/** A whole document: records joined with CRLF. */
export const csvDocument = (records: readonly (readonly CsvValue[])[]): string =>
  records.map(csvRecord).join('\r\n');

/**
 * Parse an RFC 4180 document back into records of strings. Used by the tests
 * and by anything that reads an export back; it accepts LF as well as CRLF.
 */
export const parseCsv = (text: string): string[][] => {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      record.push(field);
      field = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      i += 2;
      continue;
    } else if (ch === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else {
      field += ch;
    }
    i += 1;
  }
  if (text.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
};
