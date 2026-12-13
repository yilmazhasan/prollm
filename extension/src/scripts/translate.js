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
    const { llmProvider, apikey, targetLanguage } = await api.storage.local.get(["llmProvider", "apikey", "targetLanguage"]);

    if (!promptText) {
        throw new Error("Nothing to translate. Type something first.");
    }
    const language = LANGUAGE_NAMES[targetLanguage] ?? "English";
    return callLlm({
        provider: llmProvider,
        apikey,
        systemPrompt: `Translate the user's text to ${language}. Respond only with the translation, no explanations.`,
        userMessages: [promptText]
    });
}

showResult(document.getElementById("translate-output"), "Translating…", translate);
