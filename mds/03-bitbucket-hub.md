# 03 — Bitbucket Knowledge Base (`bitbucket-hub.html`)

## Purpose & Role

`bitbucket-hub.html` (served at `http://localhost:8080/bitbucket-hub.html`) brings **codebase intelligence** into Application Knowledge Hub. Instead of manually cloning repositories or digging through dozens of files and PRs, engineers and QA testers can load any accessible **Bitbucket Data Center** repository directly through its REST API, inspect its structure, branches, recent commits, and pull requests, and ask grounded AI questions about architecture, business logic, and recent changes.

---

## Authentication & Configuration

- **Shared Jira Session:** Reuses your active Jira login session (`session` in `server.js`) automatically — **no second login screen** is required.
- **Environment Configuration (`.env`):**
  - `BITBUCKET_BASE_URL=https://bitbucket.your-company.com` *(required)*
  - `BITBUCKET_TOKEN=<personal-access-token>` *(optional — only needed if your Bitbucket Data Center requires a separate Bearer PAT instead of your Jira credentials)*

---

## Page Sections & Features

### 1. Top Bar & Session Status
- Displays live connection pill indicating whether the Jira session is active and whether `BITBUCKET_BASE_URL` is configured.
- Quick navigation buttons to **Confluence Hub**, **Document Hub**, and **← Jira Hub**.

### 2. Repository Loader Panel (Left Top)
- **Load Repositories (`GET /api/bitbucket/repos`):** Fetches accessible repositories across your Bitbucket Data Center projects (paginated up to 100 repos) and populates the dropdown with `PROJECT / repo-slug`.
- **Branch Selector (`GET /api/bitbucket/branches`):** Automatically queries the selected repository's branches and pre-selects the default branch (`main`, `master`, `develop`, etc.).
- **Max Files to Index:** Lets you control how many source/config/doc files are downloaded and chunked (default `30`, configurable up to `80`).
- **Load Repository (`POST /api/bitbucket/load`):** Indexes repository metadata, branches, recent commits, pull requests, and prioritized source files into memory.
- **Reset Context (`POST /api/bitbucket/reset`):** Clears the loaded Bitbucket repository context from server memory.

### 3. Live Repository Stats & Insights Panel (Left Bottom)
- **Stats Grid:** Displays counts of **Indexed Files**, **Chunks**, **Branches**, **Commits**, and **Pull Requests**.
- **Interactive Insights Tabs:**
  - **Files:** Lists every indexed file path and character count (with search filtering).
  - **Branches:** Lists branches and highlights the default branch.
  - **Commits:** Lists recent commit IDs, authors, dates, and messages.
  - **Pull Requests:** Lists open, merged, and declined pull requests with source → target branches and authors.

### 4. Codebase Knowledge Assistant (Right Panel)
- **Grounded Codebase Q&A (`POST /api/bitbucket/chat`):** Retrieves the top 8 most relevant chunks across repository overview, files, branches, commits, and PRs, and prompts the internal LLM at `temperature: 0`.
- **Strict Grounding Rules:** The assistant cites exact file paths, commit IDs, branch names, and PR numbers from the indexed excerpts and refuses to invent code that is not present.
- **Starter Prompts & Citations:** One-click prompts for summarizing repository architecture, listing main modules/entry points, reviewing recent commits, and summarizing PRs — each answer includes numbered source previews and a **Copy** button.

### 5. Interactive Flow Diagram Studio (`bitbucket-diagram.html` + `bitbucket-diagram.js`)
- Once a repository is loaded, the **🔀 View Flow Diagram** button appears in `bitbucket-hub.html` and opens `/bitbucket-diagram.html`.
- Generates a **GitDiagram-style interactive architecture flowchart** strictly from the already-indexed in-memory repository files (zero extra Bitbucket API calls).
- Supports **4 diagram modes** (`Architecture Flowchart`, `Request & Data Flow`, `Module Dependencies`, `Sequence Diagram`), custom focus instructions, pan/zoom/fit canvas controls, clickable component inspection with file previews, Mermaid code copy, and **SVG / PNG export**.
- Includes an automatic **Built-in Interactive SVG Renderer** fallback so diagrams render cleanly even if Mermaid CDN access is blocked behind a corporate firewall.

---

## How Smart File Selection & Chunking Works

When loading a repository (`lib/bitbucket-service.js`), the backend avoids wasting context on lockfiles, binaries, or build artifacts:

1. **Excludes non-code / noisy paths:** Skips `node_modules/`, `dist/`, `build/`, `.git/`, lockfiles, compiled binaries, archives, images, and fonts.
2. **Prioritizes high-signal files first:** Ranks `README.md`, `package.json`, `pom.xml`, `build.gradle`, `Dockerfile`, CI configs, and entry-point source files ahead of deeply nested utility files.
3. **Bounds per-file size:** Truncates individual files at `40,000` characters (`[FILE TRUNCATED]`) so one huge generated file cannot starve the rest of the repository.
4. **Builds structured searchable chunks:**
   - Repository overview & directory tree chunk
   - Branches summary chunk
   - Recent commits chunk
   - Pull requests chunk
   - Chunked source code excerpts labeled with exact file paths

---

## End-to-End Request Flow

```mermaid
sequenceDiagram
  participant U as bitbucket-hub.html
  participant S as server.js
  participant C as lib/bitbucket-client.js
  participant B as Bitbucket Data Center
  participant L as Internal LLM

  U->>S: GET /api/bitbucket/repos
  S->>C: listRepositories(session)
  C->>B: GET /rest/api/1.0/repos
  B-->>U: Accessible repositories list

  U->>S: GET /api/bitbucket/branches?projectKey=...&repoSlug=...
  S->>C: listBranches() + getDefaultBranch()
  C->>B: GET /branches + /branches/default
  B-->>U: Branches + detected default branch

  U->>S: POST /api/bitbucket/load (projectKey, repoSlug, branch, maxFiles)
  S->>C: details + branches + commits + PRs + file tree + raw files
  C->>B: Bitbucket REST API 1.0 calls
  S-->>U: Indexed stats (files, chunks, commits, PRs)

  U->>S: POST /api/bitbucket/chat (question)
  S->>S: searchBitbucketChunks(question, 8)
  S->>L: System prompt + top 8 repository excerpts + question
  L-->>U: Grounded answer + exact file/PR/commit citations
```
