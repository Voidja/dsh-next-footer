/**
 * Host side of dsh-next-footer.
 *
 * One local HTTP route serves the footer. It reads the finished turn from the
 * live session, asks the current session model for one short next message when
 * possible, and falls back to a grounded rule-based extraction. The browser
 * never talks to a model directly and never receives a provider key.
 */

import { createHash } from "node:crypto";
import { collectCatalog, clearCatalogCache } from "./catalog.js";
import { clarificationSuggestion, extractSuggestion, isMetaConversation, recommendTool } from "./suggest.js";
import { extractTurn } from "./text.js";

export const name = "dsh-next-footer";
export const inject = ["webServer"];

const ROUTE_PATH = "/api/dsh-next-footer";
const CACHE_TTL_MS = 10 * 60_000;
const EMPTY_TTL_MS = 2 * 60_000;
const CACHE_MAX = 300;

const cache = new Map();
const inflight = new Map();

function json(res, status, payload) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(body);
}

function localOnly(req) {
  const address = req.socket?.remoteAddress ?? "";
  return address === "" || address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function short(value, max) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max) : text;
}

function catalogPrompt(catalog) {
  const skills = catalog.skills.slice(0, 60).map((item) => `- ${item.name}: ${item.description}`).join("\n") || "- （无）";
  const plugins = catalog.plugins.slice(0, 40).map((item) => `- ${item.name}: ${item.description}`).join("\n") || "- （无）";
  return [
    "你是 DSH 的“下一句”推荐器。",
    "只输出一句用户接下来最可能发送的中文消息，4-24 个汉字，不要解释、不要引号、不要 Markdown、不要编号。",
    "必须是用户口吻的动作指令，不要复述助手刚才做了什么，不要写“我先确认/你说的/这一步”。",
    "优先使用真实已安装的技能或插件；不要编造未安装的工具、链接或命令。",
    "如果助手在向用户提问、等待用户回答、被用户中断，或回答只是完成汇报，只输出空行。",
    "",
    "已安装技能：",
    skills,
    "",
    "已安装插件：",
    plugins
  ].join("\n");
}

function sanitizeModelLine(text) {
  let line = String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\r/g, "")
    .split("\n")
    .map((item) => item.trim())
    .filter((item) => item !== "")[0] ?? "";
  line = line
    .replace(/^[-*•\d.、\s]+/, "")
    .replace(/^["'“”‘’《》]+|["'“”‘’《》]+$/g, "")
    .replace(/^(?:建议(?:你)?|下一步|接下来|推荐(?:你)?)\s*[:：,，]?\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(?:我(?:先|再|已经|来|去|看|确认|翻|查|找|想)|你说的|根据|刚才|目前|现在|这一步|以上)/.test(line)) return "";
  if (/[?？]\s*$/.test(line)) return "";
  if (line.length < 4) return "";
  if (line.length > 56) {
    const cut = line.slice(0, 56);
    const last = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf(","), cut.lastIndexOf("。"), cut.lastIndexOf("；"));
    line = (last >= 20 ? cut.slice(0, last) : "").trim();
  }
  if (line.length > 56) return "";
  if (/^(?:无|没有|不需要|暂无|空行)$/.test(line)) return "";
  return line;
}

