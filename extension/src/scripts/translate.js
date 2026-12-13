const LANGUAGE_NAMES = {
    en: "English",
    tr: "Turkish",
    es: "Spanish",
    fr: "French",
    de: "German",
    ku: "Kurdish",
    ja: "Japanese",
    zh: "Chinese",
    ru: "Russian"
};

async function translate() {
    const promptText = new URLSearchParams(window.location.search).get("promptText") || "";
    const { selectionText, llmProvider, apikey, targetLanguage } = await api.storage.local.get(["selectionText", "llmProvider", "apikey", "targetLanguage"]);
    await api.storage.local.remove("selectionText");

    // What the user typed wins; otherwise translate what they selected.
    const text = promptText || selectionText;
    if (!text) {
        throw new Error("Nothing to translate. Select some text on the page, or type something.");
    }
    const language = LANGUAGE_NAMES[targetLanguage] ?? "English";
    return callLlm({
        provider: llmProvider,
        apikey,
        systemPrompt: `Translate the user's text to ${language}. Respond only with the translation, no explanations.`,
        userMessages: [text]
    });
}

showResult(document.getElementById("translate-output"), "Translating…", translate);
