const { buildHeaders } = require('../server/http-helpers');
const {
  parseConfluenceInput,
  listSpacePages,
  findPageBySpaceAndTitle,
  getPageById,
  getChildPages,
  getPageAttachments,
  getPageComments,
  getPageLabels
} = require('../confluence-client');
const { addConfluenceContext } = require('../confluence-service');

async function loadConfluenceSources({
  session,
  confluenceBaseUrl,
  rawInputs = [],
  explicitSpaceKey = '',
  includeChildren = true,
  includeComments = true,
  includeAttachments = true,
  maxPages = 10,
  childLimit = 15,
  extraLimit = 50,
  append = true
}) {
  const confAuth = {
    baseUrl: confluenceBaseUrl,
    session,
    token: process.env.CONFLUENCE_TOKEN,
    buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
  };

  const loadedPages = [];
  const loadedAttachments = [];
  const loadedComments = [];
  const failedInputs = [];
  let rootPageId = '';
  let rootPageTitle = '';
  let activeSpaceKey = explicitSpaceKey;
  let activeSpaceName = explicitSpaceKey;
  const loadMode = rawInputs.length > 0 ? 'page' : 'space';

  const loadSinglePageAndExtras = async (targetPageId) => {
    const pageObj = await getPageById({ ...confAuth, pageId: targetPageId, includeBody: true });
    pageObj.labels = await getPageLabels({ ...confAuth, pageId: targetPageId }).catch(() => []);
    loadedPages.push(pageObj);

    if (!rootPageId) {
      rootPageId = pageObj.id;
      rootPageTitle = pageObj.title;
    }
    activeSpaceKey = pageObj.spaceKey || activeSpaceKey;
    activeSpaceName = pageObj.spaceName || activeSpaceKey;

    const extraFetches = [];
    if (includeAttachments) {
      extraFetches.push(
        getPageAttachments({ ...confAuth, pageId: targetPageId, limit: extraLimit })
          .then(list => list.forEach(a => loadedAttachments.push({ ...a, pageId: pageObj.id, pageTitle: pageObj.title })))
          .catch(() => {})
      );
    }
    if (includeComments) {
      extraFetches.push(
        getPageComments({ ...confAuth, pageId: targetPageId, limit: extraLimit })
          .then(list => list.forEach(c => loadedComments.push({ ...c, pageId: pageObj.id, pageTitle: pageObj.title })))
          .catch(() => {})
      );
    }
    await Promise.all(extraFetches);

    if (includeChildren) {
      const children = await getChildPages({ ...confAuth, pageId: targetPageId, limit: childLimit }).catch(() => []);
      for (const child of children) {
        try {
          const childPage = await getPageById({ ...confAuth, pageId: child.id, includeBody: true });
          childPage.labels = await getPageLabels({ ...confAuth, pageId: child.id }).catch(() => []);
          loadedPages.push(childPage);
        } catch {
          // Skip unreadable child pages cleanly
        }
      }
    }
  };

  const loadSpaceBatch = async (spaceKeyToLoad) => {
    const spacePages = await listSpacePages({ ...confAuth, spaceKey: spaceKeyToLoad, limit: maxPages });
    for (const p of spacePages) {
      try {
        const fullPage = await getPageById({ ...confAuth, pageId: p.id, includeBody: true });
        fullPage.labels = await getPageLabels({ ...confAuth, pageId: p.id }).catch(() => []);
        loadedPages.push(fullPage);
        activeSpaceKey = fullPage.spaceKey || spaceKeyToLoad;
        activeSpaceName = fullPage.spaceName || activeSpaceKey;
        if (includeAttachments) {
          const atts = await getPageAttachments({ ...confAuth, pageId: p.id, limit: 20 }).catch(() => []);
          atts.forEach(a => loadedAttachments.push({ ...a, pageId: fullPage.id, pageTitle: fullPage.title }));
        }
      } catch {
        // Skip unreadable pages cleanly
      }
    }
  };

  if (rawInputs.length > 0) {
    for (const item of rawInputs) {
      try {
        const parsed = parseConfluenceInput(item);
        let targetId = parsed.pageId;
        const itemSpace = explicitSpaceKey || parsed.spaceKey;

        if (!targetId && parsed.title) {
          const matched = await findPageBySpaceAndTitle({
            ...confAuth,
            spaceKey: itemSpace,
            title: parsed.title
          });
          if (!matched) {
            throw new Error(`Page not found for title "${parsed.title}"${itemSpace ? ` in space "${itemSpace}"` : ''}.`);
          }
          targetId = matched.id;
        }

        if (targetId) {
          await loadSinglePageAndExtras(targetId);
        } else if (itemSpace) {
          await loadSpaceBatch(itemSpace);
        } else {
          throw new Error('Could not extract Page ID, title, or Space Key from input.');
        }
      } catch (itemErr) {
        failedInputs.push({ input: item, error: itemErr.message || 'Failed to load' });
      }
    }
  } else if (explicitSpaceKey) {
    await loadSpaceBatch(explicitSpaceKey);
  }

  if (loadedPages.length === 0) {
    return { loadedPages, failedInputs, mergeResult: null };
  }

  const mergeResult = addConfluenceContext({
    mode: loadMode,
    spaceKey: activeSpaceKey || loadedPages[0]?.spaceKey || '',
    spaceName: activeSpaceName || loadedPages[0]?.spaceName || '',
    rootPageId: rootPageId || loadedPages[0]?.id || '',
    rootPageTitle: rootPageTitle || loadedPages[0]?.title || '',
    pages: loadedPages,
    attachments: loadedAttachments,
    comments: loadedComments,
    append
  });

  return { loadedPages, failedInputs, mergeResult };
}

module.exports = {
  loadConfluenceSources
};
