const start = document.getElementById("start");
const notice = document.getElementById("notice");
const state = document.getElementById("state");
const meter = document.getElementById("popup-progress");
const card = document.getElementById("document");
const settings = document.getElementById("export-options");
const ocr = document.getElementById("ocr-option");
const upscale = document.getElementById("upscale-option");
const target = document.getElementById("upscale-target");
const targetValue = document.getElementById("upscale-target-value");
const preferenceKey = "page-ocr-export-options";
let sourceTabId;
let book;

function chosenOptions() {
  return exportOptions.normalize({ ocr: ocr.checked, upscale: upscale.checked, target: target.valueAsNumber });
}

function renderOptions() {
  target.disabled = !upscale.checked;
  document.getElementById("upscale-scale").hidden = !upscale.checked;
  targetValue.textContent = `до ${target.value} пикс.`;
  target.setAttribute("aria-valuetext", targetValue.textContent);
  if (!book?.running) document.getElementById("start-label").textContent = ocr.checked ? "Собрать PDF с OCR" : "Собрать PDF";
}

let saved;
try { saved = JSON.parse(localStorage.getItem(preferenceKey)); } catch { /* Use defaults. */ }
const initial = exportOptions.normalize(saved);
ocr.checked = initial.ocr;
upscale.checked = initial.upscale;
target.min = exportOptions.minTarget;
target.max = exportOptions.maxTarget;
target.step = exportOptions.targetStep;
target.value = initial.target;
renderOptions();
settings.addEventListener("input", () => {
  renderOptions();
  localStorage.setItem(preferenceKey, JSON.stringify(chosenOptions()));
});

async function send(command, fields = {}) {
  const response = await chrome.runtime.sendMessage({ channel: "page-ocr", command, tabId: sourceTabId, ...fields });
  if (!response?.ok) {
    throw Object.assign(new Error(response?.error || "Расширение не получило ответ от вкладки."), { code: response?.code });
  }
  return response;
}

function showError(error) {
  state.dataset.state = error.code === "unsupported-tab" ? "idle" : "error";
  notice.textContent = error.message;
}

async function loadCard() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("Открой вкладку с документом на Doc88.");
    sourceTabId = tab.id;
    book = await send("inspect");
    showDocument(book);
    card.hidden = false;
    if (book.running) {
      settings.hidden = true;
      notice.textContent = book.text;
      state.dataset.state = book.phase;
      if (book.phase === "capture" || book.phase === "ocr") {
        meter.max = book.total;
        meter.value = book.done;
        meter.hidden = false;
      }
      document.getElementById("start-label").textContent = "Ход выполнения";
      document.getElementById("start-arrow").textContent = "↗";
      start.disabled = !book.progressTabId;
      return;
    }
    state.dataset.state = "ready";
    notice.textContent = "Вкладку Doc88 можно закрыть после загрузки листов.";
    start.disabled = false;
  } catch (error) {
    showError(error);
  }
}

start.addEventListener("click", async () => {
  if (!book || start.disabled) return;
  start.disabled = true;
  try {
    if (book.running) await send("show-progress", { progressTabId: book.progressTabId });
    else await send("start", { options: chosenOptions() });
    window.close();
  } catch (error) {
    showError(error);
    start.disabled = false;
  }
});

void loadCard();
