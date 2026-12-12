import test from "node:test";
import assert from "node:assert/strict";

import { clarificationSuggestion, extractSuggestion, recommendTool, splitCandidates, toUserLine } from "../lib/suggest.js";
import { extractTurn, textOf } from "../lib/text.js";

test("textOf reads text blocks and nested message content", () => {
  assert.equal(textOf([{ type: "text", text: "第一段" }, { type: "text", text: "第二段" }]), "第一段\n第二段");
  assert.equal(textOf({ message: { content: [{ type: "text", text: "嵌套" }] } }), "嵌套");
});

test("extractTurn skips runtime context injected as a user message", () => {
  const events = [
    { type: "user/message", data: { turn: 2, message: { role: "user", content: [{ type: "text", text: "Time sampled while preparing turn 2, step 1: 2026-12-12T00:00:00+08:00" }] } } },
    { type: "user/message", data: { turn: 2, message: { role: "user", content: [{ type: "text", text: "这段品牌文案 AI 味太重" }] } } },
    { type: "assistant/message", data: { turn: 2, message: { content: [{ type: "text", text: "可以改写。" }] } } }
  ];
  assert.deepEqual(extractTurn(events, "2"), { user: "这段品牌文案 AI 味太重", assistant: "可以改写。" });
});

test("extractTurn prefers a completed assistant message over a streamed partial", () => {
  const events = [
    { type: "user/message", data: { turn: 3, message: { content: "帮我改写" } } },
    { type: "assistant/message", data: { turn: 3, stream: true, message: { content: [{ type: "text", text: "正在想" }] } } },
    { type: "assistant/message", data: { turn: 3, stream: false, message: { content: [{ type: "text", text: "改写完成" }] } } }
  ];
  assert.deepEqual(extractTurn(events, "3"), { user: "帮我改写", assistant: "改写完成" });
});

test("extractTurn picks the matching assistant answer and the user before it", () => {
  const events = [
    { type: "user/message", data: { turn: "1", content: "第一个问题" } },
    { type: "assistant/message", data: { turn: "1", message: { content: [{ type: "text", text: "第一个回答" }] } } },
    { type: "user/message", data: { turn: "2", content: "第二个问题" } },
    { type: "assistant/message", data: { turn: "2", message: { content: [{ type: "text", text: "第二个回答" }] } } }
  ];
  assert.deepEqual(extractTurn(events, "2"), { user: "第二个问题", assistant: "第二个回答" });
  assert.deepEqual(extractTurn(events, "1"), { user: "第一个问题", assistant: "第一个回答" });
});

test("prefixes are removed and a concrete next step survives", () => {
  assert.equal(toUserLine("下一步可以补 Qwen Edit 2509"), "补 Qwen Edit 2509");
  assert.equal(toUserLine("建议先跑 5 秒测试"), "先跑 5 秒测试");
  assert.equal(toUserLine("要不要我继续把这条链路接上"), "要，继续");
});

test("extractSuggestion prefers a concrete action over status prose", () => {
  const text = [
    "插件已经装好了。",
    "下一步可以重启 DSH，再刷新页面验证。",
    "这一步不用再改模型。"
  ].join("\n");
  const result = extractSuggestion({ assistant: text });
  assert.match(result, /重启 DSH/);
});

test("extractSuggestion hides when only completed status is present", () => {
  const result = extractSuggestion({ assistant: "已经装好了。已经跑通了。没有问题。" });
  assert.equal(result, "");
});

test("extractSuggestion hides a clarification question", () => {
  const result = extractSuggestion({ assistant: "我先确认一下：你说的游戏，应该是 Stranded 0.5.2 吧？你想先改哪一方面？" });
  assert.equal(result, "");
});

test("extractSuggestion ignores assistant narration", () => {
  const result = extractSuggestion({
    assistant: "我先确认了一下：你说的“新下载的游戏”，应该就是安装包里的那个 Stranded 0.5.2。"
  });
  assert.equal(result, "");
});

test("extractSuggestion still keeps an explicit next action after a status report", () => {
  const result = extractSuggestion({
    assistant: "插件已经装好了。\n接下来可以重启 DSH，再刷新页面验证。"
  });
  assert.match(result, /重启 DSH/);
});

test("skill names boost a candidate that mentions them", () => {
  const result = extractSuggestion({
    assistant: "接下来可以用 lieflat-less-ai-tone 把这段文案清理一遍。",
    catalog: { skills: [{ name: "lieflat-less-ai-tone", description: "去 AI 味" }], plugins: [] }
  });
  assert.match(result, /lieflat-less-ai-tone/);
});

test("splitCandidates drops code fences and keeps short prose", () => {
  const result = splitCandidates("```js\nconst a = 1;\n```\n下一步跑一次真实素材验证。");
  assert.equal(result.some((item) => item.includes("const a")), false);
  assert.equal(result.some((item) => item.includes("真实素材")), true);
});

test("clarification question recommends grill-me when installed", () => {
  const result = clarificationSuggestion({
    assistant: "我先确认一下：你想给 Stranded 加哪一类改造？中文体验、剧情还是玩法？",
    catalog: { skills: [{ name: "grilling", description: "追问澄清" }], plugins: [] }
  });
  assert.deepEqual(result, {
    text: "/grill-me 我的需求",
    tool: "grilling",
    label: "grill-me",
    command: "/grill-me"
  });
});

