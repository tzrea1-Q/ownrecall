import { Vault } from "@ownrecall/vault";
import { memory, task, vaultId } from "./alpha-owner.ts";
import { events } from "./memory.ts";
import { check } from "./records.ts";

const day = 86_400_000;

// Count committed decisions, not reads, people, model turns or time saved.
// Never dereference an anchor. The owner's ledger can outlive a disabled source.
export function activity(root: string) {
  const view = Vault.inspectOwner(root, vaultId);
  try {
    const { stamp, report } = view.withReadSnapshot(() => {
      const stamp = view.stamp();
      const now = Date.now();
      const reader = view.snapshotStatus(memory) && view.reader(memory, { history: true });
      const { topics } = view.ownerInventory(memory);
      const dates = new Set<number>();
      let first = Infinity, last = -Infinity, revisited = 0;
      let recorded = 0, corrected = 0, withdrawn = 0;
      for (const row of topics) {
        const history = events(reader, vaultId, task, row.topic);
        check(history.length === row.events && history.length > 0, "invalid memory");
        const start = Math.floor(history[0]!.known / day);
        let later = false;
        for (const { known, value } of history) {
          check(known <= now, "owner clock moved backward");
          first = Math.min(first, known);
          last = Math.max(last, known);
          const date = Math.floor(known / day);
          dates.add(date);
          if (date > start) later = true;
          if (value.action === "withdraw") withdrawn++;
          else if (value.replaces.length) corrected++;
          else recorded++;
        }
        if (later) revisited++;
      }
      const writesAfterWeek = !dates.size ? "no_events" : now - first < 7 * day ? "too_early"
        : last - first >= 7 * day ? "observed" : "not_observed";
      return { stamp, report: { ok: true, scope: "owner_ledger_writes_only", topics: topics.length,
        recorded, corrected, withdrawn, daysWithWritesUTC: dates.size, topicsOnMultipleDaysUTC: revisited,
        writesAfterWeek } };
    });
    check(view.stamp() === stamp, "stale preview");
    return report;
  } finally { view.close(); }
}
