const params = new URLSearchParams(window.location.search);
const promptText = params.get("promptText") || "";

const output = document.getElementById("translate-output");

const LANGUAGE_NAMES = {
    en: "English",
    es: "Spanish",
    fr: "French",
    de: "German",
    ku: "Kurdish",
    ja: "Japanese",
    zh: "Chinese",
    ru: "Russian"
};

const SETTINGS_KEYS = ["useDefaultLlmProvider", "llmProvider", "apikey", "targetLanguage"];

browser.storage.local.get(SETTINGS_KEYS).then((settings) => {
    output.textContent = "Translating…";

    translateUserInput(promptText, settings).then((text) => {
        output.innerHTML = text ?? "";
    });
});

async function translateUserInput(promptText, settings) {
    if (settings.useDefaultLlmProvider || !settings.apikey) {
        return 'No LLM provider configured. Open Settings, uncheck "Use Default LLM Provider", pick a provider, and add an API key.';
    }

    if (!promptText) {
        return "Nothing to translate — type something first.";
    }

    const targetLanguage = LANGUAGE_NAMES[settings.targetLanguage] || settings.targetLanguage || "English";
    const systemPrompt = `Translate the user's text to ${targetLanguage}. Respond only with the translation, no explanations.`;

    try {
        return await callLlm({
            provider: settings.llmProvider,
            apikey: settings.apikey,
            systemPrompt,
            userMessages: [promptText]
        });
    } catch (err) {
        return `Error: ${err.message}`;
    }
}
