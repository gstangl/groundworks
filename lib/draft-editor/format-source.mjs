import sanitizeHtml from 'sanitize-html';
import TurndownService from 'turndown';

export const cleanHtml = (html) => sanitizeHtml(html, {
  allowedTags: ['p', 'br', 'h1', 'h2', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
    'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'a', 'hr'],
  allowedAttributes: { a: ['href'], ol: ['start'] },
  allowedSchemes: ['https', 'http', 'mailto'],
  allowProtocolRelative: false,
}) || '<p></p>';

const markdown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' });
markdown.addRule('strike', { filter: ['s', 'strike', 'del'], replacement: (content) => `~~${content}~~` });
markdown.keep(['u']);
export const toMarkdown = (html) => markdown.turndown(html) + '\n';
