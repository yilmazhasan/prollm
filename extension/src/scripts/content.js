// Keeps browser.storage.local's selectionText immediately in sync with the page's live
// selection: set the moment text is selected, cleared the moment it's deselected.
//
// Content scripts don't have reliable direct access to browser.storage in Firefox, so we
// relay through background.js instead, which does the actual storage.local.set/remove.

function syncSelection() {
    const selectionText = (window.getSelection()?.toString() ?? "").trim();
    browser.runtime.sendMessage({ type: "text-selection-changed-event", selectionText });
}

document.addEventListener("selectionchange", syncSelection);
