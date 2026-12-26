import { indexFacts, recap } from './recall';
let search = indexFacts([]);
self.onmessage = ({data}) => {
  if (data.rows) search = indexFacts(data.rows);
  self.postMessage({ id: data.id, facts: data.enabled ? search(data.query) : '', summary: recap(data.older, data.query) });
};
