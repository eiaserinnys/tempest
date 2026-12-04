import subprocess
import sys


def test_version():
    result = subprocess.run(
        [sys.executable, "-m", "tempest_worker", "--version"],
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0
    assert result.stdout.strip() == "0.1.0"
