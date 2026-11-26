// TODO: Missing lines 1–125 (programProjectContext, getProgramProjectContext, setProgramProjectContext, searchProgramProjectChunks, helpers)

function getProgramProjectStatus() {
  return {
    loaded: programProjectContext.loaded,
    projectName: programProjectContext.projectName,
    loadedAt: programProjectContext.loadedAt,
    totalIssues:
      programProjectContext.metadata.totalIssues,
    totalChunks:
      programProjectContext.metadata.totalChunks
  };
}

function resetProgramProjectContext() {
  programProjectContext = {
    loaded: false,
    projectName: '',
    loadedAt: null,
    issues: [],
    chunks: [],
    metadata: {
      totalIssues: 0,
      totalChunks: 0
    }
  };
}

module.exports = {
  getProgramProjectContext,
  setProgramProjectContext,
  getProgramProjectStatus,
  resetProgramProjectContext,
  searchProgramProjectChunks
};
