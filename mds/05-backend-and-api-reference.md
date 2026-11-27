# 05 — Backend Architecture & Complete API Reference

## Purpose & Role

Application Knowledge Hub uses a **zero-framework Node.js HTTP server** (`server.js`) paired with modular client and service files under `lib/`. Keeping the backend lightweight ensures fast local startup, transparent debugging, and strict in-memory credential handling.

---

## File-by-File Module Breakdown

| File | Responsibility |
|---|---|
| `server.js` | Main Node.js `http.createServer` router. Serves all 4 HTML pages, holds the in-memory Jira `session` and context summaries, exposes all REST APIs, streams raw binary uploads up to 100 MB, and formats error responses. |
| `lib/ai-client.js` | Connects to your enterprise OpenAI-compatible LLM gateway (`/chat/completions`). Reads `INTERNAL_LLM_*` env vars, handles timeouts (`AbortSignal.timeout`), content-filter guardrails, and timing metrics. |
| `lib/jira-client.js` | Helper wrapper for Jira search queries. |
| `lib/metadata-service.js` | Queries Jira custom fields (`Domain`, `Application`, `Program/Project`) to populate the dynamic dropdowns in `index.html`. |
| `lib/prompts/jira-knowledge-assistant.js` | Builds the system prompt used by `POST /api/ai/chat` so Jira answers remain strictly grounded and formatted for onboarding/QA. |
| `lib/program-project-service.js` | Stores, chunks, and searches full Program/Project Jira issue sets in server memory (`setProgramProjectContext`, `getProgramProjectStatus`, `searchProgramProjectChunks`, `resetProgramProjectContext`). |
| `lib/document-service.js` | Extracts text from `.pdf`, `.docx`, `.txt`, and `.md` buffers (`extractTextFromDocument`), builds chunks (`setDocumentContext`), and performs keyword/relevance search (`searchRelevantChunks`). |
| `lib/bitbucket-client.js` | Bitbucket Data Center REST API 1.0 client (repos, details, default branch, branches, commits, pull requests, paginated file trees, raw file contents) reusing the Jira session or optional `BITBUCKET_TOKEN`. |
| `lib/bitbucket-service.js` | Prioritizes source/config files (`selectFilesForIndexing`), builds searchable repository/code/commit/PR chunks in memory, and scores relevant chunks for codebase Q&A (`searchBitbucketChunks`). |
| `lib/bitbucket-diagram-service.js` | Builds a repository architecture digest from indexed Bitbucket files, generates GitDiagram-style Mermaid + structured node/edge graphs via `callInternalLlm` (with deterministic static fallback), caches diagrams in memory, and serves indexed file previews. |
| `lib/confluence-client.js` | Confluence Data Center REST client (spaces, space pages, page content with `body.view`/`body.storage`, child pages, comments, attachments, labels, CQL search, `_links.next` pagination, HTML-to-plain-text conversion) reusing the Jira session or optional `CONFLUENCE_TOKEN`. |
| `lib/confluence-service.js` | Stores loaded Confluence pages/comments/attachments in memory, builds searchable chunks, and retrieves top-ranked excerpts (`searchConfluenceChunks`). |

---

## Complete REST API Reference (`server.js`)

### Static Pages & Health
| Method | Route | Description |
|---|---|---|
| `GET` | `/` or `/index.html` | Serves the Main Hub & Jira/Program Dashboard |
| `GET` | `/document-hub.html` | Serves the Document Knowledge Base |
| `GET` | `/bitbucket-hub.html` | Serves the Bitbucket Knowledge Base |
| `GET` | `/confluence-hub.html` | Serves the Confluence Knowledge Base |
| `GET` | `/api/health` | Returns `{ ok: true, connected: boolean }` |
| `GET` | `/api/dashboard/summary` | Unified live status across Jira, Program KB, Bitbucket, Confluence, Document, and AI Engine |
| `GET` | `/api/testdns` | Resolves the active Jira hostname via DNS for VPN/network troubleshooting |

### Jira & Program Knowledge APIs
| Method | Route | Auth | Description |
|---|---|---|---|
| `POST` | `/api/connect` | Credentials in body | Validates Jira login (`/rest/api/latest/myself`, fallback `/rest/api/3/myself`) and creates in-memory `session` |
| `GET` | `/api/metadata` | Jira session | Fetches distinct Domain, Application, and Program/Project values from Jira |
| `POST` | `/api/context` | Jira session | Paginated Jira search (`maxResults`: number or `"all"`); builds context text and live analytics (`issueTypeDistribution`, statuses, phases, scenarios) |
| `POST` | `/api/context/reset` | None | Clears in-memory `jiraContextState` |
| `POST` | `/api/ai/chat` | Jira context | Grounded AI Q&A over loaded Jira context with scope check |
| `GET` | `/api/program-project/status` | None | Returns loaded Program KB status |
| `POST` | `/api/program-project/load` | Jira session | Loads all Jira issues for a Program/Project in pages of 500, chunks them, and computes issue-type analytics |
| `POST` | `/api/program-project/search` | Loaded Program KB | Returns top matching chunks for a query |
| `POST` | `/api/program-project/chat` | Loaded Program KB | Grounded AI Q&A over loaded Program/Project issues |
| `GET` | `/api/fields` | Jira session | Lists Jira fields (useful for verifying custom field IDs) |
| `GET` | `/api/domain-options` | Jira session | Lists Jira Domain custom field options |
| `GET` | `/api/project?key=...` | Jira session | Fetches Jira project metadata by key |

