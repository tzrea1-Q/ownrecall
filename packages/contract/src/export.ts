import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod/v4";
import { Batch, Plan } from "./schema.ts";

for (const [name, schema] of Object.entries({ plan: Plan, batch: Batch })) {
  const location = new URL("../v1/" + name + ".schema.json", import.meta.url);
  const text = JSON.stringify(z.toJSONSchema(schema), null, 2) + "\n";
  if (process.argv[2] === "--write") writeFileSync(location, text);
  else assert.equal(readFileSync(location, "utf8"), text, "schema drift: " + name);
}
