(() => {
  const panel = document.getElementById("updates");
  const status = document.getElementById("update-status");
  const check = document.getElementById("check-updates");
  const download = document.getElementById("download-update");
  const install = document.getElementById("install-update");
  const guide = document.getElementById("update-guide");
  let available;

  document.getElementById("installed-version").textContent = `v${pageOcrUpdates.installed}`;

  function show(state, message) {
    panel.dataset.state = state;
    status.textContent = message;
  }

  async function refresh(force) {
    check.disabled = true;
    install.hidden = true;
    download.hidden = true;
    guide.hidden = true;
    show("checking", "Проверяю GitHub…");
    available = undefined;
    try {
      available = await pageOcrUpdates.check(force);
      if (available) {
        show("available", `Доступна версия ${available.version}`);
        install.hidden = !(window.showDirectoryPicker && chrome.runtime.getContexts);
        download.hidden = false;
      } else {
        show("current", "Установлена актуальная версия");
      }
    } catch (error) {
      const message = error?.name === "Error" ? error.message : "Связь с GitHub недоступна. Попробуй ещё раз.";
      show("error", message);
    } finally {
      check.disabled = false;
    }
  }

  check.addEventListener("click", () => void refresh(true));
  install.addEventListener("click", () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL("install.html?apply=1") });
  });
  download.addEventListener("click", async () => {
    download.disabled = true;
    check.disabled = true;
    guide.hidden = true;
    show("checking", "Запускаю скачивание…");
    try {
      await pageOcrUpdates.download(available);
      show("available", "ZIP добавлен в загрузки браузера");
      guide.hidden = false;
    } catch {
      show("error", "Скачивание не началось. Попробуй ещё раз.");
    } finally {
      download.disabled = false;
      check.disabled = false;
    }
  });

  document.getElementById("manage-extensions").addEventListener("click", () => {
    const browser = navigator.userAgent.includes("Edg/") ? "edge" : "chrome";
    void chrome.tabs.create({ url: `${browser}://extensions/` });
  });

  void refresh(false);
})();
