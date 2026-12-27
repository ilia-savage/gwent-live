"""Persistent catalogue overrides and bounded, locally hosted media; no hand data."""
import base64
import copy
import hashlib
import io
import json
import os
import re
import sqlite3
import tempfile
import threading
import uuid
import zipfile
import zlib
from pathlib import Path
from backend.card_ids import ALIASES, LEGACY, canonical_id, migrate_ids, normalize_card

# OpenCV checks this while reading image headers, before allocating pixels.
os.environ.setdefault('OPENCV_IO_MAX_IMAGE_PIXELS', '30000000')
import cv2
import numpy as np

ABILITIES = {'spy','medic','bond','morale','horn','muster','scorch','berserker','mardroeme'}
CATALOG_PACK_LIMIT = 512_000_000
CATALOG_MANIFEST_LIMIT = 8_000_000
REFERENCE_PACK_LIMIT = 96_000_000
PACK_MANIFEST_LIMIT = 200_000
REFERENCE_PACK_ENTRIES = 600
REFERENCES_PER_CARD = 32
VOICE_PACK_ENTRIES = 1200
IMAGE_LIMIT = 12_000_000
PACK_IMAGE = re.compile(r'images/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}\.(?:jpe?g|png|webp)', re.I)
ARTWORK_IMAGE = re.compile(r'media/artwork-[0-9]{3}\.png')
PACK_AUDIO = re.compile(r'audio/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}\.(?:mp3|wav)', re.I)
VOICE_FIELDS = {'ru':'voices', 'en':'englishVoices'}
CLASSIC_KAMBI = 'kambi-skellige'
RETAIL_KAMBI = 'retail-2025-kambi'
# The published retail sample originally used the classic card ID.
RETAIL_KAMBI_FILE = 'reference-f84adc7177bea90ad98363ea3fa1ac42d20e34b14eb593876208a23f9cdf0410.jpg'
LEADER_BACK_FACTIONS = {
    '__back_nilfgaard': 'Nilfgaard',
    '__back_northern_realms': 'Northern Realms',
    '__back_monsters': 'Monsters',
    '__back_scoiatael': 'Scoia’tael',
    '__back_skellige': 'Skellige',
}
REFERENCE_PROFILES = {'all', 'ru', 'en', 'personal'}


def bundled_reference_profile(name):
    if name.startswith('gwent-retail-'):
        return 'en'
    if name.startswith('gwent-ru-'):
        return 'ru'
    return 'personal'


class Conflict(ValueError):
    pass


class ReferencePackError(ValueError):
    def __init__(self, code, detail=''):
        super().__init__(code)
        self.code, self.detail = code, detail


