# 02 — Document Knowledge Base (`document-hub.html`)

## Purpose & Role

`document-hub.html` (served at `http://localhost:8080/document-hub.html`) is a dedicated **document intelligence workspace**. It lets teams upload large specifications, PRDs, test summary reports, runbooks, or architecture documents — without needing a Jira login — extract their text, inspect the indexed chunks, run one-click QA coverage reviews, and ask grounded questions with excerpt citations.

---

## Supported Formats & Limits

| Format | Extension | Extraction Method |
|---|---|---|
| Adobe PDF | `.pdf` | `pdf-parse` text extraction |
| Microsoft Word | `.docx` | `mammoth` raw text extraction (extracts text & tables cleanly; embedded images are skipped safely) |
| Plain Text | `.txt` | UTF-8 text decoding |
| Markdown | `.md` | UTF-8 text decoding |

- **Max Upload Size:** Up to **100 MB** via raw binary streaming (`application/octet-stream`), avoiding Base64 size bloat and browser UI freezes on large multi-page reports.
- **Storage Model:** Extracted text and chunks live **in server memory only** for the active local session.

---

## Page Sections & Features

### 1. Top Navigation Bar
- **Live Document Status Pill:** Displays a green indicator dot and the currently loaded filename (truncated cleanly with ellipsis for long names; hover to see the full filename).
- **Hub Switchers:** Quick links to **Confluence Hub**, **Bitbucket Hub**, and **← Jira Hub**.

### 2. Upload Document Card (Left Top)
- **Drag-and-Drop / Click-to-Browse Dropzone:** Supports dragging files directly from Explorer or clicking to open the file picker.
- **Selected File Preview:** Displays the selected filename and human-readable file size (`KB` / `MB`) before uploading.
- **Upload & Index Document:** Streams the raw file to `POST /api/document/upload`, extracts text, splits it into searchable chunks, and updates all status cards automatically.
- **Coverage Analysis (`POST /api/document/coverage-analysis`):** One-click QA analysis that asks the LLM to evaluate the loaded document and return a structured report with:
  - **Document Purpose**
  - **Key Areas Covered**
  - **Important Information Identified**
  - **Potential Gaps or Missing Information**
- **New Context (`POST /api/document/reset`):** Clears the loaded document from server memory and resets chat and stats.

### 3. Document Status & Stats Card (Left Middle)
- Shows green confirmation box with the full wrapped filename and upload timestamp.
- **3 Live Stat Boxes:**
  - **Format** (e.g., `DOCX`, `PDF`, `MD`, `TXT`)
  - **Chunks** (number of indexed text chunks)
  - **Characters** (total extracted character count)

### 4. Extracted Chunks Preview Card (Left Bottom)
- Fetches all indexed chunks via `GET /api/document/debug`.
- Includes a real-time **Filter extracted document chunks...** search box so you can verify exactly what text was extracted from your document before asking the AI.

### 5. Knowledge Assistant Chat (Right Sticky Panel)
- **Sticky Layout:** Stays framed in view while scrolling through chunks on the left.
- **Smart Summary Detection:** Questions like *"What is this document about?"*, *"Summarize this document"*, or *"Give me an overview"* automatically send the opening overview chunks, while specific questions run relevance search (`searchRelevantChunks`) across all chunks.
- **Starter Prompt Pills:** One-click prompts for overview, key requirements, validations/rules, and gap identification.
- **Source Citations & Copy:** Every answer lists the exact `Source N` chunk previews used to produce it, plus a **Copy** / **Copy report** button.
- **Clear Chat:** Clears conversation bubbles without unloading the document.

---

## How It Works Under the Hood

```mermaid
flowchart TD
  A["User selects/drops file in document-hub.html"] --> B["POST /api/document/upload\n(Content-Type: application/octet-stream\nHeader: X-File-Name)"]
  B --> C["server.js readRawBody(req, 100 MB)\nReturns HTTP 413 if exceeded"]
  C --> D["lib/document-service.js\nextractTextFromDocument()\n(pdf-parse / mammoth / utf8)"]
  D --> E["setDocumentContext()\nSplits text into overlapping chunks\nin server memory"]
  E --> F["UI refreshes /api/document/status\nand /api/document/debug"]
  F --> G["User asks question -> POST /api/document/chat"]
  G --> H["searchRelevantChunks(question)\nSelects top matching excerpts"]
  H --> I["lib/ai-client.js -> Internal LLM\n(temperature: 0, strictly grounded)"]
  I --> J["Returns answer + numbered source previews"]
```

### Signature Auto-Compatibility Note
`server.js` automatically detects whether the local `lib/document-service.js` defines `extractTextFromDocument` and `setDocumentContext` with object destructuring (`{ fileName, fileBuffer }`) or positional arguments (`(fileName, fileBuffer)` / `(fileBuffer, fileName)`) and invokes them accordingly.
