import os
import pytest
from . import runner, sandbox


@pytest.mark.parametrize(
    "path", ["../test", "/test", "a//b", "a/../b", ".env", "a\\b", "a\nb"]
)
def test_invalid_path(path):
    with pytest.raises(ValueError):
        runner.archive(dict(engine="python", entry=path, files={path: "pass"}))


@pytest.mark.skipif(not os.getenv("ARTHA_RUNNER"), reason="Requires private runner")
def test_isolated():
    code = """import os, socket
from helper import value
assert os.getuid()==65534
assert not {'ARTHA_API_KEY','GROQ_API_KEY','DATABASE_URL'} & os.environ.keys()
assert not os.path.exists('/var/run/docker.sock')
assert set(name for _,name in socket.if_nameindex())=={'lo'}
print(value)
"""
    result = sandbox.execute(
        "python", "src/main.py", {"src/main.py": code, "src/helper.py": "value=42"}
    )
    assert result.get("stdout") == "42\n", result
    result = sandbox.execute(
        "node",
        "main.cjs",
        {"main.cjs": "console.log('a'.repeat(20000));process.exit(3)"},
    )
    assert result.get("truncated") and result["exitCode"] == 3, result
