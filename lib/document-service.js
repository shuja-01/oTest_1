// TODO: Missing lines 1–121 (imports, documentContext, buildChunks, getDocumentContext, resetDocumentContext, searchRelevantChunks)

function setDocumentContext({
  fileName,
  rawText
}) {
  const chunks =
    buildChunks(rawText);

  documentContext = {
    loaded: true,
    fileName,
    uploadedAt: new Date().toISOString(),
    rawText,
    chunks,
    metadata: {
      totalChunks: chunks.length,
      totalCharacters: rawText.length
    }
  };

  return documentContext;
}

async function extractTextFromDocument({
  fileName,
  fileBuffer
}) {
  const lowerName =
    fileName.toLowerCase();

  if (
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md')
  ) {
    return fileBuffer.toString('utf8');
  }

  if (
    lowerName.endsWith('.pdf')
  ) {
    const result =
      await pdfParse(fileBuffer);

    return result.text || '';
  }

  if (
    lowerName.endsWith('.docx')
  ) {
    const result =
      await mammoth.extractRawText({
        buffer: fileBuffer
      });

    return result.value || '';
  }

  throw new Error(
    'Unsupported file type'
  );
}

function getDocumentStatus() {
  return {
    loaded: documentContext.loaded,
    fileName: documentContext.fileName,
    uploadedAt: documentContext.uploadedAt,
    totalChunks: documentContext.metadata.totalChunks,
    totalCharacters: documentContext.metadata.totalCharacters
  };
}

module.exports = {
  getDocumentContext,
  setDocumentContext,
  getDocumentStatus,
  resetDocumentContext,
  extractTextFromDocument,
  searchRelevantChunks
};
