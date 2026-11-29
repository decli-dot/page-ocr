const installStatus = document.getElementById("install-status");
const installHint = document.getElementById("install-hint");
const applyButton = document.getElementById("apply-update");
const changeButton = document.getElementById("change-folder");
const permission = { mode: "readwrite" };
const manifestName = "manifest.json";
let release;
let folder;
let installing = false;

function setStatus(message) { installStatus.textContent = message; }

function savedFolder(handle) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("page-ocr-updater", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("settings");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("settings", handle ? "readwrite" : "readonly");
      const store = tx.objectStore("settings");
      const request = handle ? store.put(handle, "folder") : store.get("folder");
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

async function locate(root, path, create = false) {
  const parts = path.split("/");
  const name = parts.pop();
  let parent = root;
  for (const part of parts) parent = await parent.getDirectoryHandle(part, { create });
  return { parent, name };
}

async function readFile(root, path) {
  try {
    const { parent, name } = await locate(root, path);
    const handle = await parent.getFileHandle(name);
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  } catch (error) {
    if (error.name === "NotFoundError") return null;
    throw error;
  }
}

async function writeFile(root, path, bytes) {
  const { parent, name } = await locate(root, path, true);
  const file = await parent.getFileHandle(name, { create: true });
  const writer = await file.createWritable();
  try {
    await writer.write(bytes);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

function matchesManifest(manifest, version) {
  return manifest?.name === chrome.runtime.getManifest().name && manifest.version === version && manifest.manifest_version === 3;
}

async function verifyFolder(root) {
  const bytes = await readFile(root, manifestName);
  let manifest;
  try { manifest = bytes && JSON.parse(new TextDecoder().decode(bytes)); } catch { /* Invalid manifest. */ }
  if (!matchesManifest(manifest, pageOcrUpdates.installed)) {
    throw new Error("Выбери папку установленной версии Page OCR с файлом manifest.json.");
  }
  // Compare a temporary file over the two APIs to distinguish copies of the same version.
  const nonce = crypto.randomUUID();
  const probe = `page-ocr-probe-${nonce}.txt`;
  try {
    await writeFile(root, probe, nonce);
    const response = await fetch(chrome.runtime.getURL(probe), { cache: "no-store" }).catch(() => null);
    if (!response?.ok || await response.text() !== nonce) throw new Error("Выбрана другая копия. Укажи папку, из которой Chrome загружает Page OCR.");
  } finally {
    await root.removeEntry(probe).catch(() => {});
  }
}

function isExtensionPath(path) {
  return path === "THIRD_PARTY.txt" || path === "README.md" ||
    /^[a-z][a-z0-9-]*\.(?:js|css|html|json)$/u.test(path) ||
    /^icons\/[a-z0-9-]+\.png$/u.test(path) ||
    /^licenses\/[a-z0-9._-]+\.(?:txt|md)$/iu.test(path) ||
    /^vendor\/(?:[a-z0-9_-]+\/)*[a-z0-9][a-z0-9._-]*\.(?:js|wasm|gz|json)$/iu.test(path);
}

async function loadArchive() {
  const archive = await JSZip.loadAsync(await pageOcrUpdates.archive(release));
  const prefix = `page-ocr-${release.commit}/`;
  const files = new Map();
  let size = 0;
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) continue;
    if (entry.unsafeOriginalName !== entry.name || !entry.name.startsWith(prefix)) throw new Error("Архив не соответствует выбранному коммиту.");
    const path = entry.name.slice(prefix.length);
    if (!isExtensionPath(path)) continue;
    // JSZip 3.10 exposes the expected length of entries read from its central directory.
    const length = entry._data.uncompressedSize;
    size += length;
    if (!Number.isSafeInteger(length) || length < 0 || size > 64_000_000 || files.size >= 200) {
      throw new Error("Архив не помещается в пределы автоустановки.");
    }
    files.set(path, await entry.async("uint8array"));
  }
  const manifest = JSON.parse(new TextDecoder().decode(files.get(manifestName)));
  const required = [manifest.action?.default_popup, manifest.background?.service_worker,
    "job.html", "job.js", "vendor/lang/rus.traineddata.gz", "vendor/lang/eng.traineddata.gz"];
  if (!matchesManifest(manifest, release.version) || required.some(path => !files.has(path))) {
    throw new Error("В архиве отсутствуют файлы Page OCR выбранной версии.");
  }
  return files;
}

async function replaceFiles(root, files) {
  const backups = [];
  const entries = [...files].sort(([left], [right]) => Number(left === manifestName) - Number(right === manifestName));
  try {
    for (const [path, after] of entries) {
      const before = await readFile(root, path);
      if (before?.length === after.length && after.every((byte, index) => byte === before[index])) continue;
      backups.push({ path, before });
      await writeFile(root, path, after);
    }
  } catch {
    let restored = true;
    for (const { path, before } of backups.reverse()) {
      try {
        if (before) await writeFile(root, path, before);
        else {
          const { parent, name } = await locate(root, path);
          await parent.removeEntry(name);
        }
      } catch (error) {
        if (before || error.name !== "NotFoundError") restored = false;
      }
    }
    throw new Error(restored ? "Запись прервана. Прежние файлы восстановлены." : "Запись прервана. Распакуй ZIP в папку расширения, чтобы восстановить файлы.");
  }
}

function folderActions() {
  applyButton.textContent = folder ? "Установить обновление" : "Выбрать папку и обновить";
  changeButton.hidden = !folder;
}

async function install(pickFolder) {
  if (!release || installing) return;
  installing = true;
  applyButton.disabled = changeButton.disabled = true;
  setStatus("Проверяю доступ к папке…");
  try {
    const selected = pickFolder || !folder ? await window.showDirectoryPicker(permission) : folder;
    if (await selected.requestPermission(permission) !== "granted") throw new Error("Chrome не выдал доступ на запись. Разреши его или воспользуйся ZIP.");
    await navigator.locks.request("page-ocr-install", { ifAvailable: true }, async lock => {
      const contexts = lock && await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
      if (!lock || contexts.some(context => context.documentUrl?.startsWith(chrome.runtime.getURL("job.html") + "?"))) {
        throw new Error("Дождись сохранения PDF и закрой вкладки экспорта Page OCR.");
      }
      await verifyFolder(selected);
      folder = selected;
      await savedFolder(folder).catch(() => {});
      setStatus(`Скачиваю версию ${release.version} с GitHub…`);
      const files = await loadArchive();
      setStatus("Заменяю файлы. Оставь эту вкладку открытой…");
      const warn = event => { event.preventDefault(); event.returnValue = true; };
      window.addEventListener("beforeunload", warn);
      try { await replaceFiles(folder, files); }
      finally { window.removeEventListener("beforeunload", warn); }
      setStatus(`Версия ${release.version} установлена. Перезапускаю Page OCR…`);
      chrome.runtime.reload();
    });
  } catch (error) {
    setStatus(error.name === "AbortError" ? "Операция прервана. Можно повторить или скачать ZIP." : error.message || "Обновление прервано.");
  } finally {
    installing = false;
    applyButton.disabled = changeButton.disabled = false;
    folderActions();
  }
}

applyButton.addEventListener("click", () => void install(false));
changeButton.addEventListener("click", () => void install(true));

async function initInstall() {
  try {
    [release, folder] = await Promise.all([pageOcrUpdates.check(), savedFolder().catch(() => null)]);
    if (!release) return setStatus("Установлена актуальная версия.");
    setStatus(`Доступна версия ${release.version}`);
    folderActions();
    applyButton.hidden = false;
    installHint.hidden = false;
    if (folder && new URLSearchParams(location.search).get("apply") === "1" &&
        await folder.queryPermission(permission).catch(() => "prompt") === "granted") {
      void install(false);
    }
  } catch {
    setStatus("Не удалось проверить версию. Попробуй через окно Page OCR.");
  }
}

void initInstall();
