function buildHeaders(session, extra = {}) {

  const headers = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'ZephyrApiClient/1.0',
    ...extra
  };

  if (session.authType === 'bearer') {
    headers.Authorization = `Bearer ${session.token}`;
  } else if (session.authType === 'basic') {
    const encoded = Buffer.from(`${session.username}:${session.token}`).toString("base64");
    headers.Authorization = `Basic ${encoded}`;
  }
  return headers;
}

async function jiraSearch({
  session,
  baseUrl,
  jql,
  fields = [],
  maxResults = 500
}) {
  const fieldList = fields.join(',');
  const url =
    `${baseUrl}/rest/api/latest/search` +
    `?jql=${encodeURIComponent(jql)}` +
    `&maxResults=${maxResults}` +
    `&fields=${encodeURIComponent(fieldList)}`;

  console.log('========================');
  console.log('JIRA SEARCH URL');
  console.log(url);
  console.log('========================');

  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(session)
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.log('JIRA RESPONSE ERROR:', errorText);
    throw new Error(`Jira Search Failed (${response.status})`);
  }
  return response.json();
}

module.exports = {
  jiraSearch,
  buildHeaders
};
