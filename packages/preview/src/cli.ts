import { Vault } from "@ownrecall/vault";
import { binding, review } from "./import.ts";
import { audit, localChecks, report } from "./audit.ts";
import { ownerRecall, remember } from "./memory.ts";
import { reviewPage } from "./review.ts";
import { decide } from "./handoff.ts";
import { check, decode, formats, name, scope, snapshot } from "./records.ts";

function run() {
  const [cmd, root, vault, ...args] = process.argv.slice(2);
  if (!cmd || cmd === "--help") return {
    usage: ["doctor", "report-batch FORMAT RELEASE FILE [...]", "report FORMAT RELEASE FILE", "audit FORMAT FILE", "init|stats|verify ROOT VAULT", "preview ROOT VAULT FORMAT SOURCE FILE",
      "apply ROOT VAULT FORMAT SOURCE FILE TOKEN", "refs ROOT VAULT FORMAT SOURCE QUERY",
      "review ROOT VAULT FORMAT SOURCE QUERY OUTPUT.html [--manual|--semantic]", "remember ROOT VAULT TASK FILE [TOKEN]",
      "recall ROOT VAULT TASK TOPIC [VALID_MS [KNOWN_MS]]", "decision ROOT VAULT TASK FILE [TOKEN]", "revoke|enable ROOT VAULT FORMAT SOURCE"],
    formats, guide: "docs/preview.md",
  };
  if (cmd === "doctor" || cmd === "report-batch") {
    const result = localChecks(process.argv.slice(3),cmd === "doctor");
    if (!result.ok) process.exitCode = 1;
    return result;
  }
  check(root && vault);
  if (cmd === "report") {
    check(args.length === 1 && args[0]);
    return report(scope.parse({ format: root, source: "trial" }).format, snapshot(args[0]), vault);
  }
  if (cmd === "audit") {
    check(!args.length);
    const { format } = scope.parse({ format: root, source: "trial" });
    return audit(format, snapshot(vault));
  }
  name.parse(vault);
  if (cmd === "init") check(!args.length);
  const v = cmd === "init" ? Vault.create(root, vault) : Vault.open(root, vault);
  try {
    if (cmd === "init" || cmd === "stats") return v.stats();
    if (cmd === "verify") return { revisions: v.verify() };
    const [format, source, input, token] = args;
    if (cmd === "recall") {
      check(format && source && args.length <= 4);
      return ownerRecall(v, vault, format, source, input === undefined ? undefined : Number(input),
        token === undefined ? undefined : Number(token));
    }
    if (cmd === "decision" || cmd === "remember") {
      check(format && source && (args.length === 2 || args.length === 3));
      return (cmd === "remember" ? remember : decide)(v, vault, format, JSON.parse(decode(snapshot(source, 64 * 1024))), input);
    }
    const s = scope.parse({ format, source });
    const src = binding(vault, s);
    if (cmd === "revoke" || cmd === "enable") {
      check(args.length === 2);
      return { epoch: v.setAccess(src, cmd === "enable") };
    }
    check(input);
    if (cmd === "review") {
      check(token && (args.length === 4 || (args.length === 5 && (args[4] === "--manual" || args[4] === "--semantic"))));
      return reviewPage(v, vault, s, input, token, args[4] === "--semantic" ? "semantic" : args[4] === "--manual");
    }
    if (cmd === "refs") {
      check(args.length === 3);
      return v.reader(src).search(input).map(ref => ({ ...s, ...ref }));
    }
    check((cmd === "preview" && args.length === 3) || (cmd === "apply" && args.length === 4 && token));
    return review(v, vault, s, snapshot(input), token);
  } finally { v.close(); }
}

try { console.log(JSON.stringify(run())); }
catch (error) {
  // Never print a parser error, file path or raw input on the public output channel.
  const reason = error instanceof Error ? error.message : "";
  const known = ["one file per format", "numeric release required", "unsupported report format", "source denied", "stale preview", "mixed accounts", "mixed sessions", "incomplete JSONL snapshot",
    "older snapshot already superseded", "no supported records", "offline snapshot required",
    "unavailable evidence", "forgotten", "invalid file size", "plain mail only", "UTC events only",
    "unsupported calendar component", "complex event", "duplicate source identity", "changed parent",
    "projection too large", "no review candidates", "duplicate appended identity", "source cycle", "wrong vault"];
  console.error(known.includes(reason) ? reason : "Cannot process request. See docs/preview.md for usage and formats.");
  process.exitCode = 1;
}
