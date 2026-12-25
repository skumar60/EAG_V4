# Agentic AI Assistant (Assignment 3)

A small Streamlit app built on the supplied Python agent. Gemini decides which tool to call, Python executes it, the result is added to the interaction history, and Gemini is called again until it returns a final answer.

## Three custom tools

| Tool | Schema | Purpose | Error handling |
|---|---|---|---|
| `calculate(expression: str)` | `{"expression": "2**10 + sqrt(144)"}` | Safe arithmetic and math functions | Explains unsupported syntax, invalid expressions, or missing input |
| `get_weather(city: str)` | `{"city": "Mumbai"}` | Looks up the built-in sample weather dataset | Lists supported cities when no sample exists; explicitly identifies data as sample, not live |
| `search_notes(query: str)` | `{"query": "project ideas"}` | Searches the built-in demo notes | Returns a clear no-results message or missing-query error |

## Setup

1. Install Python 3.10 or newer.
2. Open a terminal in this project folder.
3. Create and activate a virtual environment (recommended).
4. Install dependencies:

   ```bash
   pip install -e .
   ```

5. Create a `.env` file in this folder:

   ```env
   GEMINI_API_KEY=put_your_key_here
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```

   Keep `.env` private. Do not commit API keys to GitHub.

6. Start the app:

   ```bash
   streamlit run agentic_ai_app.py
   ```

7. Open the local URL printed in the terminal (usually `http://localhost:8501`). Enter a query and click **Run agent**.

## Example prompts

- `What is 2 raised to the power of 10, plus the square root of 144?`
- `Search my notes for project ideas, then tell me the weather in Tokyo.`
- `Calculate the sum of exponential values of the first 6 Fibonacci numbers.`

## How the agent loop meets Assignment 3

1. **Multiple LLM calls:** `run_agent()` loops up to eight iterations.
2. **Full history:** each prompt is rebuilt from every prior user message, assistant response, and tool result. The complete prompt is visible in the activity trace.
3. **Visible activity:** the UI displays each raw LLM JSON response, tool call and arguments, tool result, errors, and final answer.
4. **Three custom tools:** `calculate`, `get_weather`, and `search_notes` each have a documented schema and helpful errors.

The activity view is an observable decision/tool trace. It does not expose private internal chain-of-thought.

## Important limitations

- `get_weather` uses fixed sample values; it does not contact a weather service.
- `search_notes` searches the small notes list in the source code; it does not read personal files.
- The calculator uses an AST allowlist and does not call Python `eval()`.
- The app has not been live-tested against your Gemini account/API quota. API/model availability can vary by account.
