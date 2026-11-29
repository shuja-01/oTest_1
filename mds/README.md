# Application Knowledge Hub - Documentation

Welcome to the documentation for **Application Knowledge Hub**, a local AI-assisted engineering & QA onboarding platform that unifies **Jira**, **Program/Project Knowledge**, **Documents**, **Bitbucket Data Center**, and **Confluence Data Center** into a single grounded workspace.

---

## What Problem Does This Project Solve?

Engineering and QA teams constantly switch between Jira tickets, Word/PDF test reports, Bitbucket code repositories, and Confluence design pages to understand an application. **Application Knowledge Hub** connects to all of those sources in one local session, indexes the relevant context in server memory, and lets you ask grounded AI questions with source citations - without storing credentials on disk.

---

## System Architecture

```mermaid
flowchart LR
  subgraph UI["Frontend Pages (Standalone HTML/JS)"]
    IDX["index.html\nMain Hub + Jira & Program KB"]
    DOC["document-hub.html\nDocument Knowledge Base"]
    BB["bitbucket-hub.html\nBitbucket Knowledge Base"]
    CONF["confluence-hub.html\nConfluence Knowledge Base"]
  end

  subgraph SRV["Node.js Local Server (server.js)"]
    SESS["In-Memory Session\n(Shared across Jira, Bitbucket, Confluence)"]
    JSVC["Jira & Metadata Services"]
    DSVC["Document Service\n(Extraction & Chunking)"]
    BSVC["Bitbucket Client & Service"]
    CSVC["Confluence Client & Service"]
    LLM["AI Client (lib/ai-client.js)"]
  end

  subgraph EXT["External / Enterprise Systems"]
    JIRA["Jira Data Center / Cloud"]
    BBEXT["Bitbucket Data Center"]
    CONFEXT["Confluence Data Center"]
    AI["Internal LLM Gateway\n(/chat/completions)"]
  end

  IDX --> SESS
  DOC --> DSVC
  BB --> BSVC
  CONF --> CSVC

  SESS --> JSVC --> JIRA
  SESS --> BSVC --> BBEXT
  SESS --> CSVC --> CONFEXT
  JSVC & DSVC & BSVC & CSVC --> LLM --> AI
```

---

## Documentation Index

| Guide | Covers | Primary Files |
|---|---|---|
| [01 - Main Hub & Jira / Program Dashboard](./01-main-hub-jira-dashboard.md) | Jira login, Domain/Application/Program selection, JQL & full pagination, Live Jira Ticket Breakdown, Knowledge Readiness, Application Snapshot, Unified AI Chat | `index.html`, `lib/jira-client.js`, `lib/metadata-service.js`, `lib/program-project-service.js` |
| [02 - Document Knowledge Base](./02-document-hub.md) | Uploading `.pdf`, `.docx`, `.txt`, `.md` files (up to 100 MB raw binary), text extraction & chunking, chunk preview search, Coverage Analysis, grounded Q&A | `document-hub.html`, `lib/document-service.js` |
| [03 - Bitbucket Knowledge Base](./03-bitbucket-hub.md) | Reusing Jira session for Bitbucket Data Center, repository/branch discovery, smart file indexing, commits/PRs insights, codebase Q&A | `bitbucket-hub.html`, `lib/bitbucket-client.js`, `lib/bitbucket-service.js` |
| [04 - Confluence Knowledge Base](./04-confluence-hub.md) | Reusing Jira session for Confluence Data Center, Page URL/ID loading (with child pages, comments, attachments), Space browsing, CQL & Jira-key search, documentation Q&A | `confluence-hub.html`, `lib/confluence-client.js`, `lib/confluence-service.js` |
| [05 - Backend & API Reference](./05-backend-and-api-reference.md) | Every backend module in `lib/`, complete REST API reference for `server.js`, authentication/security model, and `.env` configuration | `server.js`, `lib/*`, `.env.example` |

---

## Quick Start Overview

1. Copy `.env.example` to `.env` and fill in your local values:
   - `INTERNAL_LLM_ENABLED=true`, `INTERNAL_LLM_BASE_URL`, `INTERNAL_LLM_MODEL`, `INTERNAL_LLM_API_KEY`
   - `BITBUCKET_BASE_URL=https://bitbucket.your-company.com` *(optional `BITBUCKET_TOKEN` if separate PAT is required)*
   - `CONFLUENCE_BASE_URL=https://confluence.your-company.com` *(optional `CONFLUENCE_TOKEN` if separate PAT is required)*
2. Install dependencies (`npm install`) and start the local server (`npm run dev`).
3. Open `http://localhost:8080`, connect to Jira once, and navigate seamlessly across all four hubs.
