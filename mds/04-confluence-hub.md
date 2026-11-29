# 04 - Confluence Knowledge Base (`confluence-hub.html`)

## Purpose & Role

`confluence-hub.html` (served at `http://localhost:8080/confluence-hub.html`) integrates **Confluence Data Center** documentation directly into Application Knowledge Hub. Teams can load specific Confluence pages (along with their child pages, comments, labels, and attachment metadata), browse spaces, or search via CQL (including searching by Jira issue key), and then ask grounded AI questions with page and version citations.

---

## Authentication & Configuration

- **Shared Jira Session:** Automatically reuses your active Jira login session (`session` in `server.js`) - no separate Confluence login form is required.
- **Environment Configuration (`.env`):**
  - `CONFLUENCE_BASE_URL=https://confluence.your-company.com` *(required, without trailing `/rest/api`)*
  - `CONFLUENCE_TOKEN=<personal-access-token>` *(optional - only needed if your Confluence instance requires a separate Bearer PAT instead of your Jira credentials)*

---

## Page Sections & Features

### 1. Top Bar & Session Status
- Live status pill showing active Jira session username and whether `CONFLUENCE_BASE_URL` is configured.
- Quick navigation buttons to **Bitbucket Hub**, **Document Hub**, and **← Jira Hub**.

### 2. Three Confluence Loading Modes (Left Top)

#### Mode A - Page URL / ID
- Paste either a **full Confluence page URL** (supports both `/pages/<pageId>/...` and `?pageId=<pageId>`) or a raw **numeric Page ID**.
- **Configurable Options:**
  - **Include child pages:** Automatically fetches direct child pages of the root page up to the selected max page cap (`1`–`30`).
  - **Include comments:** Fetches page comments (`/child/comment`) and indexes them alongside page content.
  - **Include attachments metadata:** Fetches attachment lists (`/child/attachment`) - filename, media type, size, version, and comment - so the AI knows which files are attached to each page.
  - **Max Pages:** Controls how many pages are loaded in one batch (`5`, `10`, `20`, `30`).

#### Mode B - Browse Space
- **Load Spaces (`GET /api/confluence/spaces`):** Fetches accessible Confluence spaces (`/rest/api/space`) and populates the dropdown.
- **Manual Space Key Input:** Allows typing an exact space key directly *(note: space keys in Confluence Data Center can be case-sensitive)*.
- **List Pages (`GET /api/confluence/pages`):** Lists current pages in the selected space with version numbers and quick **Load** buttons for individual pages, plus a **Load Space Pages** button to batch-index multiple pages from the space.

#### Mode C - Search (CQL)
Supports five built-in Confluence Query Language (CQL) search modes via `GET /api/confluence/search`:
1. **Text Search:** Full-text search (`type=page AND text ~ "<query>"`) optionally scoped to a space.
2. **Title Search:** Matches pages whose title contains a phrase (`type=page AND title ~ "<query>"`).
3. **Jira Issue Key:** Finds Confluence pages mentioning a specific Jira key (e.g., `PROJ-123` → `type=page AND text ~ "PROJ-123"`).
4. **Recent in Space:** Lists the most recently modified pages in a space (`ORDER BY lastmodified DESC`).
5. **Modified by Me:** Finds pages contributed to by the currently authenticated user (`contributor=currentUser() ORDER BY lastmodified DESC`).

Displays the exact executed CQL query and lets you click **Load** on any search result to index it for AI Q&A.

---

### 3. Live Stats & Loaded Insights Panel (Left Bottom)
- **4 Stat Boxes:** **Pages**, **Chunks**, **Attachments**, and **Comments**.
- **3 Interactive Tabs:**
  - **Pages:** Displays each loaded page's title, space key, version, labels, character count, and an external link icon to open the page in Confluence.
  - **Attachments:** Lists attachments per page with media type and file size.
  - **Comments:** Displays author, timestamp, and plain-text preview of loaded page comments.

### 4. Confluence Knowledge Assistant (Right Panel)
- **Grounded Documentation Q&A (`POST /api/confluence/chat`):** Searches indexed Confluence chunks (`searchConfluenceChunks(question, 8)`) and queries the internal LLM at `temperature: 0`.
- **Starter Prompts:** Pre-built prompts to summarize loaded pages, extract action items/owners/decisions, find referenced Jira tickets, and summarize comments/attachments.
- **Citations & Copy:** Every answer cites the exact Confluence page titles/versions used, with preview snippets and a **Copy** button.
- **Dashboard Sync:** Loaded Confluence pages automatically appear in `index.html` under **Knowledge Readiness**, **Application Snapshot**, **Connected Knowledge** (filterable by `Confluence`), and the unified **Knowledge Source → Confluence Pages** chat selector.

---

## How Content Extraction & Pagination Work

`lib/confluence-client.js` handles the nuances of Confluence Data Center REST APIs:
1. **Page ID Extraction:** Automatically parses numeric page IDs from `/pages/<id>/...`, `?pageId=<id>`, or plain digits.
2. **Rich HTML to Plain Text (`htmlToPlainText`):** Reads `body.view` (with fallback to `body.storage`), strips `<script>`/`<style>` noise, preserves headings, paragraphs, list bullets, and table cell separators (`|`), and decodes HTML entities cleanly.
3. **Pagination (`_links.next`):** Automatically follows Confluence Data Center `_links.next` relative paths across multi-page space/search results.
4. **Resilient Error Handling:** Detects and translates HTTP `400` (invalid CQL/expand), `401` (unauthorized), `403` (forbidden), `404` (page/space not found or case-sensitive space key), `429` (rate limit), and HTML SSO login redirects into clear user-facing messages.

---

## End-to-End Request Flow

```mermaid
sequenceDiagram
  participant U as confluence-hub.html
  participant S as server.js
  participant C as lib/confluence-client.js
  participant CF as Confluence Data Center
  participant L as Internal LLM

  U->>S: GET /api/confluence/search?mode=jiraKey&q=PROJ-123
  S->>C: searchPages(cql)
  C->>CF: GET /rest/api/content/search?cql=...&expand=space,version
  CF-->>U: Matching pages + executed CQL

  U->>S: POST /api/confluence/load (pageId / spaceKey, options)
  S->>C: getPageById + getChildPages + getPageLabels + getPageComments + getPageAttachments
  C->>CF: Confluence REST API calls (body.view, body.storage, child/*)
  S->>S: htmlToPlainText() + setConfluenceContext() (chunking in memory)
  S-->>U: Loaded pages, chunks, comments, attachments

  U->>S: POST /api/confluence/chat (question)
  S->>S: searchConfluenceChunks(question, 8)
  S->>L: System prompt + top 8 Confluence excerpts + question
  L-->>U: Grounded markdown answer + page citations
```
