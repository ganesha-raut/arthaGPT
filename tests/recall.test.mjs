import test from 'node:test';
import assert from 'node:assert/strict';
import {indexFacts, recap, sensitive} from '../src/utils/recall.ts';

const fact = (value, key='project') => ({id:value, category:'plans', key, value, createdAt:1});

test('selects relevant memories across scripts and limits disclosure', () => {
  const search = indexFacts([fact('मराठी लेखन'), fact('Ganesh','name'), fact('Phone passwords'), fact('ArthaGPT')]);
  assert.match(search('लेखन'), /मराठी/);
  assert.doesNotMatch(search('लेखन'), /ArthaGPT/);
  assert.match(search('arthagpt'), /ArthaGPT/);
  assert.doesNotMatch(search('phone'), /passwords/);
  assert.ok(sensitive('PIN 1234'));
});

test('deduplicates facts and respects count and size limits', () => {
  const rows = Array.from({length:10000}, (_,i)=>fact('project '+i+' '+ 'a'.repeat(120)));
  const result = indexFacts([rows[0], ...rows])('project');
  assert.ok(result.length <= 850);
  assert.ok(result.split('\n').length <= 6);
  assert.equal(new Set(result.split('\n')).size,result.split('\n').length);
});

test('keeps relevant older excerpts and omits credential-like content', () => {
  const older = Array.from({length:8}, (_,i)=>({role:'user',content:'topic '+i}));
  older.push({role:'user',content:'ArthaGPT features'}, {role:'user',content:'ArthaGPT password: fake'});
  const summary = recap(older,'ArthaGPT');
  assert.match(summary,/features/);
  assert.doesNotMatch(summary,/fake/);
  assert.equal(summary.split('\n').length,5);
});
