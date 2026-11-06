/**
 * Host half of dsh-claude-sidebar-feed.
 *
 * The sidebar feed is browser presentation, but Workspace descriptions need a
 * Host-owned home: the client reads and writes them through this plugin's
 * authenticated routes, and the system-prompt context reads the same sidecar.
 * The sidecar lets the feature work on an installed DSH without rebuilding the
 * application bundle; upstream Workspace storage owns the same field once the
 * application carries the workspace-description change.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";

export const name = "dsh-claude-sidebar-feed";

/** Connection routes need the authenticated fetch carrier; prompt/registry reads are optional lookups. */
export const inject = ["connection"];

const ROUTE_DESCRIPTIONS = "/api/dsh-claude-sidebar-feed/descriptions";
const MAX_DESCRIPTION_CHARS = 20_000;

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), ".dsh");
}

function profileDir() {
  return join(dshHome(), "profiles", process.env.DSH_PROFILE || "desktop");
}

function descriptionsFile() {
  return join(profileDir(), "state", "workspace-descriptions.json");
}

function readDescriptions() {
  try {
    const parsed = JSON.parse(readFileSync(descriptionsFile(), "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result = {};
    for (const [workspaceId, entry] of Object.entries(parsed)) {
      if (entry === null || typeof entry !== "object") continue;
      const description = typeof entry.description === "string" ? entry.description : "";
      if (description === "") continue;
      result[workspaceId] = {
        workspaceId,
        title: typeof entry.title === "string" ? entry.title : "",
        path: typeof entry.path === "string" ? entry.path : "",
        description,
        updatedAt: typeof entry.updatedAt === "string" ? entry.updatedAt : "",
      };
    }
    return result;
  } catch {
    return {};
  }
}

function writeDescriptions(entries) {
  const file = descriptionsFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
}

function workspaceById(ctx, workspaceId) {
  const registry = ctx.get("workspaceRegistry");
  if (registry === undefined) return undefined;
  return registry.list().find((workspace) => workspace.id === workspaceId || workspace.workspaceId === workspaceId);
}

function workspaceForSession(ctx, session) {
  const registry = ctx.get("workspaceRegistry");
  if (registry === undefined || session === undefined) return undefined;
  const workingDirectory = ctx.get("workingDirectory");
  const directory = workingDirectory === undefined ? session.header?.cwd : workingDirectory.get(session);
  if (typeof directory !== "string" || directory === "") return undefined;
  let selected;
  for (const workspace of registry.list()) {
    const root = workspace.path.endsWith(sep) ? workspace.path : `${workspace.path}${sep}`;
    const owned = directory === workspace.path || directory.startsWith(root);
    if (owned && (selected === undefined || workspace.path.length > selected.path.length)) selected = workspace;
  }
  return selected;
}

function promptContext(ctx) {
  const systemPrompt = ctx.get("systemPrompt");
  if (systemPrompt === undefined) return;
  ctx.effect(
    () => systemPrompt.context({
      name: "dsh-claude-sidebar-feed:workspace-description",
      order: 105,
      required: true,
      interpolate: false,
      text: (context) => {
        const session = context.agent?.session;
        const workspace = workspaceForSession(ctx, session);
        if (workspace === undefined || typeof workspace.setDescription === "function") return "";
        const workspaceId = workspace.id || workspace.workspaceId;
        const entry = readDescriptions()[workspaceId];
        const description = (entry?.description || "").trim();
        if (description === "") return "";
        const title = workspace.title || entry?.title || workspace.path;
        return `Workspace: ${JSON.stringify(title)}\nWorkspace description: ${description}`;
      },
    }),
    "dsh-claude-sidebar-feed: workspace description context",
  );
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function handleDescriptions(ctx) {
  return json({ descriptions: readDescriptions() });
}

async function handleDescriptionSave(request, ctx) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }
  const workspaceId = typeof body?.workspaceId === "string" ? body.workspaceId : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  if (workspaceId === "") return json({ error: "workspaceId is required" }, 400);
  if (description.length > MAX_DESCRIPTION_CHARS) {
    return json({ error: `description exceeds ${MAX_DESCRIPTION_CHARS} characters` }, 400);
  }
  const workspace = workspaceById(ctx, workspaceId);
  if (workspace === undefined) return json({ error: "workspace not found" }, 404);
  if (typeof workspace.setDescription === "function") {
    await workspace.setDescription(description === "" ? undefined : description);
  } else {
    const entries = readDescriptions();
    if (description === "") delete entries[workspaceId];
    else {
      entries[workspaceId] = {
        workspaceId,
        title: workspace.title,
        path: workspace.path,
        description,
        updatedAt: new Date().toISOString(),
      };
    }
    writeDescriptions(entries);
  }
  return json({ workspace: { workspaceId, title: workspace.title, path: workspace.path, description } });
}

export function apply(ctx) {
  promptContext(ctx);

  ctx.effect(
    () => ctx.connection.fetch.register({
      path: ROUTE_DESCRIPTIONS,
      methods: ["GET", "PUT"],
      requestBody: "buffered",
      fetch: (request) => request.method === "PUT" ? handleDescriptionSave(request, ctx) : handleDescriptions(ctx),
    }),
    "dsh-claude-sidebar-feed: descriptions route",
  );
}