test("clarification question also accepts the user-invoked grill-me name", () => {
  const result = clarificationSuggestion({
    assistant: "你想先改哪一方面？",
    catalog: { skills: [{ name: "grill-me", description: "追问澄清" }], plugins: [] }
  });
  assert.equal(result?.tool, "grill-me");
  assert.equal(result?.text, "/grill-me 我的需求");
});

test("clarification survives the closing reassurance after several questions", () => {
  const result = clarificationSuggestion({
    assistant: [
      "先提醒一句：这个方向差别很大。",
      "1. 你想拍哪个城市？",
      "2. 你更想要故事还是画面？",
      "3. 你有没有必须出现的元素？",
      "想好了随时告诉我。"
    ].join("\n"),
    catalog: { skills: [{ name: "grilling", description: "追问澄清" }], plugins: [] }
  });
  assert.equal(result?.text, "/grill-me 我的需求");
});

test("clarification recognises the real Stranded question", () => {
  const result = clarificationSuggestion({
    assistant: "我先确认一下：你说的游戏就是安装包里的那个。你想给 Stranded 加哪一类「改变」？可多选，也可以直接说你的想法。",
    catalog: { skills: [{ name: "grilling", description: "追问澄清" }], plugins: [] }
  });
  assert.equal(result?.text, "/grill-me 我的需求");
});

test("recommendTool works even when the assistant is still asking a question", () => {
  const catalog = {
    skills: [
      { name: "office-pptx", description: "PPT" },
      { name: "lieflat-less-ai-tone", description: "去 AI 味" },
      { name: "dsh-comfyui-workflows", description: "ComfyUI" }
    ],
    plugins: []
  };
  assert.equal(
    recommendTool({ user: "我要做一份 10 页的《山西古建》汇报 PPT", assistant: "你想先做几页？", catalog }).command,
    "用 office-pptx 做一份 <主题> 的演示文稿"
  );
  assert.equal(
    recommendTool({ user: "这段品牌文案 AI 味太重", assistant: "文案在哪？", catalog }).command,
    "/lieflat-less-ai-tone 清理这段文案"
  );
  assert.equal(
    recommendTool({ user: "下一步用 K2 风格迁移", assistant: "先给参考图？", catalog }).command,
    "用 comfyui_workflow 跑风格迁移：参考图 <图>"
  );
});

test("普通 yes/no 问题不误判为 grilling", () => {
  const result = clarificationSuggestion({
    assistant: "你要现在继续吗？",
    catalog: { skills: [{ name: "grilling", description: "追问澄清" }], plugins: [] }
  });
  assert.equal(result, null);
});

test("讨论 footer/模型更新时不会被生图命令带偏", () => {
  const text = "用 comfyui_workflow 跑图生视频：<我的画面>，咱俩刚刚的话没有说任何生图文，但是你看刚刚你的回复后有个这，所以这次改完后先自己好好查一下。";
  const catalog = { skills: [{ name: "dsh-comfyui-workflows" }], plugins: [] };
  assert.equal(recommendTool({ user: text, catalog }), null);
  assert.equal(
    recommendTool({
      user: "你看我这还是原句问的AI味太浓，结果他不说下一步可以用插件反而是图片中的这个回答。用 comfyui_workflow 跑图生视频：<我的画面>",
      catalog
    }),
    null
  );
  assert.equal(
    recommendTool({ user: "接下来用 H3 跑一段图生视频。", catalog }).command,
    "用 comfyui_workflow 跑图生视频：<我的画面>"
  );
});

test("recommendTool picks an installed skill from the answer", () => {
  const catalog = {
    skills: [
      { name: "dsh-comfyui-workflows", description: "ComfyUI" },
      { name: "lieflat-less-ai-tone", description: "去 AI 味" }
    ],
    plugins: []
  };
  assert.deepEqual(
    recommendTool({ user: "接下来用 ComfyUI 工作流跑一张图。", catalog }),
    { tool: "dsh-comfyui-workflows", label: "comfyui_workflow", command: "用 comfyui_workflow 跑文生图：<我的画面>" }
  );
  assert.deepEqual(
    recommendTool({ user: "接下来用 lieflat-less-ai-tone 清理文案。", catalog }),
    { tool: "lieflat-less-ai-tone", label: "lieflat-less-ai-tone", command: "/lieflat-less-ai-tone 清理这段文案" }
  );
  assert.equal(recommendTool({ user: "接下来重启 DSH。", catalog }), null);
});

test("recommendTool narrows a ComfyUI suggestion to the right command shape", () => {
  const catalog = { skills: [{ name: "dsh-comfyui-workflows" }], plugins: [] };
  assert.equal(
    recommendTool({ user: "接下来用 H3 跑一段图生视频。", catalog }).command,
    "用 comfyui_workflow 跑图生视频：<我的画面>"
  );
  assert.equal(
    recommendTool({ user: "模型更新后帮我跑一张生图。", catalog }).command,
    "用 comfyui_workflow 跑文生图：<我的画面>"
  );
  assert.equal(
    recommendTool({ user: "接下来做 K2 风格迁移，参考这张图。", catalog }).command,
    "用 comfyui_workflow 跑风格迁移：参考图 <图>"
  );
});
