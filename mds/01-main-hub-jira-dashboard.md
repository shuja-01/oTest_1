# 01 - Main Hub & Jira / Program Dashboard (`index.html`)

## Purpose & Role

`index.html` (served at `http://localhost:8080/`) is the **central command center** of Application Knowledge Hub. It performs three main jobs:

1. **Single Sign-In Session:** Connects to Jira once and stores credentials in server memory only (`session`), which is automatically reused by **Program KB**, **Bitbucket Hub**, and **Confluence Hub**.
2. **Live Jira & Program Analytics:** Pulls Jira work items (Test Cases, Defects, Bugs, User Stories / UST, Epics, Tasks) and visualizes real-time ticket-type breakdowns, statuses, test phases, and scenarios.
3. **Unified Multi-Source AI Chat:** Lets you switch the Knowledge Assistant between **Jira Context**, **Program Knowledge**, **Bitbucket Repository**, **Confluence Pages**, and **Uploaded Document** without leaving the main dashboard.

---

## Page Sections & Features

### 1. Top Header & Left Sidebar
- **User Profile Badge:** Displays your Jira display name and generated initials once connected.
- **Current Domain Selector (`#domainSelector`):** Dropdown populated dynamically from Jira metadata (`/api/metadata`). Switching domains updates workspace headers and context selectors.
- **Workspace Navigation:** Smooth-scrolls to **Knowledge Assistant**, **Live Metrics**, **Application Snapshot**, and **Knowledge Sources**.
- **Knowledge Hubs Links:** One-click navigation to:
  - **Document Processing** (`/document-hub.html`)
  - **Bitbucket Knowledge Base** (`/bitbucket-hub.html`)
  - **Confluence Knowledge Base** (`/confluence-hub.html`)
- **AI Engine Status Card:** Shows whether the internal LLM is active (`● Active` / `● Disabled`), which model is configured, and the latest response time in milliseconds.
- **Knowledge Readiness Meter (`0%`–`100%`):** Dynamically calculates how ready your workspace is based on active sources:
  - Jira session connected (`+15%`)
  - Jira context loaded (`+25%`)
  - Program KB loaded (`+20%`)
  - Bitbucket repository indexed (`+15%`)
  - Confluence pages loaded (`+15%`)
  - Document uploaded (`+10%`)
  - Individual green indicator chips (`Jira`, `Program`, `Bitbucket`, `Confluence`, `Document`) light up as each source becomes active.

---

### 2. Jira Connection & Application Context Panel
- **Configure Jira (`#toggleConfig`):** Expandable login form accepting:
  - Jira Base URL
  - Login ID / Username
  - Password or API Token (cleared from the input immediately after login; never saved to disk)
  - Authentication Type: **Basic (Data Center)**, **PAT / Bearer token**, or **Cloud email + API token**
- **Context Selectors:**
  - **Domain**, **Application**, and **Program / Project** dropdowns loaded dynamically from Jira custom fields (`customfield_10130`, `customfield_11002` + `customfield_11708`, `customfield_15309`).
  - **Issue-Type-Aware Custom Field Mapping (`lib/jira-field-mapping.js`):**
    - **Zephyr Test Cases:** `customfield_11002` (`Application`), `customfield_10130` (`Domain`), `customfield_10949` (`Test Phase`), `customfield_10136` (`Country`), `customfield_15309` (`Program/Project`), `customfield_18601` (`Test Case ID`), `customfield_18602`–`customfield_18616` (`OS Type`, `Test Platform`, `Browser`, `Scenario ID/Description`, `Sub-Scenario ID/Description`, `Positive/Negative`, `Test Execution Type`, `FS Set/Reference`, `Automation Reference/Status/Tool`, `Test Complexity`), `customfield_10948` (`Test Type`).
    - **Jira Defects:** `customfield_11708` (`Applications` / `Application`), `customfield_10915` (`Defect Severity`), `customfield_10136` (`Country`), `customfield_18930` (`Test Environment`), `customfield_10949` + dynamic `"Test Phase"` lookup (`Test Phase`), `customfield_10931` (`Platform`).
  - **JQL Filter (`#contextJql`):** Defaults to `issuetype = "Test Cases" AND assignee = "<username>"`. When you select a **Program / Project**, the default `issuetype = "Test Cases"` filter clears automatically so you load **all Jira ticket types** (Test Cases, Defects, UST/Stories, Tasks, etc.).
  - **Max Issues (`#maxIssues`):** Choose `25`, `50`, `100`, `200`, `500`, `1000`, or **All issues** (which paginates through Jira in batches of `500` until every matching issue is loaded).
- **Two Loading Actions:**
  - **Get context (`POST /api/context`):** Loads Jira work items matching your selected Domain, Application, Program/Project, JQL, and Max Issues limit into `jiraContextState`. Builds structured context + live analytics.
  - **Load Program KB (`POST /api/program-project/load`):** Paginates through **all** Jira issues for the selected `Program/Project`, chunks them inside `lib/program-project-service.js` for semantic/keyword retrieval, and computes full issue-type analytics.

---

