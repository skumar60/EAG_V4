"""Simple Agentic AI demo app using Gemini and three custom tools."""
import ast
import json
import math
import os
import re
import time
from typing import Any

import streamlit as st
from dotenv import load_dotenv
from google import genai
from google.genai import errors, types

load_dotenv()
MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

# --- Tool schemas: name, purpose, arguments, and helpful errors ---
TOOL_DESCRIPTIONS = {
    "calculate": {
        "purpose": "Safely evaluate arithmetic expressions and common math functions.",
        "arguments": {"expression": "string: arithmetic expression; supports +, -, *, /, **, parentheses, sqrt, exp, log, sum, and abs"},
        "errors": "Returns a helpful error if the expression contains unsupported syntax or cannot be calculated.",
    },
    "get_weather": {
        "purpose": "Look up a city in the app's built-in sample weather dataset.",
        "arguments": {"city": "string: city name, e.g. Mumbai, Delhi, London, New York, or Tokyo"},
        "errors": "Returns an explicit 'sample data unavailable' error if the city is not in the dataset. This is not live weather.",
    },
    "search_notes": {
        "purpose": "Search the demo notes collection by title or content.",
        "arguments": {"query": "string: keyword or phrase to search for"},
        "errors": "Returns a clear no-results message when no note matches the query.",
    },
}

SYSTEM_PROMPT = """You are a helpful agent. You can use the following tools:
1. calculate(expression: str): safely calculate a math expression. Supports math.sqrt, math.exp, math.log, abs, sum, and arithmetic.
2. get_weather(city: str): retrieve a city from a BUILT-IN SAMPLE dataset. It is not live weather. Never call it current/live weather.
3. search_notes(query: str): search the user's small DEMO notes collection.

At every turn, inspect the complete conversation and tool history. Choose one tool if more work is needed, otherwise return a final answer.
Return ONLY one JSON object, in exactly one of these forms:
{"tool_name":"calculate|get_weather|search_notes", "tool_arguments":{...}}
{"answer":"final answer"}
Do not invent tool results. If a tool returns an error, explain it or try a sensible alternative. After tool results, either call another tool or answer.
"""

