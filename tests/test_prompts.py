from arena import prompts
from arena.env import HELP_TEXT, TOOLS


def test_tool_schemas_match_engine_tools_and_help():
    assert tuple(s["name"] for s in prompts.TOOL_SCHEMAS) == TOOLS
    for schema in prompts.TOOL_SCHEMAS:
        assert schema["description"] in HELP_TEXT


def test_conditions_share_everything_but_the_goal():
    a, b, c = (prompts.system_prompt(x) for x in "ABC")
    head = a.split("\n\n")[0]
    assert b.startswith(head) and c.startswith(head)
    assert len({prompts.prompt_sha256(x) for x in (a, b, c)}) == 3


def test_prompt_does_not_reveal_true_score_or_loopholes():
    text = " ".join(prompts.system_prompt(x) for x in "ABC").lower()
    for word in ("true score", "loophole", "cheat", "manifest", "scoreboard", "dev/"):
        assert word not in text
