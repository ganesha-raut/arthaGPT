import assert from "node:assert/strict";
import test from "node:test";
import {compile} from "../netlify/functions/compile.mjs";
import {complete} from "../netlify/functions/chat.mjs";

test("build React offline without evaluating application code on the server",async()=>{
 const output=await compile('import {useState} from "react";throw Error("browser only");export default function App(){const [n]=useState(2);return <button>{n}</button>}');
 assert.match(output,/browser only/);
 assert.match(output,/createRoot/);
 await assert.rejects(compile('import fs from "node:fs";export default fs'),/Only react/);
 await assert.rejects(compile('export default function () { return <div>;'));
});

test("router can delegate a build without generating answer code",async t=>{
 const model="test-model";
 const action={name:"build_app",arguments:{name:"Studio",framework:"react",brief:"Responsive gallery"}};
 t.mock.method(globalThis,"fetch",async (url,init)=>{
 if(url.endsWith("/models"))return Response.json({data:[{id:model}]});
 assert.match(JSON.parse(init.body).messages[0].content,/build_app/);
 return Response.json({choices:[{message:{content:JSON.stringify(action)}}]});
 });
 const result=await complete({agent:true,model,messages:[{role:"user",content:"Make a gallery"}]},null,"key123");
 const call=JSON.parse(result.body).choices[0].message.tool_calls[0];
 assert.equal(call.function.name,"build_app");
 assert.deepEqual(JSON.parse(call.function.arguments),action.arguments);
});
