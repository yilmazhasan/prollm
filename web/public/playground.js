import { ask, commandFor, PROVIDERS } from './llm.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const keys = {}; // One per provider, only in memory: gone when the page is closed or reloaded.
let provider = 'openai';
let running;

const providerNow = () => form.elements.provider.value;

function request() {
  const temperature = $('temperature').value.trim();
  return {
    provider,
    key: $('key').value.trim(),
    model: $('model').value.trim() || PROVIDERS[provider].model,
    system: $('system').value.trim(),
    temperature: temperature === '' ? undefined : Number(temperature),
    prompt: $('prompt').value.trim(),
  };
}

function showCommand() {
  const { prompt, ...rest } = request();
  $('command').textContent = commandFor({ ...rest, prompt: prompt || 'your prompt' });
  $('setup').textContent = PROVIDERS[provider].init;
}

function switchProvider() {
  keys[provider] = $('key').value;
  provider = providerNow();
  $('key').value = keys[provider] ?? '';
  $('model').value = PROVIDERS[provider].model;
  $('key-label').textContent = `${PROVIDERS[provider].label} API key`;
  $('temperature-field').hidden = !PROVIDERS[provider].temperature;
  showCommand();
}

function status(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

const ENDINGS = {
  length: 'Cut off at the token limit.',
  max_tokens: 'Cut off at the token limit.',
  refusal: 'The model declined to answer this prompt.',
  content_filter: "Stopped by the provider's content filter.",
};

async function run() {
  const options = request();
  for (const [id, missing] of [['key', 'Enter your API key first.'], ['prompt', 'Write a prompt first.']]) {
    if (!options[id]) {
      status(missing, true);
      $(id).focus();
      return;
    }
  }
  running = new AbortController();
  $('run').textContent = 'Stop';
  $('answer').textContent = '';
  $('copy-answer').hidden = true;
  status(`Waiting for ${PROVIDERS[options.provider].label}…`);
  try {
    const stop = await ask(options, {
      signal: running.signal,
      onText: (text) => {
        $('answer').append(text); // A text node: an answer can never become HTML.
        status('Answering…');
      },
    });
    status(ENDINGS[stop] ?? ($('answer').textContent ? 'Done.' : 'The answer was empty.'), stop in ENDINGS);
  } catch (err) {
    if (err.name === 'AbortError') status('Stopped.');
    else status(err.message, true);
  } finally {
    running = undefined;
    $('run').textContent = 'Run';
    $('copy-answer').hidden = !$('answer').textContent;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (running) running.abort();
  else run();
});
form.addEventListener('input', (event) => (event.target.name === 'provider' ? switchProvider() : showCommand()));
$('prompt').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !running) form.requestSubmit();
});
$('copy-answer').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('answer').textContent);
    status('Copied.');
  } catch {
    status('The browser did not allow copying.', true);
  }
});

switchProvider();
