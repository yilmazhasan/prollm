let selectionText = "";

// Reads the selection only now, when the user opens the popup, so the extension
// needs no access to pages otherwise.
async function selectionOnPage() {
    try {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true });
        const results = await api.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            func: () => window.getSelection()?.toString() ?? ""
        });
        return results.map((r) => (r.result ?? "").trim()).find(Boolean) ?? "";
    } catch {
        return ""; // Browser pages and add-on stores can't be read.
    }
}

async function showSelection() {
    const onPage = await selectionOnPage();
    // Set when the popup was opened from the context menu.
    const stored = await api.storage.local.get("selectionText");
    await api.storage.local.remove("selectionText");
    selectionText = onPage || stored.selectionText || "";
    document.getElementById("selectionText").textContent = selectionText || "No text selected.";
}

function send(type) {
    api.runtime.sendMessage({ type, selectionText, promptText: document.getElementById("promptText").value.trim() });
}

document.getElementById("open-settings-btn").addEventListener("click", () => send("open-settings"));
document.getElementById("prompt-btn").addEventListener("click", () => send("prompt"));
document.getElementById("translate-btn").addEventListener("click", () => send("translate"));

showSelection();
