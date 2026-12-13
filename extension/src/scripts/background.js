// Self-contained, since Chrome loads it as a service worker: no api.js here.
const api = globalThis.browser ?? globalThis.chrome;

// Chrome keeps the menu between runs of the service worker; creating it again is then a harmless error.
api.contextMenus.create({ id: "prollm", title: "Ask ProLLM", contexts: ["selection"] }, () => void api.runtime.lastError);

api.contextMenus.onClicked.addListener((info) => {
    if (info.menuItemId !== "prollm") {
        return;
    }
    // Not awaited: Firefox only opens the popup directly from the click.
    api.storage.local.set({ selectionText: info.selectionText });
    Promise.resolve((api.action ?? api.browserAction).openPopup()).catch((err) => console.error(err));
});

function openWindow(page, params = {}) {
    const query = new URLSearchParams(params).toString();
    return api.windows.create({
        url: api.runtime.getURL(`src/views/${page}.html${query && `?${query}`}`),
        type: "popup",
        width: 500,
        height: 600
    });
}

api.runtime.onMessage.addListener((message) => {
    if (message.type === "open-settings") {
        openWindow("settings");
    } else if (message.type === "prompt") {
        // The selection can be long, so it goes through storage; prompt.js removes it.
        api.storage.local.set({ selectionText: message.selectionText }).then(() => openWindow("prompt", { promptText: message.promptText }));
    } else if (message.type === "translate") {
        openWindow("translate", { promptText: message.promptText });
    }
});
