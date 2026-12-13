browser.contextMenus.create({
    id: "prompt-llm",
    title: "Prompt LLM",
    contexts: ["selection"]
});

browser.contextMenus.onClicked.addListener((info) => {
    // Set selectionText on context menu clicked

    if (info.menuItemId === "prompt-llm") {
        browser.storage.local.set({
            selectionText: info.selectionText
        });

        browser.browserAction.openPopup();
    }
});

browser.runtime.onMessage.addListener(async (message) => {
    if (message.type === "text-selection-changed-event") {
        if (message.selectionText) {
            browser.storage.local.set({ selectionText: message.selectionText });
        } else {
            browser.storage.local.remove("selectionText");
        }
    }
    else if (message.type === "settings-btn-clicked-event") {
        browser.windows.create({
            url: browser.runtime.getURL("src/views/settings.html"),
            type: "popup",
            width: 500,
            height: 600
        });
    }
    else if (message.type === "prompt--btn-clicked-event") {
        const promptText = message.promptText || "No input";

        browser.windows.create({
            url: browser.runtime.getURL("src/views/prompt.html?promptText=" + encodeURIComponent(promptText)),
            type: "popup",
            width: 500,
            height: 600
        });
    }
    else if (message.type === "translate-btn-clicked-event") {
        const promptText = message.promptText || "No input";

        browser.windows.create({
            url: browser.runtime.getURL("src/views/translate.html?promptText=" + encodeURIComponent(promptText)),
            type: "popup",
            width: 500,
            height: 600
        });
    }
});

