// Shared LLM client used by prompt.js and translate.js.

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

function appendSystemPrompt(systemPrompt) {
    return `
        ${systemPrompt}
        ---
        **Output format**: Always have an HTML tag surroinding
    `
}

function getUserMessagesList(userMessages) {
    return userMessages.map(userMessage => ({ role: "user", content: userMessage }))
}

async function callLlm({ provider, apikey, systemPrompt, userMessages }) {
    const config = LLM_PROVIDERS[provider];

    if (!config) {
        throw new Error(`Unknown LLM provider: ${provider}`);
    }

    if (!apikey) {
        throw new Error("No API key configured. Open Settings and add one.");
    }

    if (provider === "claude") {
        return callClaude(config, apikey, systemPrompt, userMessages);
    }

    const modifiedSystemPrompt = appendSystemPrompt(systemPrompt);

    const conversation = getUserMessagesList(userMessages);

    return callOpenAiCompatible(config, provider, apikey, modifiedSystemPrompt, conversation);
}

async function callClaude(config, apikey, systemPrompt, conversation) {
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
            max_tokens: 1024,
            system: systemPrompt || undefined,
            messages: conversation
        })
    });

    const data = await response.json();
    if (!response.ok) {
        throw new Error(data?.error?.message || `Claude request failed (${response.status})`);
    }
    return data.content?.[0]?.text ?? "";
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
