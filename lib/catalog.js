/**
 * Runtime capability catalog.
 *
 * Skills come from the harness registry (so newly installed skills appear
 * without editing this plugin). Plugins come from a read-only scan of the
 * active DSH profile's node_modules, with a short TTL so a newly added package
 * is picked up after the harness restarts. Nothing here writes to disk.
 */

import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PLUGIN_TTL_MS = 30_000;
let pluginCache = { at: 0, items: [] };

function short(value, max = 140) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

async function readPackage(file) {
  try {
    const raw = await readFile(file, "utf8");
    const json = JSON.parse(raw);
    const name = typeof json.name === "string" ? json.name.trim() : "";
    if (name === "" || !(name.startsWith("dsh-") || json.dsh !== undefined)) return null;
    if (name.startsWith("@deepseek-ai/")) return null;
    return {
      name,
      description: short(json.description ?? ""),
      keywords: Array.isArray(json.keywords) ? json.keywords.filter((item) => typeof item === "string").slice(0, 8) : []
    };
  } catch {
    return null;
  }
}

async function scanProfile(profileDir, out) {
  const modules = join(profileDir, "node_modules");
  let entries;
  try {
    entries = await readdir(modules, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith("@")) {
      let scoped;
      try {
        scoped = await readdir(join(modules, entry.name), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const child of scoped) {
        if (!child.isDirectory()) continue;
        const item = await readPackage(join(modules, entry.name, child.name, "package.json"));
        if (item !== null) out.push(item);
      }
      continue;
    }
    const item = await readPackage(join(modules, entry.name, "package.json"));
    if (item !== null) out.push(item);
  }
}

export async function scanInstalledPlugins() {
  const now = Date.now();
  if (now - pluginCache.at < PLUGIN_TTL_MS) return pluginCache.items;
  const found = [];
  const profilesRoot = join(homedir(), ".dsh", "profiles");
  let profiles;
  try {
    profiles = await readdir(profilesRoot, { withFileTypes: true });
  } catch {
    pluginCache = { at: now, items: [] };
    return [];
  }
  for (const profile of profiles) {
    if (!profile.isDirectory()) continue;
    await scanProfile(join(profilesRoot, profile.name), found);
  }
  const seen = new Set();
  const items = found
    .filter((item) => {
      if (seen.has(item.name)) return false;
      seen.add(item.name);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 40);
  pluginCache = { at: now, items };
  return items;
}

export function clearCatalogCache() {
  pluginCache = { at: 0, items: [] };
}

function frontmatterOf(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match === null) return null;
  const body = match[1];
  const name = /^name:\s*(.+)$/m.exec(body)?.[1]?.trim() ?? "";
  const description = /^description:\s*(.+)$/m.exec(body)?.[1]?.trim() ?? "";
  return { name, description };
}

async function scanSkillRoot(root, out) {
  const seen = new Set(out.map((item) => item.name));
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let text = "";
    try {
      text = await readFile(join(root, entry.name, "SKILL.md"), "utf8");
    } catch {
      continue;
    }
    const meta = frontmatterOf(text);
    const name = meta?.name !== undefined && meta.name !== "" ? meta.name : entry.name;
    if (name === "" || seen.has(name)) continue;
    seen.add(name);
    out.push({
      name: short(name, 80),
      description: short(meta?.description ?? "", 160)
    });
  }
}

/**
 * The skills service exposes the active profile's plugin skills, but not
 * workspace-local `.dsh/skills` (those are session-scoped). Scan the common
 * skill roots too, so `/grill-me`, `lieflat-less-ai-tone` and any future
 * workspace skill are visible to the recommender without code changes.
 */
function skillRoots() {
  const configured = String(process.env.DSH_NEXT_FOOTER_SKILL_DIRS ?? "")
    .split(";")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  const roots = [
    ...configured,
    join(homedir(), ".dsh", "skills"),
    join(homedir(), ".agents", "skills"),
    join(process.cwd(), ".dsh", "skills")
  ];
  return [...new Set(roots)].filter((root) => existsSync(root));
}

/**
 * @param {any} ctx host context
 * @returns {Promise<{skills: {name:string,description:string}[], plugins: {name:string,description:string}[]}>}
 */
export async function collectCatalog(ctx) {
  let skills = [];
  try {
    const registry = ctx?.get?.("skills");
    if (registry !== undefined && typeof registry.list === "function") {
      const list = await Promise.resolve(registry.list({}));
      if (Array.isArray(list)) {
        skills = list.map((item) => ({
          name: short(item?.name, 80),
          description: short(item?.description ?? item?.whenToUse, 160)
        }));
      }
    }
  } catch {
    skills = [];
  }
  for (const root of skillRoots()) {
    await scanSkillRoot(root, skills);
  }
  const plugins = await scanInstalledPlugins();
  return {
    skills: skills.filter((item) => item.name !== ""),
    plugins
  };
}
