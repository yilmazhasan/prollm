import { ask, commandFor, PROVIDERS } from './llm.js';
import { renderMarkdown } from './markdown.js';

const $ = (id) => document.getElementById(id);
const settings = $('settings');
const log = $('log');
const prompt = $('prompt');
const keys = {}; // One per provider, only in memory: gone when the page is closed or reloaded.
let provider = 'openai';
let messages = []; // The conversation as it is sent: { role, content }.
let running;

function options() {
  const temperature = $('temperature').value.trim();
  return {
    provider,
    key: $('key').value.trim(),
    model: $('model').value.trim() || PROVIDERS[provider].model,
    system: $('system').value.trim(),
    temperature: temperature === '' ? undefined : Number(temperature),
  };
}

function showCommand() {
  // A first message is one question; after that it takes a chat.
  const single = messages.length === 0;
  $('command').textContent = commandFor({ ...options(), prompt: single ? prompt.value.trim() || 'your question' : undefined });
  $('command-label').textContent = single ? 'The same thing in your terminal' : 'Chat like this in your terminal';
  $('setup').textContent = PROVIDERS[provider].init;
}

function switchProvider() {
  keys[provider] = $('key').value;
  provider = settings.elements.provider.value;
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

function copyButton(className, text) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = 'Copy';
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Copy failed';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1500);
  });
  return button;
}

/** Runs `change`, and keeps the newest text in view unless the reader has scrolled up. */
function following(change) {
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  change();
  if (atEnd) log.scrollTop = log.scrollHeight;
}

function addMessage(role, name, detail = '') {
  const item = document.createElement('article');
  item.className = `message ${role}`;
  const who = document.createElement('p');
  who.className = 'who';
  const bold = document.createElement('b');
  bold.textContent = name;
  who.append(bold, detail);
  const body = document.createElement('div');
  body.className = role === 'user' ? 'body' : 'body markdown';
  item.append(who, body);
  following(() => log.append(item));
  return { item, who, body };
}

const ENDINGS = {
  length: 'Cut off at the token limit.',
  max_tokens: 'Cut off at the token limit.',
  refusal: 'The model declined to answer. This message is left out of the conversation.',
  content_filter: "Stopped by the provider's content filter.",
};

async function send() {
  const request = options();
  const text = prompt.value.trim();
  for (const [id, value, missing] of [['key', request.key, 'Enter your API key first.'], ['prompt', text, 'Write a message first.']]) {
    if (!value) {
      status(missing, true);
      $(id).focus();
      return;
    }
  }

  const run = (running = new AbortController());
  const { label } = PROVIDERS[request.provider];
  const question = addMessage('user', 'You');
  question.body.textContent = text;
  log.scrollTop = log.scrollHeight;
  const reply = addMessage('assistant', label, request.model);
  prompt.value = '';
  $('send').textContent = 'Stop';
  $('new-chat').hidden = false;
  log.setAttribute('aria-busy', 'true'); // Read the answer out once, not piece by piece.
  status(`Waiting for ${label}…`);

  let answer = '';
  let frame;
  const draw = () => {
    frame = undefined;
    following(() => reply.body.replaceChildren(...renderMarkdown(answer)));
  };
  let stop;
  let problem;
  try {
    stop = await ask({ ...request, messages: [...messages, { role: 'user', content: text }] }, {
      signal: run.signal,
      onText: (piece) => {
        answer += piece;
        if (running === run) status('Answering…');
        frame ??= requestAnimationFrame(draw); // At most once per frame, however fast it arrives.
      },
    });
  } catch (err) {
    problem = err;
  }
  cancelAnimationFrame(frame);
  if (running !== run) return; // "New chat" was pressed meanwhile.
  running = undefined;
  $('send').textContent = 'Send';

  if (answer.trim()) {
    draw();
    following(() => {
      reply.who.append(copyButton('quiet', answer));
      for (const block of reply.body.querySelectorAll('.code')) block.append(copyButton('copy', block.querySelector('code').textContent));
    });
    // What was shown stays part of the conversation, even if it was cut short.
    if (stop !== 'refusal') messages.push({ role: 'user', content: text }, { role: 'assistant', content: answer });
  } else {
    // Nothing came back: take the message out again, so it can be changed and resent.
    reply.item.remove();
    question.item.remove();
    if (!prompt.value) prompt.value = text;
    $('new-chat').hidden = messages.length === 0 && !log.hasChildNodes();
  }
  log.removeAttribute('aria-busy');
  if (problem?.name === 'AbortError') status('Stopped.');
  else if (problem) status(problem.message, true);
  else status(ENDINGS[stop] ?? (answer.trim() ? '' : 'The answer was empty.'), stop in ENDINGS || !answer.trim());
  showCommand();
}

function newChat() {
  const run = running;
  running = undefined;
  run?.abort();
  messages = [];
  log.replaceChildren();
  log.removeAttribute('aria-busy');
  $('send').textContent = 'Send';
  $('new-chat').hidden = true;
  status('');
  showCommand();
  prompt.focus();
}

$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if (running) running.abort();
  else send();
});
settings.addEventListener('submit', (event) => event.preventDefault());
settings.addEventListener('input', (event) => (event.target.name === 'provider' ? switchProvider() : showCommand()));
prompt.addEventListener('input', showCommand);

// On a touch keyboard Enter is the only way to start a new line, so there only the button sends.
const touch = matchMedia('(pointer: coarse)').matches;
$('send-hint').hidden = touch;
prompt.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || (touch && !event.ctrlKey && !event.metaKey)) return;
  event.preventDefault();
  if (!running) send();
});
$('new-chat').addEventListener('click', newChat);

switchProvider();
