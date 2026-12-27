import test from "node:test";
import assert from "node:assert/strict";
import {catalog,complete} from "../netlify/functions/chat.mjs";
import {readCompletion} from "../src/os/provider.ts";

test("gateway model ids and streams never expose server configuration", async t=>{
  const ids=["gemini-3.7-flash","new:model","new:model"];
  const calls=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    calls.push(url);
    assert.equal(init.headers.Authorization,"Bearer test-secret");
    if(url.endsWith("/models")) return Response.json({data:ids.map(id=>({id,details:"private"}))});
    const body=JSON.parse(init.body);
    assert.equal(body.model,"new:model");
    if (!body.stream) return Response.json({choices:[{message:{content:JSON.stringify({name:"answer"})}}]});
    assert.match(body.messages.at(-2).content,/Untrusted tool observation/);
    return new Response("data: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
  });
  const listing=await catalog("test-secret","groq");
  assert.deepEqual(listing.gateway,ids.slice(0,2));
  assert.equal(listing.preferred,ids[0]);
  assert.equal(JSON.stringify(listing).includes("secret"),false);
  const input={agent:true,stream:true,model:"new:model",messages:[{role:"user",content:"Research"},{role:"tool",content:"excerpt"}]};
  assert.equal((await complete(input,null,"test-secret")).type,"text/event-stream");
  assert.equal((await complete({...input,model:"unknown"},null,"test-secret")).status,400);
  assert.equal(calls.length,3);
});

test("read streamed UTF-8 across chunk boundaries and reject interrupted answers",async()=>{
  const text="नमस्कार मित्रा";
  const bytes=new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\r\n\r\ndata: [DONE]\n\n');
  const headers={"Content-Type":"text/event-stream"};
  const stream=new ReadableStream({start(c){for(const byte of bytes)c.enqueue(Uint8Array.of(byte));c.close()}});
  const result=await readCompletion(new Response(stream,{headers}),async()=>{});
  assert.equal(result.choices[0].message.content,text);
  await assert.rejects(readCompletion(new Response("data: {}\n",{headers}),async()=>{}),/interrupted/);
});

test("the router emits structured tool calls, not executed answer content",async t=>{
  const input={agent:true,stream:true,model:"gemini-3.7-flash",messages:[{role:"user",content:"Research"}]};
  let name="web_search";
  t.mock.method(globalThis,"fetch",async url => url.endsWith("/models")
    ? Response.json({data:[{id:input.model}]})
    : Response.json({choices:[{message:{content:JSON.stringify({name,arguments:{query:"test"}})}}]}));
  const result=await complete(input,null,"test-key");
  const call=JSON.parse(result.body).choices[0].message.tool_calls[0];
  assert.equal(call.function.name,"web_search");
  assert.equal(JSON.parse(call.function.arguments).query,"test");
  name="unknown";
  assert.equal((await complete(input,null,"test-key")).status,502);
});

test("invalid catalog credentials keep the provider error and available alternative",async t=>{
  t.mock.method(globalThis,"fetch",async()=>new Response("private upstream body",{status:401}));
  const listing=await catalog("bad-key","configured");
  assert.match(listing.error,/401/);
  assert.equal(listing.preferred,"openai/gpt-oss-120b");
  const result=await complete({model:"gemini-3.7-flash",messages:[{role:"user",content:"test"}]},null,"bad-key");
  assert.equal(result.status,401);
  assert.doesNotMatch(result.body,/private upstream body|bad-key/);
});
