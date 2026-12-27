"""Canonical English card IDs and compatibility with older saves and media packs."""
import json
from pathlib import Path

LEGACY = json.loads((Path(__file__).resolve().parents[1]/'data/legacy-ru.json').read_text(encoding='utf-8'))

ALIASES = LEGACY['aliases']
BASE_CARDS = {card['id']: card for card in json.loads(
    (Path(__file__).resolve().parents[1] / 'data/recognition-registry.json').read_text(encoding='utf-8')
)}


def canonical_faction(value):
    return LEGACY['factions'].get(value, value) if isinstance(value, str) else value


def normalize_card(card):
    """Upgrade stock fields without overwriting user edits."""
    key = card.get('id')
    original = LEGACY['cards'].get(key, {})
    base = BASE_CARDS.get(key, {})
    if 'faction' in card:
        card['faction'] = canonical_faction(card['faction'])
        if key and key.startswith('francesca-findabair-') and card['faction'] == 'Special':
            card['faction'] = 'Scoia’tael'
    for field in ('name', 'description'):
        if field in base and field in original and card.get(field) == original[field]:
            card[field] = base[field]
    return card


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
