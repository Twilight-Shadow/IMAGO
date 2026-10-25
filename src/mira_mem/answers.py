"""Parse an explicit answer field; explanations remain available for audit/UI."""
import json
import re

ANSWER_PROTOCOL = "answer-line-v1"
CHAT_PROTOCOL = "conversation-v1"           # the whole reply is the answer (CHAT_READER)
CONSOLE_PROTOCOL = "conversation-evidence-v1"  # MIRA console only; assistant history stores answer


def parse_answer(raw):
    # Accept plain or Markdown-bold field labels, but never search mid-sentence.
    pattern = r"^[ \t]*(?:\*\*)?Answer(?:\*\*)?[ \t]*:(?:\*\*)?[ \t]*(.*?)[ \t]*$"
    matches = re.findall(pattern, raw, flags=re.MULTILINE | re.IGNORECASE)
    # Some providers repeat or revise the explicit field after their explanation.
    # The last field is the model's final answer, including a changed decision.
    # Do not ask another model to adjudicate, or merge contradictory fields.
    if not matches or not matches[-1].strip():
        raise ValueError("Reader must emit a nonempty final Answer: line")
    return matches[-1].strip()


def parse_console_reply(raw, presented_ids):
    """Accept reported IDs only, never infer usage from answer text or retrieval scores.

    A missing/malformed usage list leaves all cards unmarked. Recover a complete answer string
    from damaged JSON when possible; protocol fragments must never enter assistant history.
    """
    value = raw.strip()
    if value.startswith("```"):
        value = re.sub(r"^```(?:json)?\s*", "", value, flags=re.IGNORECASE)
        value = re.sub(r"\s*```$", "", value)
    if not value:
        raise ValueError("Reader returned an empty reply")
    if not value.startswith(("{", "[")):
        return value, []                    # legacy plain reply: no evidence attribution
    try:
        report = json.loads(value)
    except ValueError:
        match = re.search(r'"answer"\s*:\s*("(?:\\.|[^"\\])*")', value)
        if not match:
            raise ValueError("Reader returned malformed JSON without a complete answer") from None
        report = {"answer": json.loads(match.group(1))}
    answer = report.get("answer") if isinstance(report, dict) else None
    if not isinstance(answer, str) or not answer.strip():
        raise ValueError("Reader must return a nonempty answer string")
    claimed = report.get("used_factual_ids", [])
    used = {bid for bid in claimed if isinstance(bid, str)} if isinstance(claimed, list) else set()
    return answer.strip(), [bid for bid in presented_ids if bid in used]
