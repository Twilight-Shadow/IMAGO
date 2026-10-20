"""Parse an explicit answer field; explanations remain available for audit/UI."""
import re

ANSWER_PROTOCOL = "answer-line-v1"
CHAT_PROTOCOL = "conversation-v1"           # the whole reply is the answer (CHAT_READER)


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
