async function prompt() {
    const promptText = new URLSearchParams(window.location.search).get("promptText") || "";
    const { selectionText = "", ...settings } = await api.storage.local.get(["selectionText", "systemPrompt", "llmProvider", "apikey"]);
    await api.storage.local.remove("selectionText");

    if (!promptText) {
        throw new Error("Nothing to prompt with. Type something first.");
    }
    return callLlm({ ...settings, provider: settings.llmProvider, userMessages: [selectionText, promptText] });
}

showResult(document.getElementById("prompt-output"), "Prompting…", prompt, { markdown: true });
