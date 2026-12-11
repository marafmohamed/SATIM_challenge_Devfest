---
title: The AI assistant and its limits
topic: ai
---
## What the assistant can do
Open it with Ask AI in the top bar. It understands French, English and a mix of both, and local terms such as TPE, GAB, CIB, Edahabia or AADL.
- Answer questions from the platform's data: the next expected peak, volumes per horizon and channel, active alerts and what to check, why a day is high (estimated event impact), model accuracy.
- Look up events and their status: "status of my AADL declaration", "what is pending review", an event's history.
- Explain the page you are on and the platform's features, roles and terms, using this guide, with its sources.
- Open the right page with the right filters through buttons under its answers.
- Prepare an event declaration: it fills the Declare event form next to the chat. You review, edit or cancel it, and nothing is saved until you click Submit.
The Declare event form also has its own "Draft with AI" box that fills the form from a description.

## What it never does (human in the loop)
- It never saves, publishes, approves or rejects events. Bank declarations go to the operator's review after the user submits them.
- It never changes thresholds, acknowledges alerts or alters forecasts.
- It only uses the signed-in user's permissions and bank scope: it cannot read another bank's private data.
- It answers only from platform data and this guide; when data is missing it says so instead of guessing.
- Forecasts and impacts are presented as estimates with uncertainty, never as proven causes.
Every agent run is logged (input, tools used, result) for review.

## Under the hood
The assistant is an agent: a language model (Qwen on AI Grid, an OpenAI-compatible service) that calls server tools under the user's role. Each task is a "skill" with its own allowed tools. The guide it searches is a set of Markdown files ranked by keyword relevance (BM25), a simple retrieval-augmented generation (RAG) setup.
