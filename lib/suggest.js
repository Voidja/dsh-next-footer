/**
 * Grounded, no-tool next-step extraction.
 *
 * This is the deterministic fallback used when the optional model call is
 * unavailable. It never invents a skill or a plugin: it only re-phrases a
 * concrete next action that the assistant already stated. If no such action
 * exists it returns an empty string, and the footer stays hidden.
 *
 * The hard part is not "find the next sentence", it is "do not turn a status
 * report or a question back to the user into a fake next action". The checks
 * below are deliberately conservative: a missing footer is cheaper than a
 * wrong footer the user has to ignore every turn.
 */

const PREFIX_RE =
  /^(?:我\s*)?(?:建议(?:你)?|下一步(?:可以|建议|先)?|接下来(?:可以|建议|先)?|可以|不妨|不如|试试(?:看)?)\s*[:：,，]?\s*/i;
const EXPLICIT_NEXT_RE = /(?:下一步|接下来|建议(?:你)?|可以(?:先)?|不妨|要不要我)/;
const STRONG_NEXT_RE = /(?:下一步|接下来|建议(?:你)?|不妨)/;
const NARRATION_RE = /^(?:我(?:先|再|已经|来|去|看|确认|翻|查|找|想|把|给)|你说的|根据|从|经过|刚才|目前|现在|这一步|以上|上面|这些|上述)/;
const DONE_RE = /(?:已经|已完成|已装好|已安装|已跑通|已通过|已生成|已修复|成功(?:了)?|搞定了|没问题的)/;
const DONE_END_RE = /(?:完成|搞定|结束|没有其他|就到这里|到此为止)[。！!]?\s*$/;
const ASK_RE = /^(?:要不要我|需要我|要我|是否需要我)/;
const ACTION_RE =
  /(?:跑|装|下|试|补|改|检查|对比|生成|打开|重启|更新|整理|写|做|看|验证|复测|导入|导出|保存|复制|迁移|压测|修|加|删|换|选|确认|回复|发|填|备份|测试|执行|继续)/;
const QUESTION_END_RE = /[?？]\s*$/;

function stripMarkdown(value) {
  return String(value ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_~#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitCandidates(text) {
  const clean = stripMarkdown(text);
  const lines = clean
    .split(/\n+|(?<=[。！？!?；;])\s*/)
    .map((line) => line.replace(/^[\s\-•*\d.、]+/, "").trim())
    .filter((line) => line.length >= 6 && line.length <= 140);
  return lines;
}

function catalogNames(catalog) {
  const names = [];
  for (const skill of catalog?.skills ?? []) {
    if (skill && typeof skill.name === "string" && skill.name.trim() !== "") names.push(skill.name.trim());
  }
  for (const plugin of catalog?.plugins ?? []) {
    if (plugin && typeof plugin.name === "string" && plugin.name.trim() !== "") names.push(plugin.name.trim());
  }
  return [...new Set(names)];
}

function isQuestionOnly(assistant) {
  if (STRONG_NEXT_RE.test(assistant)) return false;
  const clean = stripMarkdown(assistant).replace(/\s+/g, " ").trim();
  if (clean === "") return false;
  // Asking several questions and then adding "想好了随时告诉我" is still a
  // clarification turn. Looking only at the final punctuation missed that.
  const questionCount = (clean.match(/[?？]/g) ?? []).length;
  if (questionCount >= 1) return true;
  return /(?:要不要我|需要我|你想|你要|请选择|选哪)[^。！？!?]*[?？]?\s*$/.test(clean);
}

function isCompletedOnly(assistant) {
  return DONE_END_RE.test(stripMarkdown(assistant)) && !EXPLICIT_NEXT_RE.test(assistant);
}

function scoreCandidate(candidate, names) {
  let score = 0;
  const clean = candidate.replace(PREFIX_RE, "").trim();
  // A suggestion has to be an instruction, not the assistant narrating what
  // it just did. Narration is the main source of the "every turn" noise.
  if (NARRATION_RE.test(candidate)) score -= 12;
  if (QUESTION_END_RE.test(candidate) && !/(?:要不要|是否|需要我)/.test(candidate)) score -= 8;
  if (/^(?:下一步|接下来|建议(?:你)?|可以(?:先)?|不妨|试试|先)/.test(candidate)) score += 9;
  if (ACTION_RE.test(clean)) score += 4;
  if (names.some((name) => name.length >= 4 && candidate.toLowerCase().includes(name.toLowerCase()))) score += 5;
  if (/你要不要|要不要我|需要我|是否要|要我|要不要.*(?:继续|往下|再)/.test(candidate)) score += 9;
  if (DONE_RE.test(candidate) && !/(?:下一步|接下来|建议)/.test(candidate)) score -= 9;
  if (/^(?:这一步|以上|上面|这些|上述)/.test(candidate)) score -= 5;
  if (/^(?:如果|因为|但是|不过|另外|同时|其中|比如|例如)/.test(candidate)) score -= 4;
  return score;
}

function toUserLine(candidate) {
  let text = candidate.trim();
  if (ASK_RE.test(text) || /要不要.*(?:继续|往下|再)/.test(text)) return "要，继续";
  text = text.replace(PREFIX_RE, "").trim();
  text = text.replace(/^你(?:可以|不妨|可以先)?\s*/, "").trim();
  text = text.replace(/^需要你(?:先)?\s*/, "").trim();
  text = text.replace(/^建议(?:你)?\s*/, "").trim();
  if (NARRATION_RE.test(text)) return "";
  if (text === "" || text.length < 4) return "";
  if (text.length > 56) {
    const cut = text.slice(0, 56);
    const last = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf(","), cut.lastIndexOf("。"), cut.lastIndexOf("；"));
    text = (last >= 24 ? cut.slice(0, last) : "").trim();
  }
  if (text.length > 56) return "";
  return text;
}

