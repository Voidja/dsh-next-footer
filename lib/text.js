/**
 * Conversation event text extraction.
 *
 * The host exposes `session.events` as an append-only event stream. The exact
 * event envelope is version dependent, so this module deliberately reads the
 * common shapes (type/kind, data.message, content blocks) instead of assuming
 * one private schema. It is pure and unit tested; no harness imports.
 */

const TEXT_KEYS = ["text", "content", "message", "blocks", "value"];

export function eventType(event) {
  if (event === null || typeof event !== "object") return "";
  return String(event.type ?? event.kind ?? event.name ?? "");
}

export function textOf(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts = [];
    for (const item of value) {
      const text = textOf(item, depth + 1).trim();
      if (text !== "") parts.push(text);
    }
    return parts.join("\n");
  }
  if (typeof value === "object") {
    if (typeof value.text === "string") return value.text;
    for (const key of TEXT_KEYS) {
      if (key in value) {
        const text = textOf(value[key], depth + 1).trim();
        if (text !== "") return text;
      }
    }
  }
  return "";
}

function eventData(event) {
  if (event === null || typeof event !== "object") return {};
  return event.data !== null && typeof event.data === "object" ? event.data : event;
}

function eventTurn(event, data) {
  const raw = data.turn ?? event.turn ?? data.message?.turn ?? event.message?.turn;
  return raw === undefined || raw === null ? "" : String(raw);
}

function messageText(data) {
  if (data === null || typeof data !== "object") return "";
  return textOf(data.message ?? data.content ?? data.blocks ?? data).trim();
}

const INJECTED_USER_RE = /^(?:Time sampled while preparing|Current runtime context|Browser time zone for this request|The following skills are available|A skill is a reusable|Instructions from:)/i;

export function isInjectedUserText(text) {
  const value = String(text ?? "").trim();
  return value !== "" && (INJECTED_USER_RE.test(value) || /<system-reminder>/i.test(value));
}

/**
 * Read one turn's user question and final assistant answer.
 * @param {Array<unknown>} events
 * @param {string|number} [turn]
 * @returns {{ user: string, assistant: string }}
 */
export function extractTurn(events, turn) {
  const list = Array.isArray(events) ? events : [];
  const wanted = turn === undefined || turn === null ? "" : String(turn);
  const messages = [];

  for (let index = 0; index < list.length; index += 1) {
    const event = list[index];
    const type = eventType(event);
    const data = eventData(event);
    const text = messageText(data);
    if (text === "") continue;

    if (type.includes("user/message") || type === "user") {
      if (!isInjectedUserText(text)) {
        messages.push({ role: "user", text, turn: eventTurn(event, data), index, stream: false });
      }
      continue;
    }
    if (type.includes("assistant/message") || type === "assistant") {
      const stream = data.stream === true || data.message?.stream === true;
      messages.push({ role: "assistant", text, turn: eventTurn(event, data), index, stream });
    }
  }

  let answerIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const item = messages[index];
    if (item.role !== "assistant" || item.stream) continue;
    if (wanted !== "" && item.turn !== "" && item.turn !== wanted) continue;
    answerIndex = index;
    break;
  }
  if (answerIndex < 0) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const item = messages[index];
      if (item.role !== "assistant") continue;
      if (wanted !== "" && item.turn !== "" && item.turn !== wanted) continue;
      answerIndex = index;
      break;
    }
  }
  if (answerIndex < 0) return { user: "", assistant: "" };

  const assistant = messages[answerIndex]?.text ?? "";
  let user = "";
  for (let index = answerIndex - 1; index >= 0; index -= 1) {
    if (messages[index].role === "user") {
      user = messages[index].text;
      break;
    }
  }
  return { user, assistant };
}

export function extractLastAnswer(events) {
  return extractTurn(events, undefined).assistant;
}
