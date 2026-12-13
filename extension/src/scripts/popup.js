function closeExt() {
  // TODO on exit from popup
}

window.addEventListener("unload", closeExt);

function openExt() {
  browser.storage.local.get("selectionText").then((result) => {
    document.getElementById("selectionText").textContent =
      result.selectionText || "No text selected.";
  });
}

window.addEventListener("load", openExt);

document.getElementById("open-settings-btn").addEventListener("click", () => {
  browser.runtime.sendMessage({
    type: "settings-btn-clicked-event",
  });
});

document.getElementById("prompt-btn").addEventListener("click", () => {
  browser.runtime.sendMessage({
    type: "prompt--btn-clicked-event",
    promptText: document.getElementById("promptText").value,
  });
});

document.getElementById("translate-btn").addEventListener("click", () => {
  browser.runtime.sendMessage({
    type: "translate-btn-clicked-event",
    promptText: document.getElementById("promptText").value,
  });
});