def normalize_photo(blob):
    if not 100 <= len(blob) <= IMAGE_LIMIT:
        raise ValueError('File size must be between 100 bytes and 12 MB')
    if not (blob.startswith((b'\xff\xd8\xff', b'\x89PNG\r\n\x1a\n')) or
            blob.startswith(b'RIFF') and blob[8:12] == b'WEBP'):
        raise ValueError('Use a JPG, PNG or WebP image')
    try:
        image = cv2.imdecode(np.frombuffer(blob, np.uint8), 1)
    except cv2.error as error:
        raise ValueError('Use a JPG, PNG or WebP image at least 80 pixels across and at most 30 megapixels') from error
    if image is None or image.shape[0]*image.shape[1] > 30_000_000 or min(image.shape[:2]) < 80:
        raise ValueError('Use a JPG, PNG or WebP image at least 80 pixels across and at most 30 megapixels')
    # Normalize EXIF orientation and avoid serving active image formats.
    scale = min(1, 2400/max(image.shape[:2]))
    if scale < 1:
        image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    return cv2.imencode('.jpg', image, [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes()


def read_pack(archive, folder, limit, format_name):
    entries = archive.infolist()
    files = {entry.filename: entry for entry in entries if not entry.is_dir()}
    if (len(entries) > limit + 2 or
            sum(not entry.is_dir() for entry in entries) != len(files) or
            any(entry.is_dir() and entry.filename != folder+'/' for entry in entries)):
        raise ReferencePackError('archive')
    manifest = files.get('manifest.json')
    if not manifest or manifest.file_size > PACK_MANIFEST_LIMIT:
        raise ReferencePackError('manifest')
    if sum(entry.file_size for entry in files.values()) > 160_000_000:
        raise ReferencePackError('size')
    if any(entry.flag_bits & 1 or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
           for entry in files.values()):
        raise ReferencePackError('archive')
    try:
        document = json.loads(archive.read(manifest))
    except (ValueError, RecursionError) as error:
        raise ReferencePackError('manifest') from error
    if (not isinstance(document, dict) or document.get('format') != format_name
            or type(document.get('version')) is not int or document['version'] != 1):
        raise ReferencePackError('manifest')
    return files, migrate_ids(document)


def read_reference_pack(archive):
    files, document = read_pack(archive, 'images', REFERENCE_PACK_ENTRIES, 'gwent-reference-pack')
    references = document.get('references')
    if not isinstance(references, list) or not 1 <= len(references) <= REFERENCE_PACK_ENTRIES:
        raise ReferencePackError('manifest')
    mapped = {}
    for entry in references:
        if not isinstance(entry, dict):
            raise ReferencePackError('manifest')
        card_id, name = entry.get('cardId'), entry.get('image')
        if not isinstance(card_id, str) or not 1 <= len(card_id) <= 160:
            raise ReferencePackError('manifest')
        if not isinstance(name, str) or not PACK_IMAGE.fullmatch(name) or name not in files or name in mapped:
            raise ReferencePackError('manifest')
        if not 100 <= files[name].file_size <= IMAGE_LIMIT:
            raise ReferencePackError('image', name)
        mapped[name] = card_id
    if set(files) != {'manifest.json', *mapped}:
        raise ReferencePackError('archive')
    return mapped


def read_voice_pack(archive):
    files, document = read_pack(archive, 'audio', VOICE_PACK_ENTRIES, 'gwent-voice-pack')
    language, rows = document.get('language'), document.get('voices')
    if language not in ('ru', 'en') or not isinstance(rows, list) or not 1 <= len(rows) <= 500:
        raise ReferencePackError('manifest')
    mapped, names = {}, set()
    for row in rows:
        if not isinstance(row, dict):
            raise ReferencePackError('manifest')
        card_id, clips = row.get('cardId'), row.get('files')
        if not isinstance(card_id, str) or not 1 <= len(card_id) <= 160 or card_id in mapped:
            raise ReferencePackError('manifest')
        if not isinstance(clips, list) or not 1 <= len(clips) <= 30:
            raise ReferencePackError('manifest')
        for name in clips:
            if not isinstance(name, str) or not PACK_AUDIO.fullmatch(name) or name not in files:
                raise ReferencePackError('manifest')
            if not 100 <= files[name].file_size <= IMAGE_LIMIT:
                raise ReferencePackError('audio', name)
            names.add(name)
        mapped[card_id] = clips
    if set(files) != {'manifest.json', *names}:
        raise ReferencePackError('archive')
    return language, mapped, names


def audio_header(blob, extension):
    return ((extension=='.wav' and blob[:4]==b'RIFF' and blob[8:12]==b'WAVE') or
            (extension=='.mp3' and (blob[:3]==b'ID3' or (blob[0]==255 and blob[1]&224==224))))


class RegistryStore:
    def __init__(self, directory, root, cards):
        self.directory, self.root = Path(directory), Path(root)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.media = self.directory / 'media'
        self.media.mkdir(exist_ok=True)
        self.base = migrate_ids(cards)
        self.base_refs = self.optional_manifest('user-references.json', [])
        self.base_refs.extend(self.optional_manifest('retail-references.json', []))
        self.base_voices = self.optional_manifest('card-sounds.json', {'language':'ru', 'cards':{}})
        self.english_voices = self.optional_manifest('card-sounds-en.json', {'cards':{}})
        for card in self.base:
            normalize_card(card)
            if not card.get('images'):
                card['images'] = LEGACY['cards'].get(card['id'], {}).get('images', [])
            card['images'] = [path for path in card.get('images', []) if self.has_asset(path)]
        self.base_refs = [entry for entry in self.base_refs if self.has_asset(entry['image'])]
        self.lock = threading.RLock()
        self.db = sqlite3.connect(self.directory/'registry.sqlite3', check_same_thread=False)
        self.db.execute('CREATE TABLE IF NOT EXISTS catalogue (id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,overrides TEXT NOT NULL)')
        row = self.db.execute('SELECT revision,overrides FROM catalogue WHERE id=1').fetchone()
        self.revision, self.overrides = (row[0], migrate_ids(json.loads(row[1]))) if row else (0, {})
        if row and json.loads(row[1]) != self.overrides:
            with self.db:
                self.revision += 1
                self.db.execute('UPDATE catalogue SET revision=?,overrides=? WHERE id=1',
                                (self.revision, json.dumps(self.overrides, ensure_ascii=False)))
        self.db.execute('CREATE TABLE IF NOT EXISTS reference_packs (id TEXT PRIMARY KEY)')
        self.db.execute('CREATE TABLE IF NOT EXISTS artwork_candidates (card_id TEXT NOT NULL, photo BLOB NOT NULL)')
        with self.db:
            for old, new in ALIASES.items():
                self.db.execute('UPDATE artwork_candidates SET card_id=? WHERE card_id=?', (new, old))
        self.db.execute('CREATE TABLE IF NOT EXISTS reference_sources (path TEXT PRIMARY KEY, profile TEXT NOT NULL)')
        self.db.execute('CREATE TABLE IF NOT EXISTS reference_settings (id INTEGER PRIMARY KEY CHECK(id=1), profile TEXT NOT NULL)')
        self.db.execute('CREATE TABLE IF NOT EXISTS camera_settings (id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL)')
        self.db.commit()
        self.artwork_revision = 0
        self._import_reference_pack('retail-2025-rulebook-v1', 'data/reference-images/retail-2025/')
        self._import_reference_pack('retail-2025-rulebook-v2', 'data/reference-images/retail-2025-rulebook-v2/')
        self._migrate_retail_kambi()

    def _migrate_retail_kambi(self):
        path = 'media/'+RETAIL_KAMBI_FILE
        old_references = self.overrides.get(CLASSIC_KAMBI, {}).get('references', [])
        if path not in old_references or not any(card['id']==RETAIL_KAMBI for card in self.base):
            return
        updated = copy.deepcopy(self.overrides)
        retail_references = updated.setdefault(RETAIL_KAMBI, {}).setdefault('references', [])
        if path not in retail_references:
            if len(retail_references) >= REFERENCES_PER_CARD:
                return
            retail_references.append(path)
        updated[CLASSIC_KAMBI]['references'].remove(path)
        self._commit_pack(updated, [], self.directory)

    def optional_manifest(self, name, default):
        try:
            return migrate_ids(json.loads((self.root/'data'/name).read_text(encoding='utf-8')))
        except FileNotFoundError:
            return default

    def has_asset(self, path):
        try:
            self.resolve(path)
            return True
        except (ValueError, OSError):
            return False

    def _import_reference_pack(self, pack_id, prefix):
        """Append new shipped scans once, even to cards edited before the import.

        Saved editor records contain explicit reference lists. Without this
        migration they would hide newly shipped scans. Later manual deletions
        remain authoritative; voices, covers and all rules are left untouched.
        """
        entries=[e for e in self.base_refs if e['image'].startswith(prefix)]
        if not entries or self.db.execute('SELECT 1 FROM reference_packs WHERE id=?',(pack_id,)).fetchone():
            return
        updated=copy.deepcopy(self.overrides)
        changed=False
        for entry in entries:
            card=updated.get(entry['cardId'])
            if card is not None and 'references' in card and entry['image'] not in card['references']:
                self.resolve(entry['image'])
                card['references'].append(entry['image'])
                changed=True
        with self.db:
            if changed:
                self.db.execute('INSERT OR REPLACE INTO catalogue VALUES (1,?,?)',(self.revision+1,json.dumps(updated,ensure_ascii=False)))
            self.db.execute('INSERT INTO reference_packs VALUES (?)',(pack_id,))
        if changed:
            self.overrides=updated
            self.revision+=1

    def cards(self):
        with self.lock:
            cards = {c['id']: copy.deepcopy(c) for c in self.base}
            for key, card in self.overrides.items():
                if key in LEADER_BACK_FACTIONS:
                    continue
                base = cards.get(key, {})
                if key in cards and card.keys() <= {'references', 'recognitionEnabled', *VOICE_FIELDS.values()}:
                    cards[key] = {**base, **copy.deepcopy(card)}
                    continue
                card = normalize_card(dict(card, id=key))
                cards[key] = {**base, **copy.deepcopy(card), '_edited': True,
                              '_editedName': card.get('name', base.get('name')) != base.get('name'),
                              '_editedDescription': card.get('description', base.get('description')) != base.get('description')}
            return list(cards.values())

    def references(self, card):
        if 'references' in card:
            return list(card['references'])
        custom = [e['image'] for e in self.base_refs if e['cardId']==card['id']]
        return custom or list(card.get('images', []))

    def voices(self):
        with self.lock:
            manifest = copy.deepcopy(self.base_voices)
            manifest['englishCards'] = copy.deepcopy(self.english_voices['cards'])
            for card in self.cards():
                for field, key in [('voices','cards'), ('englishVoices','englishCards')]:
                    if field in card:
                        manifest[key][card['id']] = {'name':card['name'],'files':card[field],'custom':True}
            return manifest

    def document(self):
        with self.lock:
            cards = self.cards()
            voices = self.voices()
            for card in cards:
                card['references'] = self.references(card)
                card.setdefault('recognitionEnabled', bool(card['references']))
                card['voices'] = voices['cards'].get(card['id'], {}).get('files', [])
                card['englishVoices'] = voices['englishCards'].get(card['id'], {}).get('files', [])
            return {'revision':self.revision, 'cards':cards,
                    'referenceProfile':self.reference_profile(), 'referenceProfiles':self.reference_profiles()}

    def reference_profiles(self):
        with self.lock:
            sources = dict(self.db.execute('SELECT path,profile FROM reference_sources'))
            for card in self.cards():
                for path in self.references(card):
                    if path in sources:continue
                    if path.startswith(('reference-photos/', 'data/recognition-backs/')):
                        profile = 'ru'
                    elif path.startswith('data/reference-images/retail-'):
                        profile = 'en'
                    elif path.startswith('data/reference-images/'):
                        profile = 'classic-art'
                    else:
                        profile = 'personal'
                    sources[path] = profile
            return sources

    def camera_settings(self, patch=None, seed=False):
        choices = {'field-layout': {'retail-2025','classic','manual','manual-retail','manual-paired','nlg-wood','nlg-geralt','nlg-ciri','nlg-northern-realms','nlg-nilfgaard','nlg-monsters','nlg-scoiatael','nlg-skellige','nlg-paired'},
                   'recognition-resolution': {'960','720'}, 'vision-fps': {'10','15','30'}}
        booleans = {'vision-align','zones-auto','tracking-sound'}
        if patch is not None:
            if not isinstance(patch, dict) or not patch or len(patch)>7: raise ValueError('Invalid camera settings')
            for key, value in patch.items():
                if key in choices:
                    if not isinstance(value,str) or value not in choices[key]: raise ValueError('Invalid camera setting: '+key)
                elif key in booleans:
                    if type(value) is not bool: raise ValueError('Invalid camera setting: '+key)
                elif key=='vision-threshold':
                    if type(value) not in (int,float) or not 15<=value<=65: raise ValueError('Invalid camera threshold')
                else: raise ValueError('Unknown camera setting: '+key)
        with self.lock, self.db:
            row=self.db.execute('SELECT settings FROM camera_settings WHERE id=1').fetchone()
            settings=json.loads(row[0]) if row else {}
            if patch is not None:
                settings.update({key:value for key,value in patch.items() if not seed or key not in settings})
                self.db.execute('INSERT OR REPLACE INTO camera_settings VALUES (1,?)',(json.dumps(settings),))
            return {'settings':settings, 'referenceProfile':self.reference_profile()}

    def reference_profile(self):
        with self.lock:
            row = self.db.execute('SELECT profile FROM reference_settings WHERE id=1').fetchone()
            return row[0] if row else 'all'

    def set_reference_profile(self, profile):
        if not isinstance(profile, str) or profile not in REFERENCE_PROFILES:
            raise ValueError('Unknown reference profile')
        with self.lock, self.db:
            self.db.execute('INSERT OR REPLACE INTO reference_settings VALUES (1,?)', (profile,))

    def reference_entries(self, profile='all'):
        with self.lock:
            entries = [{'cardId':c['id'],'image':p} for c in self.cards() if c.get('recognitionEnabled',True) for p in self.references(c)]
            entries.extend({'cardId':key,'image':path} for key in LEADER_BACK_FACTIONS
                           for path in self.overrides.get(key, {}).get('references', []))
            if profile == 'all':
                return entries
            sources = self.reference_profiles()
            return [entry for entry in entries if sources.get(entry['image'], 'personal') in ('personal', profile)]

    def has_artwork(self):
        with self.lock:
            return self.db.execute('SELECT 1 FROM artwork_candidates LIMIT 1').fetchone() is not None

    def artwork_images(self):
        with self.lock:
            images = {}
            for card_id, photo in self.db.execute('SELECT card_id, photo FROM artwork_candidates ORDER BY rowid'):
                images.setdefault(card_id, []).append(photo)
            return self.artwork_revision, images

    def import_artwork_pack(self, source):
        known = {card['id'] for card in self.cards()}
        photos, filenames, total = [], set(), 0
        try:
            with zipfile.ZipFile(source) as archive:
                files, manifest = read_pack(archive, 'media', REFERENCE_PACK_ENTRIES, 'gwent-retail-artwork-candidates')
                rows = manifest.get('candidates')
                if manifest.get('edition') != 'retail-2025' or not isinstance(rows, list) or not 1 <= len(rows) <= REFERENCE_PACK_ENTRIES:
                    raise ReferencePackError('manifest')
                for row in rows:
                    if not isinstance(row, dict) or row.get('review') != 'unverified':
                        raise ReferencePackError('manifest')
                    card_id, name = row.get('cardId'), row.get('image')
                    if not isinstance(card_id, str) or card_id not in known:
                        raise ReferencePackError('card')
                    if not isinstance(name, str) or not ARTWORK_IMAGE.fullmatch(name) or name not in files or name in filenames:
                        raise ReferencePackError('manifest')
                    filenames.add(name)
                    if not 100 <= files[name].file_size <= IMAGE_LIMIT:
                        raise ReferencePackError('image', name)
                    try:
                        photo = normalize_photo(archive.read(name))
                    except ValueError as error:
                        raise ReferencePackError('image', name) from error
                    total += len(photo)
                    if total > REFERENCE_PACK_LIMIT:
                        raise ReferencePackError('size')
                    photos.append((card_id, photo))
                if set(files) != {'manifest.json', *filenames}:
                    raise ReferencePackError('archive')
        except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, RuntimeError) as error:
            raise ReferencePackError('archive') from error
        with self.lock:
            with self.db:
                self.db.execute('DELETE FROM artwork_candidates')
                self.db.executemany('INSERT INTO artwork_candidates VALUES (?,?)', photos)
            self.artwork_revision += 1
        return {'added':len(photos), 'cards':len({card_id for card_id, _ in photos})}

    def resolve(self, value, audio=False):
        if not isinstance(value,str) or len(value)>350 or '\\' in value or value.startswith('/'):
            raise ValueError('Invalid file path')
        if value.startswith('media/'):
            path=(self.directory/value).resolve()
            allowed=path.is_relative_to(self.media.resolve())
        else:
            path=(self.root/value).resolve()
            folders=['Sounds'] if audio else ['reference-photos','data/reference-images','data/recognition-backs']
            allowed=any(path.is_relative_to((self.root/f).resolve()) for f in folders)
        extensions={'.mp3','.wav'} if audio else {'.jpg','.jpeg','.png','.webp'}
        if not allowed or not path.is_file() or path.suffix.lower() not in extensions:
            raise ValueError('File unavailable or unsupported format')
        return path

    def upload(self, kind, name, encoded):
        if kind not in ['image','audio'] or not isinstance(encoded,str) or len(encoded)>16_000_000:
            raise ValueError('File too large (12 MB maximum)')
        try:
            blob=base64.b64decode(encoded,validate=True)
        except Exception as error:
            raise ValueError('Invalid file data') from error
        if not 100<=len(blob)<=IMAGE_LIMIT:
            raise ValueError('File size must be between 100 bytes and 12 MB')
        if kind=='image':
            blob=normalize_photo(blob)
            extension='.jpg'
        else:
            extension=Path(str(name)).suffix.lower()
            if not audio_header(blob, extension):raise ValueError('Use a valid MP3 or WAV file')
        filename=uuid.uuid4().hex+extension
        (self.media/filename).write_bytes(blob)
        return 'media/'+filename

    def import_bundled_packs(self):
        """Install each shipped archive once per profile, preserving existing edits."""
        for source in sorted((self.root/'bundled-packs').glob('*.zip')):
            suffix = source.stem.rsplit('-',1)[-1]
            pack_id = 'bundled:'+(suffix if re.fullmatch('[0-9a-f]{64}', suffix) else source.stem)
            marker = pack_id+':sources-v1'
            if self.db.execute('SELECT 1 FROM reference_packs WHERE id=?', (marker,)).fetchone():
                continue
            try:
                installed = self.db.execute('SELECT 1 FROM reference_packs WHERE id=?', (pack_id,)).fetchone()
                sources = []
                with zipfile.ZipFile(source) as archive:
                    if archive.getinfo('manifest.json').file_size > PACK_MANIFEST_LIMIT:
                        raise ReferencePackError('manifest')
                    kind = json.loads(archive.read('manifest.json'))['format']
                    if kind == 'gwent-reference-pack':
                        profile = bundled_reference_profile(source.name)
                        sources = [('media/reference-'+hashlib.sha256(archive.read(name)).hexdigest()+'.jpg', profile)
                                   for name in read_reference_pack(archive)]
                if installed:
                    result = {'added':0}
                elif kind == 'gwent-reference-pack':
                    result = self.import_reference_pack(source, bundled=True)
                elif kind == 'gwent-voice-pack':
                    result = self.import_voice_pack(source, bundled=True)
                elif kind == 'gwent-retail-artwork-candidates':
                    result = self.import_artwork_pack(source) if not self.has_artwork() else {'added':0}
                else:
                    raise ReferencePackError('manifest')
                with self.db:
                    self.db.executemany('INSERT OR IGNORE INTO reference_sources VALUES (?,?)', sources)
                    self.db.executemany('INSERT OR IGNORE INTO reference_packs VALUES (?)', [(pack_id,), (marker,)])
                print(f'Bundled pack {source.name}: {result["added"]} files added', flush=True)
            except (OSError, ValueError, KeyError, TypeError, RuntimeError, zipfile.BadZipFile, zlib.error) as error:
                print(f'Could not import bundled pack {source.name}: {error}', flush=True)

    @staticmethod
    def catalog_record(card):
        fields = ('id','name','nameEn','description','descriptionEn','faction','type','power','hero','agile','recognitionEnabled','abilities','weather','images','references','voices','englishVoices')
        record = {key:copy.deepcopy(card[key]) for key in fields if key in card}
        record['row'] = card.get('row') or 'melee'
        for key in ('images','references','voices','englishVoices','weather','abilities'):
            record.setdefault(key, [])
        return record

    def export_catalog_pack(self):
        with self.lock:
            stream, total, media = io.BytesIO(), 0, {}
            sources = self.reference_profiles()
            with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as archive:
                def include(value, audio=False):
                    nonlocal total
                    if value not in media:
                        path=self.resolve(value,audio)
                        raw=path.read_bytes();total+=len(raw)
                        if total>760_000_000:raise ReferencePackError('size')
                        name='media/'+hashlib.sha256(raw).hexdigest()+path.suffix.lower()
                        if name not in written:archive.writestr(name,raw);written.add(name)
                        media[value]=name
                    return media[value]
                written, records, profiles = set(), [], {}
                for card in self.document()['cards']:
                    record=self.catalog_record(card)
                    for field in ('images','references','voices','englishVoices'):
                        mapped=[]
                        for value in record[field]:
                            name=include(value,field in ('voices','englishVoices'));mapped.append(name)
                            if field=='references':profiles[name]=sources.get(value,'personal')
                        record[field]=mapped
                    records.append(record)
                backs={key:[include(value) for value in self.overrides.get(key,{}).get('references',[])] for key in LEADER_BACK_FACTIONS}
                for values in backs.values():
                    for name in values:profiles.setdefault(name,'personal')
                # Preserve faction-back source tags as well as ordinary references.
                for value,name in media.items():
                    if value in sources:profiles[name]=sources[value]
                manifest={'format':'gwent-catalog-pack','version':1,'cards':records,'backs':backs,'profiles':profiles}
                payload=json.dumps(manifest,ensure_ascii=False).encode('utf-8')
                if len(payload)>CATALOG_MANIFEST_LIMIT:raise ReferencePackError('size')
                archive.writestr('manifest.json',payload)
            if stream.tell()>CATALOG_PACK_LIMIT:raise ReferencePackError('size')
            return stream.getvalue()

    def import_catalog_pack(self, source, *, preview=False, revision=None, before_commit=None):
        with self.lock, tempfile.TemporaryDirectory(dir=self.directory,prefix='catalog-pack-') as temp:
            if not preview and (type(revision) is not int or revision!=self.revision):raise Conflict('The catalog changed. Preview the ZIP again.')
            staging=Path(temp)
            try:
                with zipfile.ZipFile(source) as archive:
                    entries=archive.infolist();files={e.filename:e for e in entries}
                    if len(entries)>50001 or len(files)!=len(entries) or any(e.is_dir() or e.flag_bits&1 or e.compress_type not in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED) for e in entries):raise ReferencePackError('archive')
                    if sum(e.file_size for e in entries)>768_000_000 or sum(e.compress_size for e in entries)>CATALOG_PACK_LIMIT:raise ReferencePackError('size')
                    info=files.get('manifest.json')
                    if not info or info.file_size>CATALOG_MANIFEST_LIMIT:raise ReferencePackError('manifest')
                    manifest=migrate_ids(json.loads(archive.read(info)))
                    if not isinstance(manifest,dict) or manifest.get('format')!='gwent-catalog-pack' or type(manifest.get('version')) is not int or manifest['version']!=1:raise ReferencePackError('manifest')
                    rows=manifest.get('cards');backs=manifest.get('backs',{});profiles=manifest.get('profiles',{})
                    if not isinstance(rows,list) or not 1<=len(rows)<=500 or not isinstance(backs,dict) or set(backs)-LEADER_BACK_FACTIONS.keys() or not isinstance(profiles,dict):raise ReferencePackError('manifest')
                    media={};used=set();ids=set();records=[]
                    limits={'images':1,'references':REFERENCES_PER_CARD,'voices':30,'englishVoices':30}
                    for row in rows:
                        if not isinstance(row,dict) or not isinstance(row.get('recognitionEnabled'),bool):raise ReferencePackError('manifest')
                        record=self.validate({**row,**{key:[] for key in limits},'recognitionEnabled':False})
                        record.pop('ability',None)
                        if record['id'] in ids:raise ReferencePackError('manifest')
                        ids.add(record['id']);record['recognitionEnabled']=row['recognitionEnabled']
                        for field,limit in limits.items():
                            values=row.get(field,[])
                            if not isinstance(values,list) or len(values)>limit:raise ReferencePackError('manifest')
                            for name in values:
                                pattern=r'media/[0-9a-f]{64}\.(mp3|wav)' if field in ('voices','englishVoices') else r'media/[0-9a-f]{64}\.(jpg|jpeg|png|webp)'
                                if not isinstance(name,str) or not re.fullmatch(pattern,name) or name not in files:raise ReferencePackError('manifest')
                                media[name]=field in ('voices','englishVoices');used.add(name)
                            record[field]=list(dict.fromkeys(values))
                        if record['recognitionEnabled'] and not record['references']:raise ReferencePackError('manifest')
                        records.append(record)
                    for values in backs.values():
                        if not isinstance(values,list) or len(values)>REFERENCES_PER_CARD:raise ReferencePackError('manifest')
                        for name in values:
                            if not isinstance(name,str) or not re.fullmatch(r'media/[0-9a-f]{64}\.(jpg|jpeg|png|webp)',name) or name not in files:raise ReferencePackError('manifest')
                            media[name]=False;used.add(name)
                    if set(files)!={'manifest.json',*used} or set(profiles)-used or any(value not in ('en','ru','personal','classic-art') for value in profiles.values()):raise ReferencePackError('archive')
                    existing={c['id']:self.catalog_record(c) for c in self.document()['cards']}
                    if len(set(existing)|ids)>500:raise ReferencePackError('card_limit')
                    known={}
                    for card in [*existing.values(),*({'references':v.get('references',[])} for key,v in self.overrides.items() if key in LEADER_BACK_FACTIONS)]:
                        for field in limits:
                            for value in card.get(field,[]):
                                try:
                                    path=self.resolve(value,field in ('voices','englishVoices'));raw=path.read_bytes()
                                    known.setdefault(hashlib.sha256(raw).hexdigest()+path.suffix.lower(),value)
                                except (ValueError,OSError):continue
                    mapped={};writes=[]
                    for name,audio in media.items():
                        info=files[name]
                        if not 100<=info.file_size<=IMAGE_LIMIT:raise ReferencePackError('size')
                        raw=archive.read(name);suffix=Path(name).suffix;digest=hashlib.sha256(raw).hexdigest()
                        if Path(name).stem!=digest:raise ReferencePackError('archive')
                        if audio:
                            if not audio_header(raw,suffix):raise ReferencePackError('audio')
                        else:normalize_photo(raw)  # Validate dimensions/format, retain original bytes.
                        path=known.get(digest+suffix,'media/catalog-'+digest+suffix);mapped[name]=path
                        if not self.has_asset(path):
                            (staging/Path(path).name).write_bytes(raw);writes.append(path)
                    updated=dict(self.overrides);changes=[]
                    for record in records:
                        for field in limits:record[field]=[mapped[name] for name in record[field]]
                        old=existing.get(record['id'])
                        if old:
                            for field in ('references','voices','englishVoices'):
                                record[field]=list(dict.fromkeys([*old[field],*record[field]]))
                                if len(record[field])>limits[field]:raise ReferencePackError('card_limit')
                            for key in ('nameEn','descriptionEn'):
                                if key not in record and key in old:record[key]=old[key]
                        fields=[key for key,value in record.items() if old is None or old.get(key)!=value]
                        if fields:
                            updated[record['id']]=record
                            changes.append({'id':record['id'],'name':record['name'],'new':old is None,'fields':fields})
                    back_changes=0
                    for key,values in backs.items():
                        refs=list(dict.fromkeys([*self.overrides.get(key,{}).get('references',[]),*(mapped[name] for name in values)]))
                        if len(refs)>REFERENCES_PER_CARD:raise ReferencePackError('card_limit')
                        if refs!=self.overrides.get(key,{}).get('references',[]):updated[key]={**self.overrides.get(key,{}),'references':refs};back_changes+=1
                    result={'cards':len(changes),'new':sum(c['new'] for c in changes),'updated':sum(not c['new'] for c in changes),'backs':back_changes,'changes':changes,'revision':self.revision}
                    if not preview and (changes or back_changes):
                        if before_commit is not None:
                            before_commit()
                        self._commit_pack(updated,list(dict.fromkeys(writes)),staging,{mapped[name]:value for name,value in profiles.items()})
                        result['revision']=self.revision
                    return result
            except (zipfile.BadZipFile,zlib.error,EOFError,NotImplementedError,RuntimeError,ValueError,RecursionError) as error:
                if isinstance(error,(ReferencePackError,Conflict)):raise
                raise ReferencePackError('manifest') from error

    def export_media_pack(self, kind):
        """Export bounded, re-importable media only; never expose arbitrary paths."""
        if kind == 'catalog':return self.export_catalog_pack()
        if kind not in ('references', 'voices-en', 'voices-ru'):
            raise ReferencePackError('manifest')
        with self.lock:
            stream = io.BytesIO()
            total = 0
            with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as archive:
                if kind == 'references':
                    entries = self.reference_entries(self.reference_profile())
                    if not entries:
                        raise ReferencePackError('empty')
                    if len(entries) > REFERENCE_PACK_ENTRIES:
                        raise ReferencePackError('size')
                    rows = []
                    for i, entry in enumerate(entries):
                        path = self.resolve(entry['image'])
                        total += path.stat().st_size
                        if total > 159_000_000:
                            raise ReferencePackError('size')
                        name = f'images/{i:04d}'+path.suffix.lower()
                        archive.write(path, name)
                        rows.append({'cardId': entry['cardId'], 'image': name})
                    manifest = {'format':'gwent-reference-pack', 'version':1, 'references':rows}
                else:
                    language = kind[-2:]
                    voices = self.voices()['englishCards' if language == 'en' else 'cards']
                    rows, added = [], {}
                    for card in self.cards():
                        files = voices.get(card['id'], {}).get('files', [])
                        if not files:
                            continue
                        names = []
                        for value in files:
                            path = self.resolve(value, audio=True)
                            if value not in added:
                                total += path.stat().st_size
                                if total > 159_000_000 or len(added) >= VOICE_PACK_ENTRIES:
                                    raise ReferencePackError('size')
                                name = f'audio/{len(added):04d}'+path.suffix.lower()
                                archive.write(path, name)
                                added[value] = name
                            names.append(added[value])
                        rows.append({'cardId':card['id'], 'files':names})
                    if not rows:
                        raise ReferencePackError('empty')
                    manifest = {'format':'gwent-voice-pack', 'version':1, 'language':language, 'voices':rows}
                payload = json.dumps(manifest, ensure_ascii=False).encode('utf-8')
                if len(payload) > PACK_MANIFEST_LIMIT:
                    raise ReferencePackError('size')
                archive.writestr('manifest.json', payload)
            if stream.tell() > REFERENCE_PACK_LIMIT:
                raise ReferencePackError('size')
            return stream.getvalue()

    def import_reference_pack(self, source, *, bundled=False):
        with tempfile.TemporaryDirectory(dir=self.directory, prefix='ref-pack-') as temp:
            staging = Path(temp)
            additions, owners = {}, {}
            try:
                with zipfile.ZipFile(source) as archive:
                    mapped = read_reference_pack(archive)
                    known = {card['id'] for card in self.cards()} | LEADER_BACK_FACTIONS.keys()
                    for name, card_id in mapped.items():
                        if card_id not in known:
                            raise ReferencePackError('card', card_id)
                        raw = archive.read(name)
                        filename = 'reference-'+hashlib.sha256(raw).hexdigest()+'.jpg'
                        if card_id == CLASSIC_KAMBI and filename == RETAIL_KAMBI_FILE and RETAIL_KAMBI in known:
                            card_id = RETAIL_KAMBI
                        owner = owners.setdefault(filename, card_id)
                        if owner != card_id:
                            raise ReferencePackError('duplicate', name)
                        target = staging/filename
                        if not target.exists():
                            try:
                                photo = normalize_photo(raw)
                            except ValueError as error:
                                raise ReferencePackError('image', name) from error
                            target.write_bytes(photo)
                        additions.setdefault(card_id, set()).add('media/'+filename)
            except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, RuntimeError) as error:
                raise ReferencePackError('archive') from error
            return self._attach_pack(additions, staging, bundled=bundled)

    def _attach_pack(self, additions, staging, *, bundled=False):
        with self.lock:
            cards = {card['id']: card for card in self.cards()}
            cards.update({key: {'id':key, 'references':self.overrides.get(key, {}).get('references', [])}
                          for key in LEADER_BACK_FACTIONS})
            updated = dict(self.overrides)
            added = []
            affected = set()
            owners = {path: card['id'] for card in cards.values() for path in self.references(card)
                      if path.startswith('media/reference-')}
            # Editor uploads use UUID filenames; compare their bytes as well as
            # pack-addressed paths so an export/re-import cannot add duplicates.
            content_owners = {}
            for card in cards.values():
                for path in self.references(card):
                    try:
                        digest = hashlib.sha256(self.resolve(path).read_bytes()).hexdigest()
                    except (ValueError, OSError):
                        continue
                    content_owners.setdefault(digest, (card['id'], path))

            for card_id, paths in additions.items():
                card = cards[card_id]
                existing = self.references(card)
                eligible = set()
                for path in paths:
                    raw_digest = Path(path).stem.removeprefix('reference-')
                    normalized_digest = hashlib.sha256((staging/Path(path).name).read_bytes()).hexdigest()
                    match = content_owners.get(raw_digest) or content_owners.get(normalized_digest)
                    owner = match[0] if match else owners.get(path, card_id)
                    if owner != card_id:
                        if not bundled:
                            raise ReferencePackError('duplicate', card_id)
                        continue
                    if match:
                        continue
                    eligible.add(path)

                new = sorted(eligible.difference(existing))
                if bundled:
                    new = new[:max(0,REFERENCES_PER_CARD-len(existing))]
                if not new:
                    continue
                if len(existing)+len(new) > REFERENCES_PER_CARD:
                    raise ReferencePackError('card_limit', card_id)
                updated[card_id] = {**updated.get(card_id, {}), 'references': existing+new}
                affected.add(card_id)
                added.extend(new)
            if added:
                self._commit_pack(updated, added, staging)
            backs = affected.intersection(LEADER_BACK_FACTIONS)
            result = {'added':len(added), 'cards':len(affected - backs), 'revision':self.revision,
                      'disabled':sum(cards[card_id].get('recognitionEnabled') is False for card_id in additions)}
            if backs:
                result['backs'] = len(backs)
            return result

    def _commit_pack(self, updated, paths, staging, sources=None):
        created = []
        try:
            for path in paths:
                target = self.directory/path
                if not target.exists():
                    (staging/target.name).replace(target)
                    created.append(target)
            with self.db:
                self.db.execute('INSERT OR REPLACE INTO catalogue VALUES (1,?,?)',
                                (self.revision+1, json.dumps(updated, ensure_ascii=False)))
                if sources:
                    self.db.executemany('INSERT OR IGNORE INTO reference_sources VALUES (?,?)',sources.items())
        except Exception:
            for target in created:
                target.unlink(missing_ok=True)
            raise
        self.overrides = updated
        self.revision += 1

    def learn_reference(self, card_id, variant, revision, blob):
        card_id = canonical_id(card_id)
        photo = normalize_photo(blob)
        path = 'media/reference-'+hashlib.sha256(photo).hexdigest()+'.jpg'
        with self.lock:
            cards = {card['id']: card for card in self.cards()}
            if variant is not None:
                if not isinstance(variant, dict):
                    raise ValueError('Invalid card details')
                variant = self.validate({**variant, 'id':'custom-camera', 'recognitionEnabled':False,
                                         'references':[], 'images':[], 'voices':[], 'englishVoices':[]})
                key = json.dumps(variant, sort_keys=True, ensure_ascii=False).encode('utf-8')
                card_id = 'custom-camera-'+hashlib.sha256(key).hexdigest()[:32]
                variant['id'] = card_id
            elif not isinstance(card_id, str) or card_id not in cards:
                raise ValueError('Unknown card')
            card = cards.get(card_id, variant)
            existing = self.references(card)
            if path in existing and card.get('recognitionEnabled', True):
                return card_id
            if type(revision) is not int or revision != self.revision:
                raise Conflict('The catalog changed. Review the card again.')
            if card_id not in cards and len(cards) >= 500:
                raise ValueError('The catalog is full')
            if path not in existing and len(existing) >= REFERENCES_PER_CARD:
                raise ValueError(f'This card already has {REFERENCES_PER_CARD} references')
            if any(c['id'] != card_id and path in self.references(c) for c in cards.values()):
                raise ValueError('This photo is already attached to another card')
            refs = list(dict.fromkeys([*existing, path]))
            updated = {**self.overrides, card_id: {**(self.overrides.get(card_id) or variant or {}),
                                                   'references':refs, 'recognitionEnabled':True}}
            with tempfile.TemporaryDirectory(dir=self.directory, prefix='learn-') as temp:
                staging = Path(temp)
                (staging/Path(path).name).write_bytes(photo)
                self._commit_pack(updated, [path], staging)
            return card_id

    def import_voice_pack(self, source, *, bundled=False):
        with tempfile.TemporaryDirectory(dir=self.directory, prefix='voice-pack-') as temp:
            staging = Path(temp)
            paths = {}
            try:
                with zipfile.ZipFile(source) as archive:
                    language, mapped, names = read_voice_pack(archive)
                    known = {card['id'] for card in self.cards()}
                    for card_id in mapped:
                        if card_id not in known:
                            raise ReferencePackError('card', card_id)
                    for name in sorted(names):
                        raw = archive.read(name)
                        extension = Path(name).suffix.lower()
                        if not audio_header(raw, extension):
                            raise ReferencePackError('audio', name)
                        filename = 'voice-'+hashlib.sha256(raw).hexdigest()+extension
                        paths[name] = 'media/'+filename
                        (staging/filename).write_bytes(raw)
            except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, RuntimeError) as error:
                raise ReferencePackError('archive') from error

            with self.lock:
                field = VOICE_FIELDS[language]
                voices = self.voices()['englishCards' if language == 'en' else 'cards']
                updated = dict(self.overrides)
                added = []
                affected = 0
                hashes = {}
                for card_id, files in mapped.items():
                    existing = voices.get(card_id, {}).get('files', [])
                    new = list(dict.fromkeys(paths[name] for name in files if paths[name] not in existing))
                    if new:
                        for path in existing:
                            if path not in hashes:
                                try:
                                    with self.resolve(path, audio=True).open('rb') as audio:
                                        hashes[path] = hashlib.file_digest(audio, 'sha256').hexdigest()
                                except (ValueError, OSError):
                                    hashes[path] = None
                        fingerprints = {hashes[path] for path in existing}
                        new = [path for path in new if Path(path).stem[6:] not in fingerprints]
                    if bundled:
                        new = new[:max(0,30-len(existing))]
                    if not new:
                        continue
                    if len(existing)+len(new) > 30:
                        raise ReferencePackError('voice_limit', card_id)
                    updated[card_id] = {**updated.get(card_id, {}), field:existing+new}
                    added.extend(new)
                    affected += 1
                if added:
                    self._commit_pack(updated, dict.fromkeys(added), staging)
                return {'added':len(added), 'cards':affected, 'language':language}

    def validate(self, raw):
        raw = migrate_ids(raw)
        if not isinstance(raw,dict):raise ValueError('Missing card')
        key=raw.get('id')
        if not isinstance(key,str) or not re.fullmatch(r'[\w-]{3,160}',key) or key.startswith('__'):
            raise ValueError('ID must contain 3 to 160 letters, digits, hyphens or underscores without spaces')
        out={'id':key}
        for field,limit in [('name',160),('description',6000),('faction',80)]:
            value=raw.get(field,'')
            if not isinstance(value,str) or len(value)>limit:raise ValueError('Field too long: '+field)
            out[field]=value.strip()
        if not out['name']:raise ValueError('Enter a name')
        for field,limit in [('nameEn',160),('descriptionEn',6000)]:
            if field not in raw:continue
            value=raw[field]
            if not isinstance(value,str) or len(value)>limit:raise ValueError('Invalid translation '+field)
            out[field]=value.strip()
        if type(raw.get('power')) is not int or not 0<=raw['power']<=999:raise ValueError('Power must be an integer from 0 to 999')
        out['power']=raw['power']
        for field,values in [('type',{'unit','special','weather','leader'}),('row',{'melee','ranged','siege'})]:
            if raw.get(field) not in values:raise ValueError('Invalid field: '+field)
            out[field]=raw[field]
        for field in ['hero','agile','recognitionEnabled']:
            if type(raw.get(field)) is not bool:raise ValueError('Invalid toggle: '+field)
            out[field]=raw[field]
        abilities=raw.get('abilities',[])
        if not isinstance(abilities,list) or any(not isinstance(a,str) or a not in ABILITIES for a in abilities):raise ValueError('Unknown ability')
        out['abilities']=sorted(set(abilities))
        out['ability']='hero' if out['hero'] else 'none'
        weather=raw.get('weather',[])
        if not isinstance(weather,list) or any(w not in ['frost','fog','rain','clear'] for w in weather):raise ValueError('Unknown weather')
        if 'clear' in weather and len(set(weather))>1:raise ValueError('Clear weather cannot be combined with other weather')
        out['weather']=list(dict.fromkeys(weather))
        for field,audio,limit in [('images',False,1),('references',False,REFERENCES_PER_CARD),('voices',True,30),('englishVoices',True,30)]:
            if field=='englishVoices' and field not in raw:continue
            values=raw.get(field,[])
            if not isinstance(values,list) or len(values)>limit:raise ValueError('Too many files: '+field)
            for value in values:self.resolve(value,audio)
            out[field]=list(dict.fromkeys(values))
        if out['recognitionEnabled'] and not out['references']:raise ValueError('Add a reference photo or disable recognition')
        return out

    def save(self, raw, revision, *, before_commit=None):
        card=self.validate(raw)
        with self.lock:
            if type(revision) is not int or revision != self.revision:
                raise Conflict('The catalog changed. Reload it before saving.')
            if card['id'] not in {c['id'] for c in self.cards()} and len(self.cards())>=500:raise ValueError('The catalog can contain up to 500 cards')
            for field in ('englishVoices','nameEn','descriptionEn'):
                if field not in card and field in self.overrides.get(card['id'],{}):
                    card[field]=self.overrides[card['id']][field]
            updated={**self.overrides,card['id']:card}
            if before_commit is not None:
                before_commit()
            with self.db:self.db.execute('INSERT OR REPLACE INTO catalogue VALUES (1,?,?)',(self.revision+1,json.dumps(updated,ensure_ascii=False)))
            self.overrides=updated
            self.revision+=1
            return self.document()

    def close(self):
        self.db.close()
