"""Enforce Bohrium branding on emitted resources, including the native engine."""
import re
from pathlib import Path


def audit(package: Path):
    exemptions = {
        # Stable package ID (installed tabs/update-in-place) and host SDK contract.
        'client.js': ['@jwzt/dsh-workbench', 'dsh-tab:'],
        'package.json': ['@jwzt/dsh-workbench', '"dsh"', '@deepseek-ai/dsh-client-ui-sidebar-right',
                         '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-session'],
        'cordis.patch.yml': ['@jwzt/dsh-workbench'],
        # Backwards-compatible lookup for scix.8 pins; upstream reference URL.
        'skill-library.js': ['builtin:dsh-smart-charts'],
        'site/cartography-skills.json': ['https://github.com/hherosoul/dsh-smart-charts/tree/HEAD/skills/smart-charts'],
    }
    token = re.compile(rb'(?<![a-zA-Z])dsh(?![a-zA-Z])|DeepSeek Harness', re.I)
    for file in package.rglob('*'):
        if not file.is_file() or file.suffix not in {'.js','.css','.html','.json','.md','.yml','.wasm','.svg','.webmanifest'}:
            continue
        data = file.read_bytes()
        for value in exemptions.get(file.relative_to(package).as_posix(), []):
            data = data.replace(value.encode(), b'')
        # Native machine data can contain incidental mixed-case byte triples.
        native_token = rb'(?<![a-zA-Z])(?:DSH|dsh)(?![a-zA-Z])|DeepSeek Harness'
        match = re.search(native_token,data) if file.suffix=='.wasm' else token.search(data)
        if match:
            raise ValueError(f'发行包仍有旧宿主文案：{file.relative_to(package)}，偏移 {match.start()}')
