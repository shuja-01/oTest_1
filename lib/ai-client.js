const { logExternalRequest, logExternalResponse } = require('./logger');

function buildEndpoint(baseUrl) {

  const trimmed =
    String(baseUrl || '')
      .trim()
      .replace(/\/$/, '');
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

async function callInternalLlm({
  messages,
  temperature,
  signal,
  model: modelOverride
}) {
  if (process.env.INTERNAL_LLM_ENABLED !== 'true') {
    throw new Error('AI is disabled');
  }
  const endpoint = buildEndpoint(process.env.INTERNAL_LLM_BASE_URL);
  const model = (modelOverride || process.env.INTERNAL_LLM_MODEL || '').trim();
  const apiKey = process.env.INTERNAL_LLM_API_KEY;
  if (!endpoint) {
    throw new Error('INTERNAL_LLM_BASE_URL missing');
  }
  if (!model) {
    throw new Error('INTERNAL_LLM_MODEL missing');
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('Messages are required');
  }
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'ApplicationKnowledgeHub/0.1'
  };

  if (apiKey) {
    const authHeader = process.env.INTERNAL_LLM_AUTH_HEADER || 'Authorization';
    const authScheme = process.env.INTERNAL_LLM_AUTH_SCHEME;
    headers[authHeader] =
      authScheme
        ? `${authScheme} ${apiKey}`
        : apiKey;
  }
  const body = {
    model,
    messages,
    temperature:
      typeof temperature === 'number'
        ? temperature
        : Number(
          process.env
            .INTERNAL_LLM_TEMPERATURE ||
          0.01
        )
  };
  const lastContent = messages[messages.length - 1]?.content;
  const userPreview = Array.isArray(lastContent)
    ? lastContent.map(p => (p?.type === 'image_url' ? '[IMAGE]' : String(p?.text || ''))).join(' ').slice(0, 400)
    : String(lastContent || '').slice(0, 400);
  logExternalRequest({
    service: 'LLM',
    method: 'POST',
    url: endpoint,
    body: {
      model,
      temperature: body.temperature,
      messageCount: messages.length,
      userPreview
    }
  });
  const start = Date.now();
  const timeoutMs = Number(process.env.INTERNAL_LLM_TIMEOUT_MS || 60000);
  const combinedController = new AbortController();
  let timedOut = false;
  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    combinedController.abort();
  }, timeoutMs);

  const onCallerAbort = () => combinedController.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutTimer);
      const abortErr = new Error('Request cancelled by user');
      abortErr.name = 'ClientAbortError';
      abortErr.statusCode = 499;
      throw abortErr;
    }
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    const response =
      await fetch(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: combinedController.signal
        }
      );

    let data;
    try {
      data = await response.json();
    } catch {
      logExternalResponse({
        service: 'LLM',
        method: 'POST',
        url: endpoint,
        statusCode: response.status,
        durationMs: Date.now() - start,
        error: 'Invalid AI JSON response'
      });
      throw new Error('Invalid AI response');
    }
    if (!response.ok) {
      logExternalResponse({
        service: 'LLM',
        method: 'POST',
        url: endpoint,
        statusCode: response.status,
        durationMs: Date.now() - start,
        error: `AI HTTP ${response.status}`
      });
      throw new Error(`AI HTTP ${response.status}`);
    }
    const choice = data?.choices?.[0];
    if (choice?.finish_reason === 'content_filter') {
      logExternalResponse({
        service: 'LLM',
        method: 'POST',
        url: endpoint,
        statusCode: response.status,
        durationMs: Date.now() - start,
        body: { model, blocked: true, finishReason: 'content_filter' }
      });
      return {
        content: 'AI response was blocked by enterprise guardrails.',
        blocked: true,
        model,
        processingTimeMs:
          Date.now() - start
      };
    }
    const content = choice?.message?.content;

    if (!content || typeof content !== 'string') {
      logExternalResponse({
        service: 'LLM',
        method: 'POST',
        url: endpoint,
        statusCode: response.status,
        durationMs: Date.now() - start,
        error: 'Empty AI response'
      });
      throw new Error('Empty AI response');
    }
    const processingTimeMs = Date.now() - start;
    logExternalResponse({
      service: 'LLM',
      method: 'POST',
      url: endpoint,
      statusCode: response.status,
      durationMs: processingTimeMs,
      body: {
        model,
        responseLength: content.length,
        preview: content.slice(0, 400)
      }
    });
    return {
      content,
      blocked: false,
      model,
      processingTimeMs
    };
  } catch (err) {
    if (signal?.aborted && !timedOut) {
      logExternalResponse({
        service: 'LLM',
        method: 'POST',
        url: endpoint,
        statusCode: 'ABORTED',
        durationMs: Date.now() - start,
        error: 'Request cancelled by user'
      });
      const abortErr = new Error('Request cancelled by user');
      abortErr.name = 'ClientAbortError';
      abortErr.statusCode = 499;
      throw abortErr;
    }
    if (
      timedOut || err.name === 'TimeoutError' || err.name === 'AbortError') {
      logExternalResponse({
        service: 'LLM',
        method: 'POST',
        url: endpoint,
        statusCode: 'TIMEOUT',
        durationMs: Date.now() - start,
        error: 'AI request timed out'
      });
      throw new Error('AI request timed out');
    }
    throw err;
  } finally {
    clearTimeout(timeoutTimer);
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

module.exports = {
  callInternalLlm
};
