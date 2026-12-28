import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Vault } from "@ownrecall/vault";
import { binding } from "./import.ts";
import { change, ingest, inventory, kindName, recall, sourceScope, vaultId, type Change } from "./alpha-owner.ts";
import { clientName, setup } from "./alpha-mcp.ts";
import { setupGroup } from "./alpha-group.ts";
import { check, decode, name, snapshot } from "./records.ts";

type Apply = () => unknown;
const duration = 15 * 60_000;

// Trusted local owner only. This is deliberately separate from the read-only MCP
// host and its configurations. The only state between calls is the last preview.
// Never keep input bytes, previous quotes or an open transaction while waiting.
export function ownerSession(v: Vault, root: string) {
  let pending = new Map<string, Apply>();
  let deadline = 0;

  function offer(apply: Apply) {
    const token = randomUUID();
    pending.set(token, apply);
    return token;
  }

  function propose(topic: string, request: Change) {
    const { candidates, ...summary } = change(v, topic, request);
    return { ...summary, candidates: candidates.map(({ token, ...row }) =>
      ({ ...row, token: offer(() => change(v, topic, request, token)) })) };
  }

  return (raw: unknown) => {
    // A confirmation is single-use and must be the very next command, including
    // across cancellation, an incorrect choice, or a replacement preview.
    const previous = pending;
    pending = new Map();
    check(Array.isArray(raw) && raw.length > 0 && raw.every(x => typeof x === "string" &&
      x.length > 0 && !/[\0\r\n\p{Surrogate}]/u.test(x)), "usage");
    const [op, ...args] = raw as string[];
    const [a, b, c, d] = args;
    if (op === "confirm" && a && args.length === 1) {
      const apply = previous.get(a);
      check(apply && performance.now() < deadline, "stale preview");
      return apply();
    }
    deadline = performance.now() + duration;
    if (!args.length) {
      if (op === "cancel") return { applied: false, cancelled: true };
      if (op === "status") return inventory(v);
      if (op === "verify") return { revisions: v.verify() };
    }
    check(a, "usage");
    if (op === "import" && b && args.length === 2) {
      const scope = sourceScope(a);
      const { token, ...summary } = ingest(v, scope, snapshot(b));
      check(token, "stale preview");
      return { ...summary, token: offer(() => ingest(v, scope, snapshot(b), token)) };
    }
    if ((op === "remember" || op === "correct") && c && d && args.length === 4) {
      return propose(name.parse(a), { action: op, kind: kindName(b), source: sourceScope(c), query: d });
    }
    if (op === "withdraw" && args.length === 1) return propose(name.parse(a), { action: op });
    if (op === "recall" && args.length === 1) return recall(v, name.parse(a));
    if (op === "revoke" && args.length === 1) {
      return { disabled: a, epoch: v.setAccess(binding(vaultId, sourceScope(a)), false) };
    }
    if (op === "setup" && b && args.length === 2) return { configuration: setup(root, clientName(a), b) };
    if (op === "handoff") return { configuration: setupGroup(root, clientName(a), args.slice(1)) };
    throw Error("usage");
  };
}

// One UTF-8 array per terminated line. Reject a torn final record. On an error
// stop the stream before any later action, even if the caller already piped it.
export async function runOwnerStream(v: Vault, root: string, guard: () => void, errors: ReadonlyMap<string, string>) {
  const request = ownerSession(v, root);
  const max = 16 * 1024;
  let pending = Buffer.alloc(0);
  const send = async (data: unknown) => {
    if (!process.stdout.write(JSON.stringify(data) + "\n")) await once(process.stdout, "drain");
  };
  try {
    for await (const bytes of process.stdin) {
      let start = 0;
      while (start < bytes.length) {
        const end = bytes.indexOf(10, start);
        const part = bytes.subarray(start, end === -1 ? bytes.length : end);
        check(pending.length + part.length <= max, "usage");
        pending = Buffer.concat([pending, part]);
        if (end === -1) break;
        guard();
        const result = request(JSON.parse(decode(pending)));
        guard();
        await send({ ok: true, result });
        pending = Buffer.alloc(0);
        start = end + 1;
      }
    }
    check(!pending.length, "usage");
  } catch (error) {
    const reason = error instanceof Error && errors.has(error.message) ? error.message : "failed";
    await send({ ok: false, error: reason });
    process.exitCode = 1;
  }
}
