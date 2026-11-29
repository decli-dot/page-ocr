const pageOcrUpdates = (() => {
  const repository = "decli-dot/page-ocr";
  const api = `https://api.github.com/repos/${repository}`;
  const cacheKey = "page-ocr-release";
  const cacheLifetime = 6 * 60 * 60 * 1000;
  const commitPattern = /^[0-9a-f]{40}$/u;
  const installed = chrome.runtime.getManifest().version;

  function versionParts(version) {
    if (typeof version !== "string" || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){0,3}$/u.test(version)) return null;
    const parts = version.split(".").map(Number);
    if (!parts.some(Boolean) || parts.some(part => part > 65535)) return null;
    return parts;
  }

  function newer(version) {
    const a = versionParts(version);
    const b = versionParts(installed);
    for (let index = 0; index < 4; index++) {
      const difference = (a[index] || 0) - (b[index] || 0);
      if (difference) return difference > 0;
    }
    return false;
  }

  function valid(release) {
    return typeof release?.commit === "string" && commitPattern.test(release.commit) && Boolean(versionParts(release.version));
  }

  function cached() {
    try {
      const record = JSON.parse(localStorage.getItem(cacheKey));
      const age = Date.now() - record?.checkedAt;
      return age >= 0 && age < cacheLifetime && valid(record.release) ? record.release : null;
    } catch {
      return null;
    }
  }

  async function get(path, signal, accept = "application/vnd.github+json") {
    const response = await fetch(api + path, {
      signal, headers: { Accept: accept }, credentials: "omit", redirect: "error", cache: "no-store",
    });
    if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
      throw new Error("GitHub временно ограничил число запросов. Попробуй позже.");
    }
    if (!response.ok) throw new Error("GitHub не ответил на проверку. Попробуй ещё раз.");
    return response.json();
  }

  async function check(force = false) {
    const saved = !force && cached();
    if (saved) return newer(saved.version) ? saved : null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const head = await get("/git/ref/heads/main", controller.signal);
      const commit = head.object?.sha;
      if (head.ref !== "refs/heads/main" || typeof commit !== "string" || !commitPattern.test(commit)) {
        throw new Error("GitHub вернул неизвестную версию. Попробуй позже.");
      }
      const { version } = await get(`/contents/manifest.json?ref=${commit}`, controller.signal, "application/vnd.github.raw+json");
      const release = { commit, version };
      if (!valid(release)) throw new Error("В репозитории указана некорректная версия.");
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ checkedAt: Date.now(), release }));
      } catch { /* The current check can still succeed without a cache. */ }
      return newer(version) ? release : null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function download(release) {
    if (!valid(release) || !newer(release.version)) throw new Error("Сначала проверь обновления.");
    return chrome.downloads.download({
      url: `https://github.com/${repository}/archive/${release.commit}.zip`,
      filename: `Page-OCR-Doc88-${release.version}.zip`,
      conflictAction: "uniquify",
      saveAs: false,
    });
  }

  async function archive(release) {
    if (!valid(release) || !newer(release.version)) throw new Error("Сначала проверь обновления.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch(`https://codeload.github.com/${repository}/zip/${release.commit}`, {
        signal: controller.signal, credentials: "omit", redirect: "error",
      });
      if (!response.ok) throw new Error("GitHub не отдал архив обновления.");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 50_000_000) throw new Error("Архив обновления слишком велик. Воспользуйся ZIP-установкой.");
      return bytes;
    } finally {
      clearTimeout(timer);
    }
  }

  return { installed, check, download, archive };
})();
