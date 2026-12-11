document.addEventListener("DOMContentLoaded", () => {
  const toggleEnabled = document.getElementById("toggle-enabled");
  const toggleTime = document.getElementById("toggle-time");
  const toggleUnmute = document.getElementById("toggle-unmute");
  const toggleAutoplay = document.getElementById("toggle-autoplay");
  const toggleDownload = document.getElementById("toggle-download");

  chrome.storage.sync.get(
    { enabled: true, showTime: true, autoUnmute: true, autoPlay: true, showDownload: true },
    (stored) => {
      toggleEnabled.checked = Boolean(stored.enabled);
      toggleTime.checked = Boolean(stored.showTime);
      toggleUnmute.checked = Boolean(stored.autoUnmute);
      toggleAutoplay.checked = Boolean(stored.autoPlay);
      toggleDownload.checked = Boolean(stored.showDownload);
    }
  );

  toggleEnabled.addEventListener("change", () => {
    chrome.storage.sync.set({ enabled: toggleEnabled.checked });
  });

  toggleTime.addEventListener("change", () => {
    chrome.storage.sync.set({ showTime: toggleTime.checked });
  });

  toggleUnmute.addEventListener("change", () => {
    chrome.storage.sync.set({ autoUnmute: toggleUnmute.checked });
  });

  toggleAutoplay.addEventListener("change", () => {
    chrome.storage.sync.set({ autoPlay: toggleAutoplay.checked });
  });

  toggleDownload.addEventListener("change", () => {
    chrome.storage.sync.set({ showDownload: toggleDownload.checked });
  });
});
