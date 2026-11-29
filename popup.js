const start = document.getElementById("start");
const notice = document.getElementById("notice");
const state = document.getElementById("state");
const meter = document.getElementById("popup-progress");
const card = document.getElementById("document");
let sourceTabId;
let book;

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
    else await send("start");
    window.close();
  } catch (error) {
    showError(error);
    start.disabled = false;
  }
});

void loadCard();
