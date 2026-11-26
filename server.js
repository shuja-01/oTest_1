// TODO: Missing lines 1–270 (imports: http, fs, path, dns, dotenv, lib modules; PORT, session, send, readJson, cleanUrl, jiraFetch, makeContext)
// Bitbucket integration imports (ensure these are included at top of server.js):
const {
  listRepositories,
  getRepositoryDetails,
  getDefaultBranch,
  listBranches,
  listCommits,
  listFiles,
  getRawFile,
  listPullRequests
} = require('./lib/bitbucket-client');

const {
  getBitbucketConfig,
  setBitbucketConfig,
  getBitbucketStatus,
  setBitbucketContext,
  resetBitbucketContext,
  selectFilesForIndexing,
  searchBitbucketChunks
} = require('./lib/bitbucket-service');

const server = http.createServer(async (req, res) => {
  try {
    // Serves the main Knowledge Hub UI.
    // Supports direct /index.html access and root URL.
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    }

    if (
      req.method === 'GET' &&
      req.url === '/document-hub.html'
    ) {
      const html = await fs.promises.readFile(
        path.join(__dirname, 'document-hub.html'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8'
      });

      res.end(html);
      return;
    }

    if (
      req.method === 'GET' &&
      req.url === '/bitbucket-hub.html'
    ) {
      const html =
        await fs.promises.readFile(
          path.join(
            __dirname,
            'bitbucket-hub.html'
          ),
          'utf8'
        );

      res.writeHead(
        200,
        {
          'Content-Type':
            'text/html; charset=utf-8'
        }
      );

      res.end(html);
      return;
    }

    // Jira Authentication API.
    // Validates Jira credentials and establishes an in-memory session.
    // Supports both Basic Auth and Bearer Token authentication.
    // Attempts Jira API version fallback (latest -> v2) during validation.
    if (req.method === 'POST' && req.url === '/api/connect') {
      const b = await readJson(req);
      if (!b.baseUrl || !b.username || !b.secret) return send(res, 400, { error: 'Jira URL, login ID, and password/token are required' });
      const candidate = { baseUrl: cleanUrl(b.baseUrl), username: b.username, secret: b.secret, authType: b.authType || 'basic' };
      session = candidate;

      // Log connection details to simplify Jira connectivity
      // troubleshooting during local development.
      console.log('Attempting Jira connection...');
      console.log('Jira URL:', candidate.baseUrl);
      console.log('Username:', candidate.username);
      console.log('Auth Type:', candidate.authType);
      console.log('----------------------------------');

      // Jira installations differ in supported API versions.
      // Attempt latest first, then fallback to v2.
      try {
        let me;
        try {
          me = await jiraFetch('/rest/api/latest/myself');
        } catch {
          me = await jiraFetch('/rest/api/2/myself');
        }
        return send(res, 200, {
          connected: true,
          username: me.name || me.emailAddress,
          displayName: me.displayName
        });
      } catch (e) {
        session = null;
        throw e;
      }
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/program-project/status'
    ) {
      return send(
        res,
        200,
        getProgramProjectStatus()
      );
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/bitbucket/status'
    ) {
      return send(
        res,
        200,
        getBitbucketStatus()
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/connect'
    ) {
      const body = await readJson(req);
      const existing = getBitbucketConfig();
      const baseUrl = (body?.baseUrl || existing.baseUrl || '').trim();
      const token = (body?.token || existing.token || '').trim();
      const projectKey = (body?.projectKey || '').trim();
      const repoSlug = (body?.repoSlug || '').trim();

      if (!baseUrl || !token) {
        return send(res, 400, {
          error: 'Bitbucket Base URL and HTTP access token are required.'
        });
      }

      if (projectKey && repoSlug) {
        const repoDetails = await getRepositoryDetails({
          baseUrl,
          token,
          projectKey,
          repoSlug
        });
        setBitbucketConfig({ baseUrl, token });
        return send(res, 200, {
          connected: true,
          baseUrl,
          scope: 'repository',
          repository: {
            projectKey: repoDetails.project?.key || projectKey,
            slug: repoDetails.slug || repoSlug,
            name: repoDetails.name || repoSlug
          }
        });
      }

      const repos = await listRepositories({
        baseUrl,
        token,
        limit: 5
      });

      setBitbucketConfig({ baseUrl, token });

      return send(res, 200, {
        connected: true,
        baseUrl,
        scope: 'token',
        visibleRepositoriesSample: repos.length
      });
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/bitbucket/repos'
    ) {
      const cfg = getBitbucketConfig();
      if (!cfg.connected) {
        return send(res, 401, {
          error: 'Connect to Bitbucket first (provide Bitbucket Base URL and Bearer token).'
        });
      }

      const repositories = await listRepositories({
        baseUrl: cfg.baseUrl,
        token: cfg.token,
        limit: 100
      });

      return send(res, 200, {
        count: repositories.length,
        repositories: repositories.map(repo => ({
          id: repo.id,
          slug: repo.slug,
          name: repo.name,
          project: repo.projectKey,
          projectName: repo.projectName,
          description: repo.description
        }))
      });
    }

    if (
      req.method === 'GET' &&
      req.url.startsWith('/api/bitbucket/branches')
    ) {
      const cfg = getBitbucketConfig();
      if (!cfg.connected) {
        return send(res, 401, {
          error: 'Connect to Bitbucket first.'
        });
      }

      const parsedUrl = new URL(req.url, 'http://localhost');
      const projectKey = (parsedUrl.searchParams.get('projectKey') || '').trim();
      const repoSlug = (parsedUrl.searchParams.get('repoSlug') || '').trim();

      if (!projectKey || !repoSlug) {
        return send(res, 400, {
          error: 'projectKey and repoSlug are required.'
        });
      }

      const [branches, defaultBranch] = await Promise.all([
        listBranches({
          baseUrl: cfg.baseUrl,
          token: cfg.token,
          projectKey,
          repoSlug,
          limit: 50
        }),
        getDefaultBranch({
          baseUrl: cfg.baseUrl,
          token: cfg.token,
          projectKey,
          repoSlug
        })
      ]);

      return send(res, 200, {
        defaultBranch:
          defaultBranch ||
          branches.find(b => b.isDefault)?.name ||
          branches[0]?.name ||
          '',
        branches
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/load'
    ) {
      const cfg = getBitbucketConfig();
      if (!cfg.connected) {
        return send(res, 401, {
          error: 'Connect to Bitbucket first.'
        });
      }

      const body = await readJson(req);
      const projectKey = (body?.projectKey || '').trim();
      const repoSlug = (body?.repoSlug || '').trim();
      const requestedBranch = (body?.branch || '').trim();
      const maxFiles = Math.min(Math.max(Number(body?.maxFiles) || 30, 1), 80);

      if (!projectKey || !repoSlug) {
        return send(res, 400, {
          error: 'projectKey and repoSlug are required.'
        });
      }

      const [details, branches, detectedDefaultBranch] = await Promise.all([
        getRepositoryDetails({
          baseUrl: cfg.baseUrl,
          token: cfg.token,
          projectKey,
          repoSlug
        }),
        listBranches({
          baseUrl: cfg.baseUrl,
          token: cfg.token,
          projectKey,
          repoSlug,
          limit: 25
        }).catch(() => []),
        requestedBranch
          ? Promise.resolve(requestedBranch)
          : getDefaultBranch({
              baseUrl: cfg.baseUrl,
              token: cfg.token,
              projectKey,
              repoSlug
            })
      ]);

      const activeBranch =
        requestedBranch ||
        detectedDefaultBranch ||
        branches.find(b => b.isDefault)?.name ||
        branches[0]?.name ||
        '';

      const [commits, pullRequests, allFilePaths] = await Promise.all([
        listCommits({
          baseUrl: cfg.baseUrl,
          token: cfg.token,
          projectKey,
          repoSlug,
          branchName: activeBranch,
          limit: 25
        }).catch(() => []),
        listPullRequests({
          baseUrl: cfg.baseUrl,
          token: cfg.token,
          projectKey,
          repoSlug,
          state: 'ALL',
          limit: 25
        }).catch(() => []),
        listFiles({
          baseUrl: cfg.baseUrl,
          token: cfg.token,
          projectKey,
          repoSlug,
          branchName: activeBranch,
          maxFiles: 500
        }).catch(() => [])
      ]);

      const selectedPaths = selectFilesForIndexing(allFilePaths, maxFiles);
      const loadedFiles = [];
      const MAX_FILE_CHARS = 40000;

      for (const filePath of selectedPaths) {
        try {
          const raw = await getRawFile({
            baseUrl: cfg.baseUrl,
            token: cfg.token,
            projectKey,
            repoSlug,
            filePath,
            branchName: activeBranch
          });
          const content =
            raw.length > MAX_FILE_CHARS
              ? raw.slice(0, MAX_FILE_CHARS) + '\n\n[FILE TRUNCATED]'
              : raw;
          loadedFiles.push({
            path: filePath,
            content
          });
        } catch {
          // Skip unreadable or binary files cleanly
        }
      }

      setBitbucketContext({
        projectKey,
        repoSlug,
        repository: `${projectKey}/${repoSlug}`,
        branch: activeBranch,
        details,
        branches,
        commits,
        pullRequests,
        files: loadedFiles
      });

      return send(res, 200, {
        success: true,
        ...getBitbucketStatus()
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/chat'
    ) {
      const body = await readJson(req);
      const question = (body?.question || '').trim();

      if (!question) {
        return send(res, 400, {
          error: 'Question is required.'
        });
      }

      const status = getBitbucketStatus();
      if (!status.loaded) {
        return send(res, 400, {
          error: 'Please load repository knowledge first.'
        });
      }

      const matches = searchBitbucketChunks(question, 8);
      if (matches.length === 0) {
        return send(res, 200, {
          answer: 'The answer was not found in the loaded Bitbucket repository knowledge.',
          sources: []
        });
      }

      const aiResponse = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: `
You are a Bitbucket Repository Knowledge Assistant.

RULES:
1. Use ONLY the supplied repository excerpts (file contents, overview, branches, commits, and pull requests).
2. Do NOT use outside knowledge or invent code, files, commits, or PR details.
3. Cite exact file paths, commit IDs, branch names, or PR numbers from the supplied excerpts whenever relevant.
4. You may summarize, explain architecture, trace code flows, and list findings based strictly on the supplied excerpts.
5. If the requested information is genuinely absent from the supplied excerpts, respond:
   "The answer was not found in the loaded Bitbucket repository knowledge."
6. Keep responses structured and concise using markdown headings and bullet points.
`
          },
          {
            role: 'user',
            content: `
Repository: ${status.repository} (branch: ${status.branch || 'default'})

Question:
${question}

Repository Excerpts:
${matches.map(m => `### ${m.title}\n${m.content}`).join('\n\n---\n\n')}
`
          }
        ],
        temperature: 0
      });

      return send(res, 200, {
        answer: aiResponse.content,
        sources: matches.map((chunk, index) => ({
          sourceId: index + 1,
          title: chunk.title,
          sourceType: chunk.sourceType,
          preview:
            chunk.content.length > 220
              ? chunk.content.slice(0, 220) + '...'
              : chunk.content
        }))
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/reset'
    ) {
      resetBitbucketContext();
      return send(res, 200, {
        success: true
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/program-project/load'
    ) {
      const b =
        await readJson(req);

      const selectedProgramProject =
        (b.programProject || '').trim();

      if (!selectedProgramProject) {
        return send(
          res,
          400,
          {
            error:
              'Program/Project is required.'
          }
        );
      }

      const projectClause =
        `"Program/Project" = "${selectedProgramProject}"`;

      const finalJql =
        b.jql?.trim()
          ? `(${projectClause}) AND (${b.jql.trim()})`
          : projectClause;

      const PAGE_SIZE = 500;
      let startAt = 0;
      let total = 0;
      const issues = [];

      do {
        const data =
          await jiraFetch(
            '/rest/api/latest/search?' +
            new URLSearchParams({
              jql: finalJql,
              startAt: String(startAt),
              maxResults: String(PAGE_SIZE),
              fields: [
                'summary',
                'status',
                'issuetype',
                'priority',
                'description',
                'customfield_15309'
              ].join(',')
            })
          );

        total = data.total || 0;
        issues.push(
          ...(data.issues || [])
        );

        startAt += PAGE_SIZE;
        console.log(`[Program KB] Loaded ${issues.length}/${total} issues`);
      } while (
        issues.length < total
      );

      setProgramProjectContext({
        projectName:
          selectedProgramProject,
        issues
      });

      return send(
        res,
        200,
        {
          success: true,
          projectName:
            selectedProgramProject,
          totalIssues:
            issues.length,
          jql: finalJql
        }
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/program-project/search'
    ) {
      const body =
        await readJson(req);

      const question =
        (body.question || '').trim();

      if (!question) {
        return send(
          res,
          400,
          {
            error: 'Question is required.'
          }
        );
      }

      const matches =
        searchProgramProjectChunks(
          question,
          10
        );

      return send(
        res,
        200,
        {
          question,
          matchCount: matches.length,
          matches
        }
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/program-project/chat'
    ) {
      const body =
        await readJson(req);

      const question =
        (body.question || '').trim();

      if (!question) {
        return send(
          res,
          400,
          {
            error: 'Question is required.'
          }
        );
      }

      const status =
        getProgramProjectStatus();

      if (!status.loaded) {
        return send(
          res,
          400,
          {
            error:
              'Please load Program Knowledge first.'
          }
        );
      }

      const matches =
        searchProgramProjectChunks(
          question,
          8
        );

      if (matches.length === 0) {
        return send(
          res,
          200,
          {
            answer:
              'The answer was not found in the loaded Program/Project knowledge.'
          }
        );
      }

      const aiResponse =
        await callInternalLlm({
          messages: [
            {
              role: 'system',
              content: `
You are a Program Knowledge Assistant.

RULES:

1. Use ONLY the supplied Jira issue excerpts.
2. Do NOT use outside knowledge.
3. Do NOT invent Jira facts.
4. You may summarize, group and explain information present in the supplied issues.
5. If the answer is not present in the supplied issues, respond exactly:

"The answer was not found in the loaded Program/Project knowledge."
`
            },
            {
              role: 'user',
              content: `
Question:
${question}

Jira Issue Excerpts:

${matches.join('\n\n---\n\n')}
`
            }
          ],
          temperature: 0
        });

      return send(
        res,
        200,
        {
          answer:
            aiResponse.content,
          sources:
            matches.map(
              (chunk, index) => ({
                sourceId: index + 1,
                preview:
                  chunk.length > 200
                    ? chunk.slice(0, 200) + '...'
                    : chunk
              })
            )
        }
      );
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/document/status'
    ) {
      return send(
        res,
        200,
        getDocumentStatus()
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/reset'
    ) {
      resetDocumentContext();

      return send(
        res,
        200,
        {
          success: true
        }
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/upload'
    ) {
      const body =
        await readJson(req);

      if (
        !body?.fileName ||
        !body?.content
      ) {
        return send(
          res,
          400,
          {
            error:
              'fileName and content are required'
          }
        );
      }

      const buffer =
        Buffer.from(
          body.content,
          'base64'
        );

      const extractedText =
        await extractTextFromDocument({
          fileName: body.fileName,
          fileBuffer: buffer
        });

      setDocumentContext({
        fileName: body.fileName,
        rawText: extractedText
      });

      return send(
        res,
        200,
        {
          success: true,
          fileName: body.fileName,
          characters:
            extractedText.length
        }
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/search'
    ) {
      const body =
        await readJson(req);

      if (!body?.question) {
        return send(
          res,
          400,
          {
            error:
              'question is required'
          }
        );
      }

      const chunks =
        searchRelevantChunks(
          body.question
        );

      return send(
        res,
        200,
        {
          question: body.question,
          matchedChunks: chunks
        }
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/chat'
    ) {
      const body =
        await readJson(req);

      const question =
        body?.question?.trim();

      if (!question) {
        return send(
          res,
          400,
          {
            error:
              'Question is required.'
          }
        );
      }

      const documentStatus =
        getDocumentStatus();

      if (!documentStatus.loaded) {
        return send(
          res,
          400,
          {
            error:
              'Please upload a document first.'
          }
        );
      }

      const normalizedQuestion =
        question
          .toLowerCase()
          .replace(/[^\w\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

      const summaryQuestionPatterns = [
        'summary',
        'summarize',
        'summarise',
        'overview',
        'document overview',
        'file overview',
        'about this file',
        'about the document',
        'about this document',
        'what is this document about',
        'what does this document contain',
        'what does this file contain',
        'tell me about this document',
        'tell me about this file',
        'describe this document',
        'describe this file'
      ];

      const isSummaryQuestion =
        summaryQuestionPatterns.some(
          pattern =>
            normalizedQuestion.includes(pattern)
        );

      let chunks;

      if (isSummaryQuestion) {
        const context =
          getDocumentContext();

        chunks =
          context.chunks.slice(0, 3);
      } else {
        chunks =
          searchRelevantChunks(
            question
          );
      }

      if (
        !chunks ||
        chunks.length === 0
      ) {
        return send(
          res,
          200,
          {
            answer:
              'The answer was not found in the uploaded document.'
          }
        );
      }

      const response =
        await callInternalLlm({
          messages: [
            {
              role: 'system',
              content: `
You are a Document Knowledge Assistant.
RULES:
1. Use ONLY the supplied document excerpts.
2. Do NOT use outside knowledge.
3. Do NOT invent facts.
4. You MAY summarize, group, explain, or describe information that is present in the supplied excerpts.
5. For questions such as:
   - "What is this document about?"
   - "Summarize this document"
   - "Give me an overview"
   create a concise summary from the supplied excerpts.
6. Only respond with:
   "The answer was not found in the uploaded document."
   when the excerpts genuinely contain no information related to the question.
7. Keep answers concise.
`
            },
            {
              role: 'user',
              content: `
Question:
${question}

Document Excerpts:
${chunks.join('\n\n---\n\n')}
`
            }
          ],
          temperature: 0
        });

      return send(
        res,
        200,
        {
          answer:
            response.content,
          sources: chunks.map(
            (chunk, index) => ({
              chunkId: index + 1,
              preview:
                chunk.length > 200
                  ? chunk.slice(0, 200) + '...'
                  : chunk
            })
          )
        }
      );
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/coverage-analysis'
    ) {
      const documentStatus =
        getDocumentStatus();

      if (!documentStatus.loaded) {
        return send(
          res,
          400,
          {
            error:
              'Please upload a document first.'
          }
        );
      }

      const context =
        getDocumentContext();

      const chunks =
        context.chunks.slice(0, 5);

      const response =
        await callInternalLlm({
          messages: [
            {
              role: 'system',
              content: `
You are a QA Documentation Analyst.

Analyze the supplied document excerpts.

Return:

## Document Purpose

## Key Areas Covered

## Important Information Identified

## Potential Gaps or Missing Information

Only use information present in the document.
Do not invent facts.
`
            },
            {
              role: 'user',
              content: chunks.join('\n\n---\n\n')
            }
          ],
          temperature: 0
        });

      return send(
        res,
        200,
        {
          analysis:
            response.content
        }
      );
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/document/debug'
    ) {
      const context =
        getDocumentContext();

      return send(
        res,
        200,
        {
          loaded: context.loaded,
          fileName: context.fileName,
          totalChunks:
            context.chunks.length,
          chunks: context.chunks
        }
      );
    }

    // Domain/Application Metadata API.
    // Reads Domain (customfield_10130) and
    // Application (customfield_11002)
    // from Jira test cases and returns
    // distinct values for dropdowns.
    if (
      req.method === 'GET' &&
      req.url === '/api/metadata'
    ) {
      if (!session) {
        return send(res, 401, {
          error: 'Connect to Jira first.'
        });
      }

      const metadata =
        await getDomainApplicationMetadata(
          jiraFetch,
          session
        );

      return send(
        res,
        200,
        metadata
      );
    }

    // AI Chat API
    if (
      req.method === 'POST' &&
      req.url === '/api/ai/chat'
    ) {
      const body = await readJson(req);
      const prompt = body.prompt?.trim();
      if (!prompt) {
        return send(
          res,
          400,
          { error: 'Prompt is required' }
        );
      }

      const jiraContext = body.jiraContext || '';
      const MAX_CONTEXT_LENGTH = 25000;
      const safeJiraContext =
        jiraContext.length > MAX_CONTEXT_LENGTH
          ? jiraContext.substring(
            0,
            MAX_CONTEXT_LENGTH
          ) +
          '\n\n[CONTEXT TRUNCATED]'
          : jiraContext;

      if (
        !safeJiraContext ||
        safeJiraContext.trim().length === 0
      ) {
        return send(
          res,
          200,
          {
            applied: true,
            content:
              'Please load Jira context first by selecting a Domain/Application and clicking "Get Context".'
          }
        );
      }

      const question = prompt.toLowerCase();

      const context = safeJiraContext.toLowerCase();
      const allowedBusinessKeywords = [
        'jira',
        'test',
        'testing',
        'testcase',
        'test case',
        'scenario',
        'sub scenario',
        'program',
        'project',
        'application',
        'domain',
        'qa',
        'automation',
        'api',
        'quality',
        'playwright',
        'selenium',
        'soap',
        'rest',
        'performance',
        'regression',
        'uat',
        'sit',
        'defect',
        'bug',
        'release',
        'deployment',
        'devops',
        'ci',
        'cd'
      ];

      const obviouslyUnrelatedPatterns = [
        'elon musk',
        'tesla',
        'amazon',
        'weather',
        'world cup',
        'cricket score',
        'football score',
        'joke',
        'movie',
        'netflix',
        'celebrity',
        'actor',
        'singer',
        'function',
        'python',
        'java',
        'typescript',
        'react',
        'angular',
        'correct this code',
        'fix this code',
        'write code'
      ];

      const matchesKnownBadPattern =
        obviouslyUnrelatedPatterns.some(
          x => question.includes(x)
        );

      const matchesAllowedKeyword =
        allowedBusinessKeywords.some(
          x => question.includes(x)
        );

      const matchesContext =
        question
          .split(/\s+/)
          .filter(x => x.length > 3)
          .some(x =>
            context.includes(
              x.toLowerCase()
            )
          );

      const isClearlyOutsideScope =
        matchesKnownBadPattern ||
        (
          !matchesAllowedKeyword &&
          !matchesContext
        );

      if (isClearlyOutsideScope) {
        return send(
          res,
          200,
          {
            applied: true,
            content: 'This question is outside the scope of the loaded Jira context and application knowledge. Please ask questions related to the loaded application, domain, program/project, scenarios or Jira test cases.'
          }
        );
      }

      const result =
        await callInternalLlm({
          messages: [
            {
              role: 'system',
              content:
                buildJiraAssistantPrompt({
                  displayName: session?.displayName,
                  username: session?.username
                })
            },
            {
              role: 'user',
              content: `
CURRENT USER NAME:
${session?.displayName || ''}

CURRENT LOGIN ID:
${session?.username || ''}

QUESTION:
${prompt}

JIRA CONTEXT:
${safeJiraContext}
`
            }
          ]
        });

      return send(
        res,
        200,
        {
          applied: true,
          content:
            result.content,
          model:
            result.model,
          processingTimeMs:
            result.processingTimeMs
        }
      );
    }

    // Jira Knowledge Context API.
    // Executes the supplied JQL query against Jira.
    // Extracts issue metadata and generates an AI-ready onboarding context.
    // Used by the "Get Context" button in the UI.
    if (req.method === 'POST' && req.url === '/api/context') {
      const b = await readJson(req);
      const max = Math.min(Math.max(Number(b.maxResults) || 50, 1), 200);
      let jql = b.jql || 'issuetype = "Test Cases"';

      // Optional mapping convention: application/domain are added only when placeholders are used in JQL.
      jql = jql.replaceAll('{{DOMAIN}}', b.domain || '')
        .replaceAll('{{APPLICATION}}', b.application || '');

      const selectedProgramProject =
        (b.programProject || '').trim();

      if (selectedProgramProject) {
        const projectClause =
          `"Program/Project" = "${selectedProgramProject}"`;

        jql =
          jql.trim()
            ? `(${projectClause}) AND (${jql})`
            : projectClause;
      }

      // const fields = 'summary,description,status,labels,components,priority,issuetype';
      // TODO: Please double-check customfield IDs below for Test Phase, Scenario, Scenario ID, Sub Scenario, Sub Scenario ID
      const fields = [
        'summary',
        'description',
        'status',
        'labels',
        'components',
        'priority',
        'issuetype',
        'customfield_15309', // Program/Project
        'customfield_10130', // Domain
        'customfield_11002', // Application
        'customfield_10345', // Test Phase (verify ID)
        'customfield_10413', // Scenario (verify ID)
        'customfield_15600', // Scenario ID (verify ID)
        'customfield_10414', // Sub Scenario (verify ID)
        'customfield_15601'  // Sub Scenario ID (verify ID)
      ].join(',');

      // Jira Search API.
      // Retrieves matching issues using JQL and selected fields.
      // Results are transformed into onboarding knowledge context.
      const data = await jiraFetch(
        `/rest/api/latest/search?jql=${encodeURIComponent(jql)}&startAt=0&maxResults=${max}&fields=${fields}`
      );
      const issues = data.issues || [];
      return send(res, 200, {
        domain: b.domain,
        application: b.application,
        programProject: b.programProject,
        jql,
        count: issues.length,
        total: data.total,
        context: makeContext(
          b.domain,
          b.application,
          issues,
          jql
        ),
        issues: issues.map(i => ({
          key: i.key,
          summary: i.fields?.summary,
          status: i.fields?.status?.name
        }))
      });
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/fields'
    ) {
      const data =
        await jiraFetch(
          '/rest/api/latest/field'
        );

      return send(
        res,
        200,
        data
      );
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/domain-options'
    ) {
      const data =
        await jiraFetch(
          '/rest/api/latest/customFields/10130/options' +
          '?maxResults=1000' +
          '&useAllContexts=true' +
          '&sortByOptionName=true'
        );

      return send(
        res,
        200,
        data
      );
    }

    // Jira DNS Diagnostic API.
    // Verifies that the Jira hostname can be resolved
    // from the local machine.
    // Useful for troubleshooting network and VPN issues.
    if (req.method === 'GET' && req.url === '/api/testdns') {
      try {
        const host = new URL(session.baseUrl).hostname;
        const result = await dns.lookup(host);
        return send(res, 200, {
          host,
          address: result.address,
          family: result.family
        });
      } catch (e) {
        return send(res, 500, {
          error: e.message
        });
      }
    }

    // Jira Project API.
    // Retrieves Jira project information by project key.
    // Intended for future Project -> Version -> Cycle -> Folder navigation.
    if (req.method === 'GET' && req.url.startsWith('/api/project')) {
      const url = new URL(req.url, 'http://localhost');
      const projectKey = url.searchParams.get('key');
      const project =
        await jiraFetch(
          `/rest/api/latest/project/${projectKey}`
        );

      return send(res, 200, project);
    }

    // Health Check API.
    // Used by the UI or monitoring tools to verify
    // server availability and Jira connection status.
    if (req.method === 'GET' && req.url === '/api/health') return send(res, 200, { ok: true, connected: !!session });
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 500, { error: e.message || 'Unexpected error' });
  }
});

server.listen(PORT, 'localhost', () => console.log(`Knowledge Hub POC running at http://localhost:${PORT}`));
