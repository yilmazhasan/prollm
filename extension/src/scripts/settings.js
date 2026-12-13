const settings = {
    systemPrompt: "",
    llmProvider: "mistralai",
    apikey: "",
    targetLanguage: "en"
};

api.storage.local.get(Object.keys(settings)).then((saved) => {
    for (const key in settings) {
        // Blank values were saved by older versions before anything was chosen.
        settings[key] = saved[key] || settings[key];
        document.getElementById(key).value = settings[key];
    }
});

document.getElementById("save-settings").addEventListener("click", async () => {
    for (const key in settings) {
        settings[key] = document.getElementById(key).value;
    }
    settings.apikey = settings.apikey.trim();
    await api.storage.local.set(settings);
    window.close();
});

document.getElementById("download-settings").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = "prollm-settings.json";
    link.click();

    URL.revokeObjectURL(url);
});

document.getElementById("close-settings").addEventListener("click", () => window.close());
