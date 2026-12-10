chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "INSTATIMELINE_DOWNLOAD" || !message.url) {
    return;
  }

  chrome.downloads.download(
    {
      url: message.url,
      filename: message.filename || undefined,
      saveAs: false
    },
    (downloadId) => {
      if (chrome.runtime.lastError || !downloadId) {
        sendResponse({
          ok: false,
          error: chrome.runtime.lastError ? chrome.runtime.lastError.message : "Download failed"
        });
      } else {
        sendResponse({ ok: true, downloadId });
      }
    }
  );

  // Mantém canal aberto para resposta assíncrona
  return true;
});
