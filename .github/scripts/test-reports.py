import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from pathlib import Path

script = Path(__file__).with_name("stage-report.py").resolve()
with TemporaryDirectory() as tmp:
    root = Path(tmp)
    for folder in ("drift-feed", "audits"):
        (root / folder).mkdir()
    for name in ("audits/WEEKLY.md", "drift-feed/servers.json", "drift-feed/latest-snapshot.json", "drift-feed/changes.jsonl"):
        shutil.copy(name, root / name)
    def check(kind, ok):
        result = subprocess.run([sys.executable, script, kind, src], cwd=root, capture_output=True)
        assert (result.returncode == 0) == ok, result.stderr
    src = root / "incoming"
    src.mkdir()
    report = src / "WEEKLY.md"
    shutil.copy("audits/WEEKLY.md", report)
    check("weekly-drift-audit", True)
    report.unlink()
    report.symlink_to(root / "audits/WEEKLY.md")
    check("weekly-drift-audit", False)
    report.unlink()
    for name in ("changes.jsonl", "latest-snapshot.json"):
        shutil.copy(Path("drift-feed") / name, src / name)
    check("drift-feed", True)
    (src / "extra").touch()
    check("drift-feed", False)
    (src / "extra").unlink()
    (src / "changes.jsonl").write_text("{}\n")
    check("drift-feed", False)
    shutil.copy("drift-feed/changes.jsonl", src / "changes.jsonl")
    (src / "latest-snapshot.json").write_text("{}")
    check("drift-feed", False)