### 3. Live Metrics Cards
Four clickable summary cards synchronized via `GET /api/dashboard/summary`:
1. **Jira work items:** Displays total loaded issues and a live breakdown subtitle (e.g., `Test Cases: 40 • Defect: 8 • Story: 2`). Clicking focuses Jira analytics and switches chat to **Jira Context**.
2. **Program knowledge:** Displays total issues loaded for the selected Program/Project with its issue-type summary. Clicking switches analytics and chat to **Program Knowledge**.
3. **Bitbucket files:** Displays indexed file count, repository slug, and branch. Clicking opens **Bitbucket Hub**.
4. **Document chunks:** Displays total indexed chunks and uploaded filename. Clicking opens **Document Hub**.

---

### 4. Live Jira Ticket Breakdown (Analytics Strip)
Appears automatically after loading **Get context** or **Load Program KB**:
- **Prominent Issue-Type Cards (`#issueTypeCardsRow`):** Color-coded cards for every loaded Jira ticket type (e.g., Test Cases, Defects/Bugs, Stories/UST, Epics, Tasks) showing exact counts and percentages. **Clicking any card** automatically asks the AI to summarize all loaded tickets of that type.
- **Instant Zero-API Domain & Application Filter (`#programFilterBar`):** When Program KB is loaded, filter all ticket-type cards, distribution charts, scenarios, and Program KB AI chat by **Domain** and/or **Application** purely in server memory (`GET /api/program-project/analytics`) - zero extra Jira API calls and zero rate-limit risk.
- **Application Health Comparison Table (`#appHealthSection`):** Side-by-side table comparing every Application across the loaded issues (`Application`, `Domain`, `Total`, `Test Cases`, `Defects (Open)`, `Stories / UST`, color-coded `Defect %`, and a one-click `✦ Ask AI` button). Clicking any row immediately filters the Program KB analytics to that Application.
- **Distribution Bars:** Visual progress bars for **All Issue Types**, **Status Distribution**, and **Test Phases**.
- **Defect Analysis Breakdown (`#defectAnalyticsSection`):** Automatically appears whenever Defects are present in the loaded/filtered scope, displaying **Defect Severity** (`customfield_10915`), **Test Environment** (`customfield_18930`), **Defect Test Phase**, and **Platform & Country** (`customfield_10931` / `customfield_10136`) distributions.
- **Interactive Scenario Chips:** Click any extracted scenario tag to immediately ask the AI to explain coverage for that scenario.

---

### 5. Unified Knowledge Assistant Chat
- **Knowledge Source Selector (`#knowledgeSource`):** Switch between:
  - **✦ All Loaded Sources (Unified)** → queries **all currently loaded sources simultaneously** via `POST /api/unified/chat`, with a live toggle bar (`#unifiedSourcesBar`) to include/exclude individual hubs per question and cross-source citations.
  - **Jira Context** → calls `POST /api/ai/chat`
  - **Program Knowledge** → verifies `/api/program-project/status` and calls `POST /api/program-project/chat`
  - **Bitbucket Repository** → verifies `/api/bitbucket/status` and calls `POST /api/bitbucket/chat`
  - **Confluence Pages** → verifies `/api/confluence/status` and calls `POST /api/confluence/chat`
  - **Uploaded Document** → verifies `/api/document/status` and calls `POST /api/document/chat`
- **Dynamic Starter Prompts:** Starter prompt pills change automatically depending on the selected Knowledge Source and active application/repo/page.
- **Markdown Rendering, Citations & Copy:** Renders headings, bold text, inline code, bullet lists, numbered source citations, timestamps, and a one-click **Copy** button on every AI response.
- **Clear Chat vs Reset Context:**
  - **Clear chat** clears only the UI message history while keeping loaded server context intact.
  - **Reset context** calls `POST /api/context/reset` to clear the server-side Jira context and resets UI counters.

---

### 6. Application Snapshot & Connected Knowledge Panel (Right Column)
- **Application Snapshot:** Shows active Domain, Application, Program/Project, loaded Jira count vs total matching, and live summary pills (issue types, statuses, components, labels, plus Program/Bitbucket/Confluence/Document counts).
- **Connected Knowledge List:** Unified searchable, filterable list (`All`, `Jira`, `Program`, `Bitbucket`, `Confluence`, `Document`) of every loaded item across all hubs. Clicking a Jira or Program item triggers an AI question; clicking a Bitbucket, Confluence, or Document item navigates directly to its hub.
- **Workspace Health Banner:** Shows how many knowledge sources are active and the last sync timestamp.

---

## How It Works Under the Hood

```mermaid
sequenceDiagram
  participant U as User (index.html)
  participant S as server.js
  participant J as Jira REST API
  participant L as Internal LLM

  U->>S: POST /api/connect (baseUrl, username, secret, authType)
  S->>J: GET /rest/api/latest/myself (fallback /rest/api/3/myself)
  J-->>S: User profile (username, displayName)
  S-->>U: { connected: true, username, displayName }

  U->>S: GET /api/metadata
  S->>J: Query Jira custom field options (Domain, App, Program)
  S-->>U: Dropdown metadata lists

  U->>S: POST /api/context (domain, app, program, jql, maxResults)
  loop Paginated fetch (up to 500/page until target or total)
    S->>J: GET /rest/api/latest/search?jql=...&startAt=...&maxResults=...
    J-->>S: Issues page + total
  end
  S-->>U: Context text + buildJiraAnalytics(issues) + issue list

  U->>S: POST /api/ai/chat (prompt, jiraContext)
  S->>L: System prompt + bounded Jira context + question
  L-->>S: Grounded markdown answer
  S-->>U: { content, model, processingTimeMs }
```
