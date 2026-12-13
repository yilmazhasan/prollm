// settings dict
const settings = {
  systemPrompt: "",
  useDefaultLlmProvider: true,
  llmProvider: "",
  apikey: "",
  targetLanguage: ""
};

function updateProviderFieldsVisibility() {
  const useDefault = document.getElementById("useDefaultLlmProvider").checked;
  document.getElementById("provider-fields").classList.toggle("hidden", useDefault);
}

// Load settings from local storage
browser.storage.local.get(Object.keys(settings)).then((result) => {
    console.log("Loaded settings:", result);
  Object.assign(settings, result);

  for(const key in settings) {
    const input = document.getElementById(key);
    if(input) {
      if(input.type === "checkbox") {
        input.checked = settings[key];
      } else {
        input.value = settings[key];
      }
    }
  }

  updateProviderFieldsVisibility();
});

document.getElementById("useDefaultLlmProvider").addEventListener("change", updateProviderFieldsVisibility);

function closeExt() {
  // TODO on exit from settings
}

window.addEventListener("unload", closeExt);

// Save settings to local storage
function saveSettings() {
    console.log("Saving settings:", settings);
  browser.storage.local.set(settings);
}

// Event listeners for settings buttons
document.getElementById("close-settings").addEventListener("click", () => {
  window.close();
});

document.getElementById("download-settings").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = "prompt-llm-settings.json";
  link.click();

  URL.revokeObjectURL(url);
});

document.getElementById("save-settings").addEventListener("click", (e) => {

    for(const key in settings) {
        const input = document.getElementById(key);
        if(input) {
            if(input.type === "checkbox") {
                settings[key] = input.checked;
            } else {
                settings[key] = input.value;
            }
        }
    }

  // Save settings to local storage
  saveSettings();

  window.close();
});
