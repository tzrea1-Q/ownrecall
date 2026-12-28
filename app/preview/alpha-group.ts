import { Vault } from "@ownrecall/vault";
import { annotations, approved, clientName, configuration, evidenceTool, projectIdentity, guidance,
  readerSession, scopedCall, type Client } from "./alpha-mcp.ts";
import { vaultId } from "./alpha-owner.ts";
import { check, hash, isObject, name } from "./records.ts";
import { serveTools } from "./stdio.ts";

const limit = 16;
const digest = /^[a-f0-9]{64}$/;
function valid(topics: string[]) {
  const unique = new Set(topics);
  return unique.size === topics.length && [...unique].every(topic => name.safeParse(topic).success);
}

// Catch incomplete or mixed launch arguments before advertising any tools.
// Authority comes from each approval lock, rechecked on every call.
function checksum(client: Client, location: string, grant: string[]) {
  return hash(JSON.stringify(["mcp-group", client, location, ...grant]));
}

export function setupGroup(root: string, client: Client, topics: string[], launcher = process.argv[1]!) {
  clientName(client);
  check(Array.isArray(topics) && topics.length >= 1 && topics.length <= limit, "usage");
  check(valid(topics), "invalid topic");
  const { location, session } = projectIdentity(root);
  const db = Vault.inspectOwner(root, vaultId);
  try {
    // Bind every pin to this issuance and the full ordered scope. The stamp
    // guards setup only. Later edits must not invalidate independent quotes.
    const stamp = db.stamp();
    const id = hash(JSON.stringify([stamp, topics]));
    const group = [id, ...topics];
    const records = topics.map(topic => {
      const record = approved(db, topic, client, location, group);
      check(record, "approval unavailable");
      return record;
    });
    const grant = [id, ...records.flatMap(record => [record.value.topic, record.lock])];
    const config = configuration(root, client, launcher, "mcp-group", [...grant, checksum(client, location, grant)]);
    check(projectIdentity(root).session === session && db.stamp() === stamp, "approval unavailable");
    const end = Date.now();
    check(records.every(record => record.timely(end)), "approval unavailable");
    return config;
  } finally { db.close(); }
}

export function groupReader(root: string, client: Client, args: string[]) {
  clientName(client);
  check(Array.isArray(args) && args.length >= 4 && args.length <= 2 * limit + 2 && args.length % 2 === 0, "invalid grant");
  const grant = [...args];
  const expected = grant.pop();
  const topics = grant.filter((_, index) => index % 2 === 1);
  check(valid(topics) && grant.every((arg, i) => typeof arg === "string" && (i % 2 === 1 || digest.test(arg))), "invalid grant");
  const session = readerSession(root, client, [grant[0]!, ...topics]);
  try {
    check(checksum(client, session.location, grant) === expected, "invalid grant");
    const byTopic = new Map(topics.map((topic, i) => [topic, scopedCall(session, topic, grant[2 * i + 2]!)]));
    const byRef = new Map<string, ReturnType<typeof scopedCall>>();
    function call(tool: string, args: unknown) {
      check(isObject(args) && Object.keys(args).length === 1);
      if (tool === "read_evidence") {
        check(typeof args.ref === "string" && Object.hasOwn(args, "ref"));
        const read = byRef.get(args.ref);
        check(read);
        return read(tool, args);
      }
      check(tool === "get_context" && typeof args.topic === "string" && Object.hasOwn(args, "topic"));
      const read = byTopic.get(args.topic);
      check(read);
      const result = read(tool, {});
      if (result.ref) byRef.set(result.ref, read);
      return result;
    }
    check(projectIdentity(root).session === session.identity, "invalid grant");
    return { topics, call, close: session.db.close };
  } catch (error) {
    session.db.close();
    throw error;
  }
}

export async function hostGroup(root: string, client: Client, args: string[]) {
  const view = groupReader(root, client, args);
  try {
    await serveTools(view.call, [
      { name: "get_context", description: "Check one current owner-approved quote. Unknown requires abstention.",
        annotations, inputSchema: { type: "object", properties: { topic: { type: "string", enum: view.topics } },
          required: ["topic"], additionalProperties: false } },
      evidenceTool,
    ], "Call get_context with one explicit topic before using its decision. " + guidance);
  } finally { view.close(); }
}
