"""Bundle the same reviewed instructions in both npm packages, including the offline edition."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from app.workbench.cartography import research_skills  # noqa: E402


def bundle_skills(plugin):
    target = plugin / "dist" / "cartography-skills.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(research_skills(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
