// Shared by prompt.js and translate.js.

const LLM_PROVIDERS = {
    openai: {
        endpoint: "https://api.openai.com/v1/chat/completions",
        model: "gpt-4o-mini"
    },
    mistralai: {
        endpoint: "https://api.mistral.ai/v1/chat/completions",
        model: "mistral-small-latest"
    },
    claude: {
        endpoint: "https://api.anthropic.com/v1/messages",
        model: "claude-haiku-4-5-20251001"
    }
};

async function callLlm({ provider, apikey, systemPrompt, userMessages }) {
    if (!apikey) {
        throw new Error("No API key configured. Open Settings and add one.");
    }

    const config = LLM_PROVIDERS[provider];
    if (!config) {
        throw new Error("No LLM provider chosen. Open Settings and pick one.");
    }

    // Providers reject empty messages, e.g. when nothing is selected.
    const messages = userMessages.filter(Boolean).map((content) => ({ role: "user", content }));

    return provider === "claude"
        ? callClaude(config, apikey, systemPrompt, messages)
        : callOpenAiCompatible(config, provider, apikey, systemPrompt, messages);
}

// Shows the text `work` resolves to, with a button to copy it. A reply must not be able to add HTML to the
// page: it is shown as text, or with `markdown` as elements that markdown.js creates itself.
async function showResult(output, waiting, work, { markdown = false } = {}) {
    output.textContent = waiting;
    const renderer = markdown ? import("./markdown.js").catch(() => undefined) : undefined;
    try {
        const text = await work();
        const render = text && (await renderer)?.renderMarkdown;
        if (render) {
            output.classList.add("markdown");
            output.replaceChildren(...render(text));
            for (const block of output.querySelectorAll(".code")) {
                const button = document.createElement("button");
                button.className = "copy-code";
                button.textContent = "Copy";
                block.append(button);
                offerCopy(button, block.querySelector("code").textContent);
            }
        } else {
            output.textContent = text || "The answer was empty.";
        }
        if (text) {
            offerCopy(document.getElementById("copy-btn"), text);
        }
    } catch (err) {
        output.classList.add("error");
        output.textContent = `Error: ${err.message}`;
    }
}

function offerCopy(button, text) {
    button.hidden = false;
    button.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(text);
            button.textContent = "Copied";
        } catch {
            button.textContent = "Could not copy";
        }
        setTimeout(() => { button.textContent = "Copy"; }, 1500);
    });
}

async function callClaude(config, apikey, systemPrompt, messages) {
    const response = await fetch(config.endpoint, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "x-api-key": apikey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
        },
        body: JSON.stringify({
            model: config.model,
            max_tokens: 4096,
            system: systemPrompt || undefined,
            messages
        })
    });

    const data = await response.json();
    if (!response.ok) {
        throw new Error(data?.error?.message || `Claude request failed (${response.status})`);
    }
    return (data.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("");
}

async function callOpenAiCompatible(config, provider, apikey, systemPrompt, messages) {
    const conversation = [];
    if (systemPrompt) {
        conversation.push({ role: "system", content: systemPrompt });
    }

    conversation.push(...messages);

    const response = await fetch(config.endpoint, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "Authorization": `Bearer ${apikey}`
        },
        body: JSON.stringify({ model: config.model, messages: conversation })
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data?.error?.message || `${provider} request failed (${response.status})`);
    }

    return data.choices?.[0]?.message?.content ?? "";
}
