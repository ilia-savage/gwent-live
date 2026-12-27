"""Canonical English card IDs and compatibility with older saves and media packs."""
import json
from pathlib import Path

ALIASES = json.loads((Path(__file__).resolve().parents[1]/'data/card-id-aliases.json').read_text(encoding='utf-8'))


def canonical_id(value):
    return ALIASES.get(value, value) if isinstance(value, str) else value


def migrate_ids(value):
    if isinstance(value, list):
        return [migrate_ids(item) for item in value]
    if isinstance(value, dict):
        result = {}
        for key, item in value.items():
            new_key, new_item = canonical_id(key), migrate_ids(item)
            if new_key in result and result[new_key] != new_item:
                raise ValueError('Conflicting legacy card IDs: '+new_key)
            result[new_key] = new_item
        return result
    return canonical_id(value)
