import { reviewedSearch } from './netlify/functions/web-search.mjs'
import { archive } from './netlify/functions/repository.mjs'
import { complete, catalog } from './netlify/functions/chat.mjs'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Netlify function emulator middleware for local development (Vite dev server)
const netlifyFunctionEmulator = () => ({
  name: 'netlify-function-emulator',
  configureServer(server: any) {
    const gatewayKey = loadEnv(server.config.mode, server.config.root, 'ARTHA_').ARTHA_API_KEY
    const key = loadEnv(server.config.mode, server.config.root, 'GROQ_').GROQ_API_KEY
    server.middlewares.use(async (req: any, res: any, next: any) => {
      if (req.url && req.url.startsWith('/.netlify/functions/')) {
        const url = new URL(req.url, 'http://localhost');
        const functionName = url.pathname.replace('/.netlify/functions/', '');

        // Collect body data for POST requests
        let body = '';
        if (req.method === 'POST') {
          await new Promise<void>((resolve) => {
            req.on('data', (chunk: any) => { body += chunk; });
            req.on('end', () => resolve());
          });
        }

        try {
          // ──────────────────── WEB SEARCH (GET) ────────────────────
          if (functionName === 'chat' && req.method === 'GET') {
            res.setHeader('Content-Type','application/json')
            res.end(JSON.stringify(await catalog(gatewayKey, key)))
            return
          }
          if (functionName === 'compile') {
            const {default: compile} = await import('./netlify/functions/compile.mjs')
            const result = await compile(new Request(url,{method:"POST",body}))
            res.writeHead(result.status,{"Content-Type":"application/json"})
            res.end(await result.text())
            return
          }
          if (functionName === 'repository') {
            const result = await archive(url.searchParams.get('repo') || '')
            res.statusCode = result.status
            res.setHeader('Content-Type', result.headers.get('Content-Type') || 'text/plain')
            res.end(new Uint8Array(await result.arrayBuffer()))
            return
          }
          if(functionName==='web-search'){
            if(req.method!=='POST'){res.statusCode=405;res.end();return}
            res.setHeader('Content-Type','application/json')
            res.end(JSON.stringify(await reviewedSearch(JSON.parse(body), key, loadEnv(server.config.mode, server.config.root, 'CREW_'))))
            return
          }
          if (functionName === 'youtube-transcript' || functionName.startsWith('youtube-transcript?')) {
            const videoId = url.searchParams.get('v') || '';
            if (!videoId) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'Missing v parameter' }));
              return;
            }

            try {
              const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
              });
              const html = await watchRes.text();
              const jsonMatch = /ytInitialPlayerResponse\s*=\s*({[\s\S]+?});\s*var/g.exec(html) || /ytInitialPlayerResponse\s*=\s*({[\s\S]+?});/g.exec(html);
              
              if (jsonMatch) {
                const player = JSON.parse(jsonMatch[1]);
                const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks;
                if (tracks && tracks.length > 0) {
                  const xmlRes = await fetch(tracks[0].baseUrl);
                  const xml = await xmlRes.text();
                  const textMatches = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)];
                  const transcript = textMatches.map(m => m[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/<[^>]+>/g, '').trim()).filter(Boolean).join(' ');
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify({ status: 'success', transcript: transcript.slice(0, 12000) }));
                  return;
                }
              }
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'No captions found', transcript: '' }));
            } catch (ytErr: any) {
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: ytErr.message, transcript: '' }));
            }
            return;
          }

          // ──────────────────── POST-only functions below ────────────────────
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end(JSON.stringify({ error: 'Method not allowed' }));
            return;
          }

          const parsedBody = JSON.parse(body);

          if (functionName === 'chat') {
            const result = await complete(parsedBody, key, gatewayKey)
            res.statusCode = result.status
            res.setHeader('Content-Type', result.type || 'application/json')
            if (result.type) {
              for await (const chunk of result.body) res.write(chunk)
              res.end()
            } else res.end(result.body)
            return
          }
          if (functionName === 'generate-text') {
            const { prompt, history = [], dataset = '', personalData = '' } = parsedBody;
            
            let systemPromptContent = `You are Artha GPT, a warm, smart, and helpful AI assistant. Respond in well-structured markdown.`;
            if (personalData) systemPromptContent += `\n\nUser Biography: ${personalData}`;
            if (dataset) systemPromptContent += `\n\nRetrieved Context/Memories:\n${dataset}`;

            const messages = [{ role: 'system', content: systemPromptContent }];
            
            if (Array.isArray(history)) {
              history.forEach((msg: any) => {
                messages.push({ role: msg.role, content: msg.content });
              });
            }
            messages.push({ role: 'user', content: prompt });

            const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${key || ''}`
              },
              body: JSON.stringify({
                model: 'openai/gpt-oss-120b',
                messages: messages,
                temperature: 0.7,
                max_tokens: 4096
              })
            });

            if (!response.ok) {
              const text = await response.text();
              res.statusCode = response.status;
              res.end(JSON.stringify({ error: `Groq error: ${text}` }));
              return;
            }

            const data = await response.json();
            const text = data.choices?.[0]?.message?.content || '';

            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ status: 'success', text }));
          } 
          
          else if (functionName === 'generate-title') {
            const { prompt } = parsedBody;
            const titlePrompt = `System: You are a title generator. Summarize the user's message into a very short, concise title (max 4-5 words). Do not use quotes.\nUser Message: ${prompt}\nTitle:`;
            
            const response = await fetch('https://backend.buildpicoapps.com/aero/run/llm-api?pk=v1-Z0FBQUFBQnBVX2E1dmFoZXY0eFJQU1NZdnpQOUNKUmttQ1JfQ1J4SjRwS0dzQUE2UmwtSUdZS3lzdUlXSkxaTVRabUNhbEgwemF2TWJUVTV0enJjRG9NS2dVbFE2ekgtQ2c9PQ==', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ prompt: titlePrompt })
            });

            if (!response.ok) {
              res.statusCode = response.status;
              res.end(JSON.stringify({ error: 'Title API error' }));
              return;
            }

            const data = await response.json();
            const title = data.text?.trim().replace(/^["']|["']$/g, '') || 'Conversation';
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ status: 'success', title }));
          } 
          
          else if (functionName === 'generate-image') {
            const { prompt } = parsedBody;
            const response = await fetch('https://backend.buildpicoapps.com/aero/run/image-generation-api?pk=v1-Z0FBQUFBQnBVX2E1dmFoZXY0eFJQU1NZdnpQOUNKUmttQ1JfQ1J4SjRwS0dzQUE2UmwtSUdZS3lzdUlXSkxaTVRabUNhbEgwemF2TWJUVTV0enJjRG9NS2dVbFE2ekgtQ2c9PQ==', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ prompt })
            });

            if (!response.ok) {
              res.statusCode = response.status;
              res.end(JSON.stringify({ error: 'Image API error' }));
              return;
            }

            const data = await response.json();
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ status: 'success', imageUrl: data.imageUrl || data.url }));
          }
          
          else {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'Function not found' }));
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: err.message }));
        }
      } else {
        next();
      }
    });
  }
})

// https://vite.dev/config/
export default defineConfig({
  resolve: { alias: { "node:zlib": new URL('./src/os/compression.ts', import.meta.url).pathname } },
  envPrefix: "VITE_PUBLIC_",
  server: { allowedHosts: process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS ? [process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS] : [] },
  plugins: [react(), tailwindcss(), netlifyFunctionEmulator()],
})
