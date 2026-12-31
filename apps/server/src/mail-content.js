import sanitizeHtml from 'sanitize-html';

const allowedTags = [
  'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'strike',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'hr', 'a', 'font'
];

const safeColor = [
  /^#[0-9a-f]{3,8}$/i,
  /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i,
  /^(?:black|white|red|green|blue|gray|grey|yellow|orange|purple|navy|teal|maroon|silver)$/i
];

export function sanitizeMailHtml(value) {
  return sanitizeHtml(String(value || ''), {
    allowedTags,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
      font: ['face', 'size', 'color'],
      '*': ['dir', 'align', 'style']
    },
    allowedStyles: {
      '*': {
        color: safeColor,
        'background-color': safeColor,
        'text-align': [/^(?:left|right|center|justify)$/i],
        'font-family': [/^[a-z0-9 ,"'-]{1,100}$/i],
        'font-size': [/^(?:xx-small|x-small|small|medium|large|x-large|xx-large|\d{1,3}(?:px|pt|em|rem|%))$/i],
        'margin-left': [/^\d{1,3}(?:px|pt|em|rem)$/i]
      }
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attributes) => ({
        tagName,
        attribs: { ...attributes, target: '_blank', rel: 'noopener noreferrer' }
      })
    }
  }).trim();
}

function decodeEntities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()] ?? match;
    const number = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    try { return Number.isInteger(number) ? String.fromCodePoint(number) : match; } catch { return match; }
  });
}

export function textFromMailHtml(value) {
  const structured = sanitizeMailHtml(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<\/div>|<\/h[1-6]>|<\/blockquote>|<\/tr>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t');
  return decodeEntities(sanitizeHtml(structured, { allowedTags: [], allowedAttributes: {} }))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