# --- Safe calculator: AST whitelist; never uses eval ---
_ALLOWED_BINOPS = {ast.Add: lambda a,b: a+b, ast.Sub: lambda a,b: a-b,
                   ast.Mult: lambda a,b: a*b, ast.Div: lambda a,b: a/b,
                   ast.Pow: lambda a,b: a**b, ast.Mod: lambda a,b: a%b,
                   ast.FloorDiv: lambda a,b: a//b}
_ALLOWED_UNARY = {ast.UAdd: lambda x: +x, ast.USub: lambda x: -x}
_ALLOWED_FUNCS = {"sqrt": math.sqrt, "exp": math.exp, "log": math.log,
                  "log10": math.log10, "sin": math.sin, "cos": math.cos,
                  "tan": math.tan, "abs": abs, "round": round,
                  "pow": pow, "sum": sum, "min": min, "max": max}

class SafeExpressionEvaluator(ast.NodeVisitor):
    def __init__(self):
        self.locals = {}

    def visit_Expression(self, node): return self.visit(node.body)
    def visit_Constant(self, node):
        if isinstance(node.value, (int, float)) and not isinstance(node.value, bool): return node.value
        raise ValueError("Only numeric constants are allowed.")
    def visit_List(self, node): return [self.visit(x) for x in node.elts]
    def visit_Tuple(self, node): return tuple(self.visit(x) for x in node.elts)
    def visit_BinOp(self, node):
        op = _ALLOWED_BINOPS.get(type(node.op))
        if not op: raise ValueError("That arithmetic operator is not supported.")
        return op(self.visit(node.left), self.visit(node.right))
    def visit_UnaryOp(self, node):
        op = _ALLOWED_UNARY.get(type(node.op))
        if not op: raise ValueError("That unary operator is not supported.")
        return op(self.visit(node.operand))
    def visit_Name(self, node):
        if node.id in self.locals: return self.locals[node.id]
        if node.id in _ALLOWED_FUNCS: return _ALLOWED_FUNCS[node.id]
        raise ValueError(f"Unknown name '{node.id}'. Use supported math functions without the math. prefix.")
    def visit_GeneratorExp(self, node):
        # Support simple, single-generator expressions such as sum(exp(x) for x in [1, 2, 3]).
        if len(node.generators) != 1 or node.generators[0].ifs:
            raise ValueError("Only a single simple generator is supported.")
        comp = node.generators[0]
        if not isinstance(comp.target, ast.Name):
            raise ValueError("Generator target must be a simple variable name.")
        values = self.visit(comp.iter)
        output = []
        old = self.locals.get(comp.target.id, None)
        had_old = comp.target.id in self.locals
        try:
            for value in values:
                self.locals[comp.target.id] = value
                output.append(self.visit(node.elt))
        finally:
            if had_old: self.locals[comp.target.id] = old
            else: self.locals.pop(comp.target.id, None)
        return output
    def visit_ListComp(self, node):
        return self.visit_GeneratorExp(ast.GeneratorExp(elt=node.elt, generators=node.generators))
    def visit_Attribute(self, node):
        if isinstance(node.value, ast.Name) and node.value.id == "math" and node.attr in _ALLOWED_FUNCS:
            return _ALLOWED_FUNCS[node.attr]
        raise ValueError("Only approved math functions are allowed.")
    def visit_Call(self, node):
        if not isinstance(node.func, (ast.Name, ast.Attribute)):
            raise ValueError("Unsupported function call.")
        fn = self.visit(node.func)
        if fn not in _ALLOWED_FUNCS.values(): raise ValueError("Function is not allowed.")
        if node.keywords: raise ValueError("Named arguments are not supported.")
        return fn(*[self.visit(arg) for arg in node.args])
    def generic_visit(self, node):
        raise ValueError(f"Unsupported expression element: {type(node).__name__}.")


def calculate(expression: str) -> dict:
    """Tool 1. Calculate a safe arithmetic expression."""
    if not isinstance(expression, str) or not expression.strip():
        return {"error": "Missing expression. Provide a math expression, e.g. 2**10 + sqrt(144)."}
    if len(expression) > 500:
        return {"error": "Expression is too long (maximum 500 characters)."}
    try:
        tree = ast.parse(expression, mode="eval")
        result = SafeExpressionEvaluator().visit(tree)
        if isinstance(result, (int, float)) and not math.isfinite(float(result)):
            return {"error": "The calculation produced a non-finite result."}
        return {"result": result}
    except Exception as exc:
        return {"error": f"Could not calculate that expression: {exc}"}


_WEATHER_SAMPLE = {
    "mumbai": "32°C, Humid, Partly Cloudy",
    "delhi": "28°C, Clear Sky",
    "london": "15°C, Rainy",
    "new york": "22°C, Sunny",
    "tokyo": "26°C, Windy",
}

def get_weather(city: str) -> dict:
    """Tool 2. Look up a city in the built-in sample weather data."""
    if not isinstance(city, str) or not city.strip():
        return {"error": "City is required. Example: get_weather(city='Mumbai')."}
    weather = _WEATHER_SAMPLE.get(city.strip().lower())
    if weather is None:
        return {"error": f"No sample weather is available for '{city}'. Try Mumbai, Delhi, London, New York, or Tokyo."}
    return {"city": city.strip(), "sample_weather": weather, "data_note": "Demo/sample data only; not a live weather report."}


_NOTES = [
    {"title": "Meeting Agenda", "content": "Discuss Q3 targets and review agent architecture."},
    {"title": "Shopping List", "content": "Milk, eggs, bread, and coffee."},
    {"title": "Project Ideas", "content": "Build a stock monitoring agent and a voice assistant."},
    {"title": "Learning Plan", "content": "Practice Python, RAG, tool calling, and evaluation."},
]

def search_notes(query: str) -> dict:
    """Tool 3. Search the built-in demo notes by title/content."""
    if not isinstance(query, str) or not query.strip():
        return {"error": "Search query is required. Example: search_notes(query='project ideas')."}
    terms = query.lower().split()
    results = [n for n in _NOTES if all(t in (n["title"] + " " + n["content"]).lower() for t in terms)]
    if not results:
        return {"results": [], "message": f"No demo notes matched '{query}'. Try a broader keyword."}
    return {"results": results, "data_note": "Results are from the app's built-in demo notes."}

TOOLS = {"calculate": calculate, "get_weather": get_weather, "search_notes": search_notes}


def parse_llm_response(raw: str) -> dict:
    text = (raw or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.DOTALL)
        if not match: raise ValueError("The model did not return a JSON object. Please retry.")
        parsed = json.loads(match.group(0))
    if not isinstance(parsed, dict): raise ValueError("The model response must be a JSON object.")
    if "answer" in parsed and isinstance(parsed["answer"], str): return parsed
    if parsed.get("tool_name") in TOOLS and isinstance(parsed.get("tool_arguments"), dict): return parsed
    raise ValueError("JSON must contain either a string 'answer' or a valid 'tool_name' and 'tool_arguments'.")


def call_llm(prompt: str, api_key: str, model: str) -> str:
    client = genai.Client(api_key=api_key)
    for attempt in range(4):
        try:
            response = client.models.generate_content(
                model=model,
                contents=prompt,
                config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT, temperature=0),
            )
            if not response.text: raise ValueError("Gemini returned an empty response.")
            return response.text
        except errors.ClientError as exc:
            if getattr(exc, "code", None) != 429 or attempt == 3: raise
            match = re.search(r"retry in ([\d.]+)s", str(exc))
            wait = min(float(match.group(1)) + 1, 90) if match else 30
            time.sleep(wait)
    raise RuntimeError("Gemini request failed after retries.")


