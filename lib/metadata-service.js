async function getDomainApplicationMetadata(
  jiraFetch,
  session
) {

  console.log('Loading metadata for:', session.username);

  const domainData =
    await jiraFetch(
      '/rest/api/latest/customFields/10130/options' +
      '?maxResults=1000' +
      '&useAllContexts=true' +
      '&sortByOptionName=true'
    );
  await new Promise(
    resolve => setTimeout(resolve, 2000)
  );

  const applicationData =
    await jiraFetch(
      '/rest/api/latest/customFields/11002/options' +
      '?maxResults=1000' +
      '&useAllContexts=true' +
      '&sortByOptionName=true'
    );

  await new Promise(
    resolve => setTimeout(resolve, 2000)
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

  const applications =
    (applicationData.options || [])
      .filter(
        x =>
          x.value &&
          !x.disabled
      )
      .map(
        x => x.value.trim()
      );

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