/**
 * @param {{ assistant?: string, user?: string, catalog?: { skills?: unknown[], plugins?: unknown[] } }} input
 * @returns {string} a user-style next message, or "" when nothing grounded exists
 */
export function extractSuggestion(input) {
  const assistant = String(input?.assistant ?? "").trim();
  if (assistant === "") return "";
  // Waiting for an answer is not a next step. This is what produced the
  // "我先确认了一下..." paragraph after a clarification question.
  if (isQuestionOnly(assistant) || isCompletedOnly(assistant)) return "";
  const names = catalogNames(input?.catalog);
  const candidates = splitCandidates(assistant);
  let best = "";
  let bestScore = 0;
  for (const candidate of candidates) {
    const score = scoreCandidate(candidate, names);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  if (bestScore < 8 || best === "") return "";
  return toUserLine(best);
}

function installed(catalog, name) {
  return (catalog?.skills ?? []).some((item) => item?.name === name);
}

/**
 * When the assistant is asking the user to clarify a requirement, the most
 * useful next message is not another vague "continue": it is the skill that
 * asks the right questions. Keep this narrow, so ordinary yes/no questions
 * do not get a slash command shoved at them.
 */
export function clarificationSuggestion(input) {
  const assistant = String(input?.assistant ?? "");
  if (!isQuestionOnly(assistant)) return null;
  if (!/(?:需求|想改|改哪|加哪|哪一类|目标|方向|方案|怎么改|哪方面|丰富|体验|想法)/.test(assistant)) return null;
  const skill = ["grilling", "grill-me"].find((name) => installed(input?.catalog, name));
  if (skill === undefined) return null;
  return {
    text: "/grill-me 我的需求",
    tool: skill,
    label: "grill-me",
    command: "/grill-me"
  };
}

const TOOL_HINTS = [
  {
    name: "dsh-comfyui-workflows",
    label: "comfyui_workflow",
    re: /(?:ComfyUI|工作流|生图|出图|图生|文生图|视频|动画|LoRA|Krea|K2|MOSS|H3|风格迁移|参考图)/i,
    command: (text) => {
      if (/(?:H3|图生视频|视频|动画)/i.test(text)) return "用 comfyui_workflow 跑图生视频：<我的画面>";
      if (/(?:风格迁移|style\s*transfer|参考图|参考风格)/i.test(text)) return "用 comfyui_workflow 跑风格迁移：参考图 <图>";
      return "用 comfyui_workflow 跑文生图：<我的画面>";
    }
  },
  {
    name: "lieflat-less-ai-tone",
    label: "lieflat-less-ai-tone",
    re: /(?:文案|AI\s*味|去\s*AI|润色|文风|写作|稿件|措辞)/i,
    command: () => "/lieflat-less-ai-tone 清理这段文案"
  },
  {
    name: "office-pptx",
    label: "office-pptx",
    re: /(?:PPT|幻灯片|演示文稿|汇报页)/i,
    command: () => "用 office-pptx 做一份 <主题> 的演示文稿"
  },
  {
    name: "office-xlsx",
    label: "office-xlsx",
    re: /(?:Excel|表格|工作簿|公式)/i,
    command: () => "用 office-xlsx 整理这份表格"
  },
  {
    name: "office-docx",
    label: "office-docx",
    re: /(?:Word|文档|合同|报告)/i,
    command: () => "用 office-docx 起草一份 <主题> 的文档"
  },
  {
    name: "aesthetic-foundations",
    label: "aesthetic-foundations",
    re: /(?:审美|构图|配色|版式|视觉|设计感)/i,
    command: () => "用 aesthetic-foundations 看这张图的构图和配色"
  }
];

const META_RE = /(?:footer|咱俩|刚刚|你这次|你刚才|原句|问的|不说|这个回答|图片中的|反而是|回复(?:里|后|的)|格式(?:化|规范)?|规范(?:化)?|改完|没有说|没说|不是生图|自动更新|模型更新|bug)/i;
const META_DOMAIN_RE = /(?:comfyui|工作流|生图|图生|视频|模型|插件|推荐)/i;
const META_ACTION_RE = /(?:帮我|给我|我要|我想|请|生成|跑|做|写|清理|来一|做个)/i;
const QUOTED_COMMAND_RE = /(?:用\s*)?comfyui_workflow|^\s*用\s+[\w-]+/i;

export function isMetaConversation(text) {
  const value = String(text ?? "");
  if (!META_RE.test(value) || !META_DOMAIN_RE.test(value)) return false;
  return QUOTED_COMMAND_RE.test(value) || !META_ACTION_RE.test(value);
}

export function recommendTool(input) {
  const user = String(input?.user ?? "");
  if (isMetaConversation(user)) return null;
  const haystack = user;
  const hit = TOOL_HINTS.find((item) => item.re.test(haystack) && installed(input?.catalog, item.name));
  if (hit === undefined) return null;
  return {
    tool: hit.name,
    label: hit.label,
    command: hit.command(haystack)
  };
}

export { isQuestionOnly, isCompletedOnly, splitCandidates, toUserLine };
