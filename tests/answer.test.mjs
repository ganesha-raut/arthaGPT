import test from "node:test";
import assert from "node:assert/strict";
import {collectCitations,presentation,copyAnswer} from "../src/os/answer.ts";
const pages=["alpha","beta","gamma"].map(title=>({title,url:"https://"+title+".example",text:title}));
test("grouped citations remap by first appearance without dropping valid references",()=>{
 const result=collectCitations("मजकूर [S2, S1, S2] आणि [S2].",pages);
 assert.equal(result.invalid,false);
 assert.equal(result.answer,"मजकूर [1] [2] आणि [1].");
 assert.deepEqual(result.sources.map(x=>x.title),["beta","alpha"]);
 assert.match(presentation(result.answer,result.sources).markdown,/\[2\]\(#artha-source-2\)/);
});
test("provider components turn into optional drafts, leaving code intact",()=>{
 const raw='**नाव **\n<Image alt="silk" src="image_agent_tag_77"/>\n<FollowUp label="Compare" query="Compare both"/>\n```tsx\n<Image src="image_agent_tag_1"/> [S3]\n```';
 const p=presentation(raw);
 assert.deepEqual(p.suggestions,[{label:"Compare",query:"Compare both"}]);
 assert.ok(p.markdown.startsWith('**नाव**'));
 assert.doesNotMatch(p.markdown,/tag_77|FollowUp/);
 assert.match(p.markdown,/tag_1.*S3/);
 assert.equal(collectCitations(raw,pages).sources.length,0);
});
test("unmatched references cannot link to an unrelated page",()=>{
 const result=collectCitations("Claim [S1, S7] [1.1.1, 1.1.4] [2]",pages);
 assert.equal(result.invalid,true);
 const p=presentation(result.answer,result.sources);
 assert.equal(p.unmatched,true);
 assert.doesNotMatch(p.markdown,/1\.1|S7|source-2/);
 assert.equal(presentation("old [S2, S3]",result.sources).unmatched,true);
 assert.match(copyAnswer(result.answer,result.sources),/\[1\] https:\/\/alpha.example/);
});
test("plain links, arrays and code examples survive",()=>{
 const raw='[1](https://example.org) `arr[1]` [2, 3]';
 assert.equal(presentation(raw).markdown,raw);
});
test("escaped suggestions, remote images and malformed video cards",()=>{
 const view=presentation(String.raw`\<ElicitationsGroup message="पुढे काय?"> \<Elicitation label="स्टॉक" query="स्टॉक तयार करा"/> \</ElicitationsGroup>
<Image caption="नमुना" src="https://example.org/sample.png"/>
<img src="javascript:alert(1)"/>
[Surat market]\([**https://www.youtube.com/watch?v=Cvb4ssvg**](https://www.youtube.com/watch?v=Cvb4ssvg)

Unverified text.]`);
 assert.equal(view.question,"पुढे काय?");
 assert.deepEqual(view.suggestions,[{label:"स्टॉक",query:"स्टॉक तयार करा"}]);
 assert.match(view.markdown,/नमुना.*sample.png/);
 assert.match(view.markdown,/लिंक अपूर्ण/);
 assert.doesNotMatch(view.markdown,/Elicitation|javascript|Unverified|youtube/);
});