### Document Knowledge Base APIs
| Method | Route | Auth | Description |
|---|---|---|---|
| `GET` | `/api/document/status` | None | Returns loaded document metadata (`loaded`, `fileName`, `totalChunks`, `totalCharacters`, `uploadedAt`) |
| `POST` | `/api/document/upload` | None | Accepts raw binary (`application/octet-stream` + `X-File-Name`) or Base64 JSON up to **100 MB**; extracts and indexes text |
| `GET` | `/api/document/debug` | None | Returns extracted chunks array for the UI Chunks Preview panel |
| `POST` | `/api/document/search` | Loaded doc | Returns top relevant document chunks for a question |
| `POST` | `/api/document/chat` | Loaded doc | Grounded AI Q&A over uploaded document excerpts (auto-detects summary questions) |
| `POST` | `/api/document/coverage-analysis` | Loaded doc | Generates structured QA Coverage Analysis report |
| `POST` | `/api/document/reset` | None | Clears uploaded document from server memory |

### Bitbucket Knowledge Base APIs
| Method | Route | Auth | Description |
|---|---|---|---|
| `GET` | `/api/bitbucket/status` | None | Returns active session info, `BITBUCKET_BASE_URL` config status, and loaded repo stats |
| `GET` | `/api/bitbucket/repos` | Jira session | Lists accessible Bitbucket Data Center repositories |
| `GET` | `/api/bitbucket/branches?projectKey=...&repoSlug=...` | Jira session | Lists branches and detects the default branch |
| `POST` | `/api/bitbucket/load` | Jira session | Indexes repo details, branches, commits, PRs, and up to `maxFiles` prioritized source files |
| `POST` | `/api/bitbucket/chat` | Loaded repo | Grounded AI Q&A over top 8 repository chunks |
| `POST` | `/api/bitbucket/diagram` | Loaded repo | Generates (or serves cached) interactive flow diagram (`architecture`, `dataflow`, `dependencies`, `sequence`) from indexed files |
| `GET` | `/api/bitbucket/file-preview?path=...` | Loaded repo | Returns an indexed file's excerpt from server memory for the diagram Component Inspector |
| `POST` | `/api/bitbucket/reset` | None | Clears Bitbucket context and diagram cache from server memory |

### Confluence Knowledge Base APIs
| Method | Route | Auth | Description |
|---|---|---|---|
| `GET` | `/api/confluence/status` | None | Returns active session info, `CONFLUENCE_BASE_URL` config status, and loaded page stats |
| `GET` | `/api/confluence/spaces` | Jira session | Lists accessible Confluence spaces |
| `GET` | `/api/confluence/pages?spaceKey=...&limit=...` | Jira session | Lists current pages in a Confluence space |
| `GET` | `/api/confluence/search?q=...&mode=...&spaceKey=...&limit=...` | Jira session | Runs CQL search (`text`, `title`, `jiraKey`, `recent`, `myPages`) |
| `POST` | `/api/confluence/load` | Jira session | Loads a page (by URL or ID) + optional child pages, comments, attachments, and labels, or batch-loads a space |
| `POST` | `/api/confluence/chat` | Loaded pages | Grounded AI Q&A over top 8 Confluence chunks |
| `POST` | `/api/confluence/reset` | None | Clears Confluence context from server memory |

---

## Environment Variables (`.env`)

| Variable | Required | Description |
|---|---|---|
| `PORT` | No (default `8080`) | Local HTTP server port |
| `INTERNAL_LLM_ENABLED` | Yes (`true`) | Enables AI chat endpoints |
| `INTERNAL_LLM_BASE_URL` | Yes | Base URL of your OpenAI-compatible LLM gateway |
| `INTERNAL_LLM_MODEL` | Yes | Model identifier (e.g., `llama4`) |
| `INTERNAL_LLM_API_KEY` | Yes | API key for the LLM gateway |
| `INTERNAL_LLM_AUTH_HEADER` | No (default `Authorization`) | Custom auth header name if required by gateway |
| `INTERNAL_LLM_AUTH_SCHEME` | No | Auth scheme prefix (e.g., `Bearer`) |
| `INTERNAL_LLM_TEMPERATURE` | No (default `0.01`) | Sampling temperature |
| `INTERNAL_LLM_TIMEOUT_MS` | No (default `60000`) | Request timeout in milliseconds |
| `BITBUCKET_BASE_URL` | For Bitbucket Hub | Base URL of Bitbucket Data Center |
| `BITBUCKET_TOKEN` | Optional | Separate Bitbucket PAT override (falls back to Jira session if omitted) |
| `CONFLUENCE_BASE_URL` | For Confluence Hub | Base URL of Confluence Data Center |
| `CONFLUENCE_TOKEN` | Optional | Separate Confluence PAT override (falls back to Jira session if omitted) |

---

## Security & Privacy Design

- **Zero Disk Persistence for Secrets:** Jira credentials entered in the UI live strictly in the Node process variable `session` and disappear immediately when the server stops or restarts.
- **No-Cache API Responses:** All JSON API responses send `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- **Safe Body Size Enforcement:** `readRawBody(req, maxBytes)` caps normal JSON endpoints at `25 MB` and document binary uploads at `100 MB`, cleanly returning HTTP `413` if exceeded.
- **`.env` Gitignored:** `.env` is excluded via `.gitignore` so enterprise URLs and API keys are never pushed to version control.
