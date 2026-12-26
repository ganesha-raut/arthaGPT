import { createStore } from 'zustand/vanilla';
import { liveQuery } from 'dexie';
import { db } from '../database/db';
import type { Memory, Message } from '../types';
import { indexFacts, recap } from '../utils/recall';

const cache = createStore<{ rows: Memory[] }>(() => ({ rows: [] }));
let ready: Promise<void> | undefined;
let worker: Worker | undefined;
let indexed: Memory[] | undefined;
let sequence = 0;

export async function recall(query: string, older: Message[], enabled: boolean) {
  if (enabled) {
    ready ??= new Promise<void>((resolve, reject) => {
      liveQuery(() => db.memory.orderBy('createdAt').reverse().toArray()).subscribe({
        next(rows) { cache.setState({ rows }); resolve(); },
        error: reject
      });
    });
    await ready;
  }
  const rows = cache.getState().rows;
  const id = ++sequence;
  try {
    worker ??= new Worker(new URL('../utils/recall.worker.ts', import.meta.url), {type: 'module'});
    const target = worker;
    return await new Promise<{facts: string, summary: string}>((resolve, reject) => {
      const timeout = setTimeout(() => { cleanup(); reject(); }, 2000);
      function cleanup() {
        clearTimeout(timeout);
        target.removeEventListener('message', receive);
      }
      function receive(event: MessageEvent) {
        if (event.data.id !== id) return;
        cleanup();
        resolve(event.data);
      }
      target.addEventListener('message', receive);
      target.postMessage({id, query, older, enabled, rows: enabled && indexed !== rows ? rows : undefined});
      if (enabled) indexed = rows;
    });
  } catch {
    worker?.terminate();
    worker = indexed = undefined;
    return {facts: enabled ? indexFacts(rows)(query) : '', summary: recap(older, query)};
  }
}
