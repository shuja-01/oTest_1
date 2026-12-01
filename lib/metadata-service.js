const { ensureDynamicJiraFieldsLoaded } = require('./jira-field-mapping');

async function getDomainApplicationMetadata(
  jiraFetch,
  session
) {

  console.log('Loading metadata for:', session.username);

  await ensureDynamicJiraFieldsLoaded(jiraFetch, session);

  const domainData =
    await jiraFetch(
      '/rest/api/latest/customFields/10130/options' +
      '?maxResults=1000' +
      '&useAllContexts=true' +
      '&sortByOptionName=true'
    );
  await new Promise(
    resolve => setTimeout(resolve, 1200)
  );

  const applicationData =
    await jiraFetch(
      '/rest/api/latest/customFields/11002/options' +
      '?maxResults=1000' +
      '&useAllContexts=true' +
      '&sortByOptionName=true'
    );

  let defectApplicationOptions = [];
  try {
    await new Promise(resolve => setTimeout(resolve, 800));
    const defectAppData = await jiraFetch(
      '/rest/api/latest/customFields/11708/options' +
      '?maxResults=1000' +
      '&useAllContexts=true' +
      '&sortByOptionName=true'
    );
    defectApplicationOptions = (defectAppData.options || [])
      .filter(x => x.value && !x.disabled)
      .map(x => x.value.trim());
  } catch {
    // Non-fatal if customfield_11708 options endpoint is unavailable
  }

  await new Promise(
    resolve => setTimeout(resolve, 1200)
  );

  const programProjectData =
    await jiraFetch(
      '/rest/api/latest/customFields/15309/options' +
      '?maxResults=1000' +
      '&useAllContexts=true' +
      '&sortByOptionName=true'
    );

  const programProjects =
    (programProjectData.options || [])
      .filter(
        x =>
          x.value &&
          !x.disabled
      )
      .map(
        x => x.value.trim()
      );

  const domains =
    (domainData.options || [])
      .filter(
        x =>
          x.value &&
          !x.disabled
      )
      .map(
        x => x.value.trim()
      );

  const applications = [
    ...(applicationData.options || [])
      .filter(
        x =>
          x.value &&
          !x.disabled
      )
      .map(
        x => x.value.trim()
      ),
    ...defectApplicationOptions
  ];

  return {
    domains:
      [...new Set(domains)]
        .sort(),

    applications:
      [...new Set(applications)]
        .sort(),

    programProjects:
      [...new Set(programProjects)]
        .sort()
  };
}

module.exports = {
  getDomainApplicationMetadata
};
