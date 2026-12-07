"""Original workbench instructions for the cartography skills in the research inventory."""

import json
from functools import cache
from pathlib import Path


@cache
def research_skills():
    catalog = Path(__file__).with_name("cartography_skills.json")
    skills = []
    for entry in json.loads(catalog.read_text(encoding="utf-8")):
        reference = entry["category"] == "参考"
        description = ("仅供查阅。" if reference else "") + entry["description"]
        steps = "\n".join(f"{i}. {step}" for i, step in enumerate(entry["steps"], 1))
        body = (
            f"## {entry['title']}\n\n{steps}\n\n"
            f"调研来源：[{entry['original']}]({entry['source']})。"
        )
        skills.append({
            "name": entry["name"],
            "title": entry["title"],
            "category": entry["category"],
            "description": description,
            "original": entry["original"],
            "source": entry["source"],
            "steps": entry["steps"],
            "content": body,
        })
    return tuple(skills)
