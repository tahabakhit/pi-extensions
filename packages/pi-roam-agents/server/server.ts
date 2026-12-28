import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { contribute, defineFacet, sessionOf, until, type SessionId, type JsonValue } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, OneThing, ServerCommands, ServerRuntime, thingAs, Things } from "@earendil-works/pi-roam/v1/server";
import { ThisDevice, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { cliWorkers } from "./plugin.ts";

const model = "gpt-6.3-astra";
const valid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const sender = (request: string) => "Pi CLI " + request;
type Record = { session: SessionId; request: string; cwd: string; name: string };

export default defineFacet(host => {
  contribute(host, cliWorkers.id("command"), self => {
    const runtime = self.registry(ServerRuntime);
    const asProvider = thingAs(self, ModelProvider);
    const busy = new Set<string>();
    self.contribute(ServerCommands, {
      name: "cli-workers",
      async run(context, args) {
        if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("Missing worker action");
        const { action, scope, id, request, name, cwd, text } = args;
        // Local capability probe only. Do not open a workspace or look up providers.
        if (action === "ping") return { plugin: cliWorkers.name, version: 1 };
        const server = runtime.value;
        return server.host.root(async (ctx): Promise<JsonValue> => {
          const things = await ctx.get(Things, {});
          const workspace = await things.pi({}, ctx);
          const subscription = async () => {
            const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
            if (!machine) throw Error("Roam: This device is unavailable");
            const models = await ctx.get(SessionModels, { workspace, agents: "new" });
            await until(models.complete, complete => complete, ctx);
            if (!models.list) throw Error("Roam model list unavailable");
            const choices = [];
            for (const row of await models.list({}, ctx)) {
              const offered = row.models.find(m => m.model === model);
              if (!offered) continue;
              const info = (await asProvider({ workspace, thing: row.provider }, ctx)).info.value;
              if (info.method === "oauth" && info.status === "signedIn" &&
                  ["openai-codex", "openai"].includes(info.providerType)) {
                choices.push({ model: offered.model, provider: row.provider, type: info.providerType });
              }
            }
            const choice = choices.find(c => c.type === "openai-codex") ?? choices[0];
            if (!choice) throw Error("Sign in with ChatGPT in Roam and enable GPT-6.3 Astra for new sessions");
            return { ...choice, machine: machine as MachineId };
          };
          if (action === "check") return { version: 1, model, provider: (await subscription()).type, auth: "oauth" };
          if (!valid(scope) || !valid(id) || typeof cwd !== "string" || !isAbsolute(cwd)) throw Error("Invalid worker scope");
          const dir = join(server.dataDir, "cli-workers", scope);
          const file = join(dir, id + ".json");
          if (busy.has(file)) throw Error("Worker command in progress; retry status shortly");
          busy.add(file);
          try {
            const save = async (row: Record) => {
              const tmp = file + "." + randomUUID();
              await writeFile(tmp, JSON.stringify(row), { mode: 0o600, flag: "wx" });
              await rename(tmp, file);
            };
            let row: Record | undefined;
            try { row = JSON.parse(await readFile(file, "utf8")); }
            catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
            if (row && row.cwd !== cwd) throw Error("Worker belongs to a different working directory");
            if (action === "spawn" || action === "send") {
              if (!valid(request) || typeof text !== "string" || !text.trim() || text.length > 32000)
                throw Error("Expected request id and 1-32000 characters");
              if (action === "spawn") {
                if (row) throw Error("Worker already exists; check its status");
                if (typeof name !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(name)) throw Error("Invalid worker name");
                const { provider, machine, model } = await subscription();
                await mkdir(dir, { recursive: true, mode: 0o700 });
                const made = await makeWorkspace(things, SessionWorkspace, {
                  workspace, name: "CLI · " + name + " · " + id.slice(0, 8),
                  by: { kind: "person", person: await things.owner({}, ctx) },
                  input: { shared: false, model: { provider, model, thinking: "medium" },
                    location: { kind: "folder", location: { machine, folder: cwd } } },
                }, ctx);
                row = { session: sessionOf(made.workspace), request, name, cwd };
              }
              if (!row) throw Error("Unknown worker");
              // Persist new session handles before submission so failed spawns
              // remain inspectable. Keep the last accepted turn on failed sends.
              if (action === "spawn") await save(row);
              const control = await ctx.get(SessionControl, { session: row.session });
              await control.send({ text, requestId: request, whenBusy: "steer",
                author: { kind: "plugin", plugin: cliWorkers.name, name: sender(request) } }, ctx);
              if (action === "send") await save({ ...row, request });
              return { id, name: row.name, session: row.session, request, state: "submitted" };
            }
            if (!row) throw Error("Unknown worker");
            const control = await ctx.get(SessionControl, { session: row.session });
            if (action === "stop") return { id, ...await control.stop({}, ctx) };
            if (action !== "status") throw Error("Unknown action");
            const result = await control.answer({ entries: 100 }, ctx);
            const current = row;
            const answer = result.answers.findLast(a => a.author?.kind === "plugin" &&
              a.author.plugin === cliWorkers.name && a.author.name === sender(current.request));
            return { id, name: row.name, session: row.session, request: row.request,
              state: result.state === "working" ? "working" : answer ? "completed" : "idle",
              ...(answer ? { text: answer.text.slice(0, 24000), truncated: answer.text.length > 24000 } : {}) };
          } finally { busy.delete(file); }
        }, context);
      },
    });
  });
});
