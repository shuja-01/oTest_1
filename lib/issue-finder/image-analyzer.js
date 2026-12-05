'use strict';

const { callInternalLlm } = require('../ai-client');
const { logWarn } = require('../logger');
const { buildImageAnalysisMessages } = require('../prompts/issue-finder-prompts');
const { uniqueOrdered, buildFallbackQueryPlan } = require('./lexical-scorer');

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

function parseJsonObject(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Could not parse JSON from AI response');
  }
}

function validateImageDataUrl(imageDataUrl) {
  const raw = String(imageDataUrl || '').trim();
  const match = raw.match(DATA_URL_RE);
  if (!match) {
    const err = new Error('Invalid image format. Please upload a PNG, JPG, WEBP, or GIF image.');
    err.statusCode = 400;
    throw err;
  }
  const base64Clean = match[2].replace(/\s+/g, '');
  const approxBytes = Math.floor((base64Clean.length * 3) / 4);
  if (approxBytes > MAX_IMAGE_BYTES) {
    const err = new Error('Image is too large (max 6 MB). Please upload a smaller screenshot.');
    err.statusCode = 413;
    throw err;
  }
  return `data:${match[1].toLowerCase()};base64,${base64Clean}`;
}

async function analyzeIssueImage({ imageDataUrl, imageName, userHint, scope, signal }) {
  const normalizedDataUrl = validateImageDataUrl(imageDataUrl);

  if (process.env.INTERNAL_LLM_ENABLED !== 'true') {
    const err = new Error('Image search requires the internal AI engine (INTERNAL_LLM_ENABLED=true) to read screenshots without external tools.');
    err.statusCode = 400;
    throw err;
  }

  const visionModel = (process.env.INTERNAL_LLM_VISION_MODEL || process.env.INTERNAL_LLM_MODEL || '').trim();
  let llm;
  try {
    llm = await callInternalLlm({
      messages: buildImageAnalysisMessages(normalizedDataUrl, userHint, scope),
      temperature: 0.05,
      signal,
      model: visionModel
    });
  } catch (err) {
    if (err.name === 'ClientAbortError') throw err;
    logWarn('ISSUE-FINDER-IMG', `Image analysis failed on model "${visionModel}": ${err.message}`);
    const friendly = /400|422|vision|image|multimodal|content/i.test(err.message || '')
      ? `Your configured AI model (${visionModel || 'default'}) rejected the image input (it may be text-only). Configure a vision-capable model in INTERNAL_LLM_VISION_MODEL or describe the screenshot text manually.`
      : `Could not analyze image with internal AI: ${err.message}`;
    const wrapped = new Error(friendly);
    wrapped.statusCode = 422;
    throw wrapped;
  }

  if (llm.blocked || !llm.content) {
    const err = new Error('The internal AI guardrail blocked image analysis for this screenshot. Please describe the issue in text instead.');
    err.statusCode = 422;
    throw err;
  }

  let parsed = {};
  try {
    parsed = parseJsonObject(llm.content);
  } catch {
    parsed = { issueSummary: String(llm.content).trim().slice(0, 320) };
  }

  const issueSummary = String(parsed.issueSummary || '').trim().slice(0, 420);
  const extractedText = String(parsed.extractedText || '').trim().slice(0, 500);
  const screenOrModule = String(parsed.screenOrModule || '').trim().slice(0, 140);

  const combinedText = [userHint, issueSummary, extractedText].filter(Boolean).join(' ').trim();
  const fallback = buildFallbackQueryPlan(combinedText);

  return {
    fileName: String(imageName || 'uploaded-image').slice(0, 120),
    model: llm.model || visionModel,
    issueSummary: issueSummary || fallback.interpretedQuery,
    extractedText,
    screenOrModule,
    coreKeywords: uniqueOrdered([...(Array.isArray(parsed.coreKeywords) ? parsed.coreKeywords : []), ...fallback.coreKeywords]).slice(0, 8),
    synonyms: uniqueOrdered(Array.isArray(parsed.synonyms) ? parsed.synonyms : []).slice(0, 8),
    phrases: uniqueOrdered([...(Array.isArray(parsed.phrases) ? parsed.phrases : []), ...fallback.phrases]).slice(0, 4),
    effectiveQuery: combinedText.slice(0, 1200)
  };
}

module.exports = {
  parseJsonObject,
  analyzeIssueImage
};
