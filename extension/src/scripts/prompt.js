function closeExt() {
  // TODO on exit from popup
  browser.storage.local.remove("selectionText");
}

window.addEventListener("unload", closeExt);


// User prompt
const params = new URLSearchParams(window.location.search);
const promptText = params.get("promptText") || "";

const output = document.getElementById("prompt-output");

const SETTINGS_KEYS = ["systemPrompt", "useDefaultLlmProvider", "llmProvider", "apikey"];

browser.storage.local.get(["selectionText", ...SETTINGS_KEYS]).then((result) => {
    const selectionText = result.selectionText || "";
    output.textContent = "Prompting...";

    promptUserInput(promptText, selectionText, result).then((htmlStr) => {
        output.innerHTML = htmlStr ?? "";
    });
});

function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
}

async function promptUserInput(promptText, selectionText, settings) {
    if (settings.useDefaultLlmProvider || !settings.apikey) {
        return '<p class="error">No LLM provider configured. Open Settings, uncheck "Use Default LLM Provider", pick a provider, and add an API key.</p>';
    }

    const userMessages = [selectionText, promptText];
    if (!promptText) {
        return '<p class="error">Nothing to prompt with — type something or select text on the page first.</p>';
    }

    try {
        const responseText = await callLlm({
            provider: settings.llmProvider,
            apikey: settings.apikey,
            systemPrompt: settings.systemPrompt,
            userMessages
        });

        return `<p>${escapeHtml(responseText).replace(/\n/g, "<br>")}</p>`;
    } catch (err) {
        return `<p class="error">Error: ${escapeHtml(err.message)}</p>`;
    }
}
