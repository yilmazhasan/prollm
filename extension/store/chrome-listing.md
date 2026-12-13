# Chrome Web Store listing

Upload `dist/prollm-chrome.zip` (`npm run package`). Images are in this folder. The answers shown in the screenshots are examples.

## Store listing

**Description**

Ask an AI model about the text you are reading, without copying it into another tab.

Select text on a page, open prollm and type your question, or click Translate. Nine languages are available, and you can translate text you type too.

• Works with OpenAI, Claude and Mistral
• Uses your own API key, which is sent only to the provider you choose
• Set a system prompt to control how answers are written
• Reads your selection only when you open it, not while you browse
• No account, analytics or ads
• Open source: https://github.com/yilmazhasan/prollm

You need an API key from OpenAI, Anthropic or Mistral. The provider bills you for what you use. prollm is not affiliated with these companies.

**Category:** Tools  **Language:** English

| Field | Value |
| --- | --- |
| Homepage URL | https://prollm.vercel.app |
| Support URL | https://prollm.vercel.app/support |
| Official URL | https://prollm.vercel.app, once verified in Google Search Console |
| Promo video | leave empty (optional) |
| Screenshots | `screenshot-1` to `screenshot-4` |
| Small promo tile | `promo-small.png` |
| Marquee promo tile | `promo-marquee.png` |

## Privacy

**Single purpose:** Ask an AI model about text the user selected on a page or typed, or translate it, using the AI provider they chose and their own API key.

| Permission | Reason |
| --- | --- |
| activeTab | Gives access to the current page only after the user opens the extension, to read the text they selected. |
| scripting | Runs one small function that returns the selected text when the user opens the extension. |
| contextMenus | Adds "Ask prollm" to the right-click menu for selected text. |
| storage | Keeps the user's settings (provider, API key, system prompt, language, theme) on their device. |
| Host permissions | Sends the user's request to the provider they chose: api.openai.com, api.anthropic.com or api.mistral.ai. No other hosts are contacted. |

**Remote code:** No. All code is in the package.

**Data usage:** tick *Authentication information* (the API key) and *Website content* (the selected text). Both leave the browser, to the
provider the user chose, and Chrome counts that even though we never receive them. Then certify all three statements.

**Privacy policy URL:** https://prollm.vercel.app/privacy