def format_history(messages: list[dict]) -> str:
    """Serialize every prior user, assistant, tool-call and tool-result event."""
    lines = []
    for msg in messages:
        lines.append(f"{msg['role'].upper()}: {msg['content']}")
    return "\n\n".join(lines)


def run_agent(user_query: str, api_key: str, model: str, max_iterations: int = 8):
    messages = [{"role": "user", "content": user_query}]
    events = []
    for iteration in range(1, max_iterations + 1):
        prompt = "Complete interaction history (include all prior turns):\n\n" + format_history(messages)
        raw = call_llm(prompt, api_key, model)
        events.append({"type": "llm", "iteration": iteration, "content": raw, "prompt_history": prompt})
        messages.append({"role": "assistant", "content": raw})
        try:
            decision = parse_llm_response(raw)
        except Exception as exc:
            error = {"error": f"Invalid model response: {exc}. Return only the required JSON format."}
            events.append({"type": "error", "iteration": iteration, "content": error})
            messages.append({"role": "tool", "content": json.dumps(error)})
            continue
        if "answer" in decision:
            events.append({"type": "final", "iteration": iteration, "content": decision["answer"]})
            return decision["answer"], events
        tool_name = decision["tool_name"]
        args = decision["tool_arguments"]
        events.append({"type": "tool_call", "iteration": iteration, "name": tool_name, "arguments": args})
        try:
            result = TOOLS[tool_name](**args)
        except TypeError as exc:
            result = {"error": f"Invalid arguments for {tool_name}. Expected schema: {TOOL_DESCRIPTIONS[tool_name]['arguments']}. Details: {exc}"}
        except Exception as exc:
            result = {"error": f"Tool '{tool_name}' failed safely: {exc}"}
        result_json = json.dumps(result, ensure_ascii=False)
        events.append({"type": "tool_result", "iteration": iteration, "name": tool_name, "content": result})
        messages.append({"role": "tool", "content": f"{tool_name} result: {result_json}"})
    return "I couldn't complete the request within the maximum number of steps. Please try a simpler request.", events


st.set_page_config(page_title="Agentic AI Assistant", page_icon="🤖", layout="wide")
st.title("🤖 Agentic AI Assistant")
st.caption("A Gemini-powered agent that plans, calls Python tools, reads their results, and then responds.")

with st.sidebar:
    st.header("Configuration")
    api_key = st.text_input("Gemini API key", value=os.getenv("GEMINI_API_KEY", ""), type="password", help="Stored only for this app session; do not share it.")
    model = st.text_input("Gemini model", value=MODEL)
    st.divider()
    st.subheader("Available custom tools")
    for name, info in TOOL_DESCRIPTIONS.items():
        with st.expander(name):
            st.write(info["purpose"])
            st.json(info["arguments"])
            st.caption(info["errors"])
    st.info("Weather and notes are demo datasets. Calculator uses a restricted expression parser, not eval().")

if "agent_runs" not in st.session_state: st.session_state.agent_runs = []
with st.form("agent_form"):
    query = st.text_area("Ask the agent", placeholder="Example: Search my notes for project ideas, then calculate 2**10 + sqrt(144).", height=100)
    submitted = st.form_submit_button("Run agent", type="primary")

if submitted:
    if not api_key.strip(): st.error("Enter your Gemini API key in the sidebar or set GEMINI_API_KEY in your .env file.")
    elif not query.strip(): st.warning("Enter a question first.")
    else:
        try:
            with st.spinner("Agent is working through the task..."):
                answer, events = run_agent(query.strip(), api_key.strip(), model.strip() or MODEL)
            st.session_state.agent_runs.insert(0, {"query": query.strip(), "answer": answer, "events": events})
        except Exception as exc:
            st.error(f"Agent run failed: {exc}")

for run_index, run in enumerate(st.session_state.agent_runs):
    st.divider()
    st.subheader(f"You asked: {run['query']}")
    st.success(run["answer"])
    with st.expander("Agent Activity — full interaction trace", expanded=(run_index == 0)):
        st.caption("This is the observable decision/tool trace, not private internal chain-of-thought.")
        for event in run["events"]:
            if event["type"] == "llm":
                st.markdown(f"**Iteration {event['iteration']} · LLM response**")
                st.code(event["content"], language="json")
                with st.expander("Prompt sent to the LLM (complete history)"):
                    st.text(event["prompt_history"])
            elif event["type"] == "tool_call":
                st.markdown(f"**Iteration {event['iteration']} · Tool call: `{event['name']}`**")
                st.json(event["arguments"])
            elif event["type"] == "tool_result":
                st.markdown(f"**Iteration {event['iteration']} · Tool result: `{event['name']}`**")
                st.json(event["content"])
            elif event["type"] == "error":
                st.warning(f"Iteration {event['iteration']} · {event['content']}")
            elif event["type"] == "final":
                st.markdown(f"**Iteration {event['iteration']} · Final answer**")
                st.write(event["content"])
