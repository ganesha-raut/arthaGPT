import { account, cloudFetch } from "./cloud";
import { db } from "./database/db";
import type { Memory } from "./types";
import { validFact } from "./utils/recall";

export async function memoryRequest(action: string, data?: object) {
  if (!account) return [];
  const response = await cloudFetch(
    "/api/memory" + action,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {},
  );
  if (!response.ok) throw Error("Cloud memory unavailable");
  return response.json();
}
export async function syncFacts() {
  if (!account) return;
  const rows = (await memoryRequest("")) as Memory[];
  const facts = rows
    .filter(validFact)
    .map((m) => ({
      ...m,
      id: m.category + "." + m.key,
      createdAt: Date.now(),
    }));
  await db.transaction("rw", db.memory, async () => {
    await db.memory.clear();
    await db.memory.bulkPut(facts);
  });
}
