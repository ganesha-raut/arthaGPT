# CrewAI evidence review

The LangGraph research loop uses a Python service for a second opinion when configured. Only public search queries and up to three retrieved excerpts are sent. The analyst and reviewer use GPT-OSS 20B via Groq. The original sources remain the authority. Failed or slow reviews leave the original results available.

Run on Python 3.12 in an isolated environment with the following commands.

```sh
pip install -r crew/requirements.txt
export CREW_REVIEW_TOKEN="$(openssl rand -hex 32)"
export CREW_REVIEW_URL=http://127.0.0.1:8811/review
# Provide GROQ_API_KEY in the service environment.
uvicorn crew.service:app --host 127.0.0.1 --port 8811
```

Start Vite with the same token and URL in its environment. For Netlify, host the Python service behind HTTPS with a request size limit and rate limiting. Configure CREW_REVIEW_URL (including /review) and CREW_REVIEW_TOKEN as server-only function variables. Keep the token and Groq key out of client code. Rotate any exposed credentials.