async function modelSuggestion(ctx, { provider, model, user, assistant, catalog }) {
  if (provider === "" || model === "") return "";
  const llm = ctx.get?.("llm");
  if (llm === undefined || typeof llm.stream !== "function") return "";
  let createUserMessage;
  try {
    ({ createUserMessage } = await import("@deepseek-ai/dsh-llm"));
  } catch {
    return "";
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const messages = [
    createUserMessage({
      content: [
        {
          type: "text",
          text: `用户上一问：${short(user, 1800) || "（无）"}\n\n助手最终回答：${short(assistant, 7000)}`
        }
      ],
      source: { kind: "plugin", plugin: "dsh-next-footer" }
    })
  ];
  let text = "";
  try {
    for await (const chunk of llm.stream({
      provider,
      model,
      messages,
      system: catalogPrompt(catalog),
      maxTokens: 120,
      signal: controller.signal
    })) {
      if (chunk?.type === "text-delta") {
        text += chunk.text ?? "";
        if (text.length > 4000) break;
        continue;
      }
      if (chunk?.type === "finish") {
        const reason = chunk.reason?.kind;
        if (reason === "error" || reason === "aborted") return "";
      }
    }
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
  return sanitizeModelLine(text);
}

async function readTurn(ctx, sessionId, turn) {
  const sessions = ctx.get?.("sessions");
  if (sessions === undefined || typeof sessions.get !== "function") return { user: "", assistant: "" };
  let session;
  try {
    session = sessions.get(sessionId);
  } catch {
    return { user: "", assistant: "" };
  }
  if (session === undefined || session === null) return { user: "", assistant: "" };
  let events = [];
  try {
    events = session.eventsSnapshot ?? session.events ?? session.messages ?? session.transcript ?? [];
  } catch {
    events = [];
  }
  if (!Array.isArray(events)) return { user: "", assistant: "" };
  return extractTurn(events, turn);
}

function cacheKey(sessionId, turn, provider, model, assistantText = "", userText = "") {
  return createHash("sha1")
    .update(`${sessionId}\u0000${turn}\u0000${provider}\u0000${model}\u0000${assistantText}\u0000${userText}`)
    .digest("hex");
}

async function readJsonBody(req, limit = 240_000) {
  return await new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw === "" ? {} : JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function pruneCache() {
  const now = Date.now();
  for (const [key, value] of cache) {
    if (now - value.at > value.ttl) cache.delete(key);
  }
  while (cache.size > CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first === undefined) break;
    cache.delete(first);
  }
}

async function resolveSuggestion(ctx, input) {
  const suppliedAssistant = typeof input.assistantText === "string" ? input.assistantText.trim() : "";
  const suppliedUser = typeof input.userText === "string" ? input.userText.trim() : "";
  const key = cacheKey(input.sessionId, input.turn, input.provider, input.model, suppliedAssistant, suppliedUser);
  const hit = cache.get(key);
  if (hit !== undefined && Date.now() - hit.at < hit.ttl) return hit;
  const running = inflight.get(key);
  if (running !== undefined) return running;

  const task = (async () => {
    let user = suppliedUser;
    let assistant = suppliedAssistant;
    if (assistant === "" || user === "") {
      const turnText = await readTurn(ctx, input.sessionId, input.turn);
      if (assistant === "") assistant = turnText.assistant;
      if (user === "") user = turnText.user;
    }
    if (assistant.trim() === "") return { text: "", source: "none", at: Date.now(), ttl: EMPTY_TTL_MS };
    if (isMetaConversation(user)) return { text: "", source: "none", at: Date.now(), ttl: EMPTY_TTL_MS };
    const catalog = await collectCatalog(ctx);
    // A clear tool intent is useful even when the assistant is still asking a
    // clarifying question ("做几页 PPT?"). Do not gate it behind the generic
    // sentence extractor, which intentionally returns empty on question turns.
    const hint = recommendTool({ assistant, user, catalog });
    if (hint !== null) {
      return {
        text: hint.command,
        tool: hint.tool,
        label: hint.label,
        command: hint.command,
        source: "rules",
        at: Date.now(),
        ttl: CACHE_TTL_MS
      };
    }
    const clarification = clarificationSuggestion({ assistant, user, catalog });
    if (clarification !== null) {
      return { ...clarification, source: "rules", at: Date.now(), ttl: CACHE_TTL_MS };
    }
    let text = await modelSuggestion(ctx, { ...input, user, assistant, catalog });
    let source = text === "" ? "rules" : "model";
    if (text === "") text = extractSuggestion({ assistant, user, catalog });
    if (text === "") return { text: "", source: "none", at: Date.now(), ttl: EMPTY_TTL_MS };
    return {
      text,
      source,
      tool: "",
      label: "",
      command: "",
      at: Date.now(),
      ttl: CACHE_TTL_MS
    };
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, task);
  const value = await task;
  pruneCache();
  cache.set(key, value);
  return value;
}

async function handle(ctx, req, res) {
  if (!localOnly(req)) {
    json(res, 403, { ok: false, error: "loopback only" });
    return;
  }
  if (req.method !== "GET" && req.method !== "POST") {
    json(res, 405, { ok: false, error: "GET or POST only" });
    return;
  }
  let url;
  try {
    url = new URL(req.url ?? ROUTE_PATH, "http://localhost");
  } catch {
    json(res, 400, { ok: false, error: "bad url" });
    return;
  }
  let body = {};
  if (req.method === "POST") {
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { ok: false, error: String(error?.message ?? error).slice(0, 200) });
      return;
    }
  }
  const sessionId = short(url.searchParams.get("sessionId") ?? body.sessionId, 200);
  const turn = short(url.searchParams.get("turn") ?? body.turn, 120);
  const provider = short(url.searchParams.get("provider") ?? body.provider, 120);
  const model = short(url.searchParams.get("model") ?? body.model, 160);
  const assistantText = short(body.assistantText ?? body.assistant, 20_000);
  const userText = short(body.userText ?? body.user, 4_000);
  if (sessionId === "") {
    json(res, 400, { ok: false, error: "sessionId required" });
    return;
  }
  resolveSuggestion(ctx, { sessionId, turn, provider, model, assistantText, userText })
    .then((value) => {
      json(res, 200, {
        ok: true,
        text: value.text,
        source: value.source,
        tool: value.tool ?? "",
        label: value.label ?? "",
        command: value.command ?? ""
      });
    })
    .catch((error) => {
      json(res, 500, { ok: false, error: String(error?.message ?? error).slice(0, 400) });
    });
}

export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "exact",
        path: ROUTE_PATH,
        handler: (req, res) => handle(ctx, req, res)
      }),
    "dsh-next-footer: route"
  );

  try {
    if (typeof ctx.on === "function") {
      ctx.effect(
        () =>
          ctx.on("skills/change", () => {
            cache.clear();
            clearCatalogCache();
          }),
        "dsh-next-footer: skills invalidation"
      );
    }
  } catch {
    // Optional event; the TTL still refreshes the catalog.
  }
}
