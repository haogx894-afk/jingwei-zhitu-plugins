"""Build and pack the DSH plugin without publishing or touching installed profiles."""
import json
import subprocess
from pathlib import Path

from build_skills import bundle_skills

ROOT = Path(__file__).resolve().parents[2]
PLUGIN = ROOT / "integrations/dsh/plugin"
OUT = ROOT / ".data/dsh-integration/package"


def main():
    subprocess.run(["npm", "exec", "tsc", "--", "-b"], cwd=ROOT / "frontend", check=True)
    subprocess.run(["npm", "exec", "vite", "--", "build", "--mode", "harness", "--base", "/jwzt/site/",
                    "--outDir", str(PLUGIN / "dist/site"), "--emptyOutDir"], cwd=ROOT / "frontend", check=True)
    bundle_skills(PLUGIN)
    OUT.mkdir(parents=True, exist_ok=True)
    result = json.loads(subprocess.check_output(["npm", "pack", "--json", "--pack-destination", str(OUT)], cwd=PLUGIN))
    names = [f["path"] for f in result[0]["files"]]
    if "dist/cartography-skills.json" not in names or not any(name.startswith("dist/site/assets/") for name in names):
        raise RuntimeError("Package is missing the workbench build")
    if any(name.startswith("qa/") or "auth.json" in name for name in names):
        raise RuntimeError("Test-only files must not enter the product bundle")
    print(OUT / result[0]["filename"])


if __name__ == "__main__":
    main()
