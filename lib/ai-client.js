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
  temperature
}) {
  if (process.env.INTERNAL_LLM_ENABLED !== 'true') {
    throw new Error('AI is disabled');
  }
  const endpoint = buildEndpoint(process.env.INTERNAL_LLM_BASE_URL);
  const model = process.env.INTERNAL_LLM_MODEL;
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
  console.log('\n========= AI REQUEST =========');
  console.log(JSON.stringify(body, null, 2));
  console.log('==============================');
  const start = Date.now();

  try {
    const response =
      await fetch(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Number(process.env.INTERNAL_LLM_TIMEOUT_MS || 60000))
        }
      );

    let data;
    try {
      data = await response.json();
      console.log('\n========= AI RESPONSE =========');
      console.log(JSON.stringify(data, null, 2));
      console.log('===============================');
    } catch {
      throw new Error('Invalid AI response');
    }
    if (!response.ok) {
      throw new Error(`AI HTTP ${response.status}`);
    }
    const choice = data?.choices?.[0];
    if (choice?.finish_reason === 'content_filter') {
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
      throw new Error('Empty AI response');
    }
    return {
      content,
      blocked: false,
      model,
      processingTimeMs: Date.now() - start
    };
  } catch (err) {
    if (
      err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new Error('AI request timed out');
    }
    throw err;
  }
}

module.exports = {
  callInternalLlm
};
