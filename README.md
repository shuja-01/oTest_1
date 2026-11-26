# Application Knowledge Hub - Jira POC

## Start
1. Install Node.js 18 or later.
2. Open a command prompt in this folder.
3. Run: `node server.js`
4. Open: `http://localhost:8080`

Do not open index.html directly when using Jira integration. The local proxy is required.

## Authentication
- Jira Data Center: Basic login/password may work if enabled by your administrator. Prefer PAT/Bearer where available.
- Jira Cloud: select Cloud and use account email plus API token, not the account password.
- Credentials stay only in server process memory and disappear when the process stops.

## JQL mapping
Choose Domain and Application, then enter the JQL matching that application's test cases. You may use `{{DOMAIN}}` and `{{APPLICATION}}` placeholders if those values exist in Jira fields. Example:
`project = PAY AND issuetype = "Test Cases" AND "Application" = "{{APPLICATION}}"`

## POC limitations
- Single local session only. Do not deploy this server unchanged for multiple users.
- The generated context is deterministic extraction, ready to be passed to Copilot/LLM later.
- Jira permissions are honored because results are fetched under the connected Jira user.
- For production, use OAuth 2.0/PAT, HTTPS, encrypted secret storage, SSO, RBAC, audit logs, rate limiting, and a server-side session store.
