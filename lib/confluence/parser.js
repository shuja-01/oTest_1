function cleanBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function parseConfluenceInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return { pageId: '', spaceKey: '', title: '' };
  if (/^\d+$/.test(raw)) return { pageId: raw, spaceKey: '', title: '' };

  const pagesMatch = raw.match(/\/pages\/(\d+)/i);
  if (pagesMatch) return { pageId: pagesMatch[1], spaceKey: '', title: '' };

  try {
    const parsedUrl = new URL(raw);
    const qPageId = (parsedUrl.searchParams.get('pageId') || '').trim();
    if (/^\d+$/.test(qPageId)) {
      return { pageId: qPageId, spaceKey: '', title: '' };
    }

    const qSpaceKey = (parsedUrl.searchParams.get('spaceKey') || '').trim();
    const qTitle = (parsedUrl.searchParams.get('title') || '').trim();
    if (qSpaceKey || qTitle) {
      return { pageId: '', spaceKey: qSpaceKey, title: qTitle };
    }

    const displayMatch = parsedUrl.pathname.match(/\/display\/([^/]+)(?:\/([^/]+))?/i);
    if (displayMatch) {
      const spaceKey = decodeURIComponent(displayMatch[1] || '').trim();
      const rawTitle = displayMatch[2] ? displayMatch[2].replace(/\+/g, ' ') : '';
      let title = rawTitle;
      try {
        title = decodeURIComponent(rawTitle).trim();
      } catch {
        title = rawTitle.trim();
      }
      return { pageId: '', spaceKey, title };
    }
  } catch {
    // Not a full URL - fall back to regex checks below
  }

  const queryMatch = raw.match(/[?&]pageId=(\d+)/i);
  if (queryMatch) return { pageId: queryMatch[1], spaceKey: '', title: '' };

  return { pageId: '', spaceKey: '', title: '' };
}

function extractPageIdFromInput(input) {
  return parseConfluenceInput(input).pageId;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function htmlToPlainText(html) {
  if (!html) return '';
  let text = String(html);
  text = text.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<\/?(h[1-6]|p|div|section|article|blockquote|pre|tr|table)[^>]*>/gi, '\n');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<li[^>]*>/gi, '\n- ');
  text = text.replace(/<\/li>/gi, '');
  text = text.replace(/<\/?(td|th)[^>]*>/gi, ' | ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeHtmlEntities(text);
  text = text
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function escapeCqlString(val) {
  return String(val || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
}

module.exports = {
  cleanBaseUrl,
  parseConfluenceInput,
  extractPageIdFromInput,
  decodeHtmlEntities,
  htmlToPlainText,
  escapeCqlString
};
