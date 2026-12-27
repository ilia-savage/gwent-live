"""One persistent match, atomic actions, long-poll notifications and deduplication."""
import json
from contextlib import contextmanager
import os
from pathlib import Path
import sqlite3
import subprocess
import threading
import time
from backend.card_ids import migrate_ids


class GameStore:
    def __init__(self,path,root):
        self.root=Path(root)
        Path(path).parent.mkdir(parents=True,exist_ok=True)
        self.db=sqlite3.connect(path,check_same_thread=False)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('CREATE TABLE IF NOT EXISTS game (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, document TEXT NOT NULL)')
        self.db.execute('CREATE TABLE IF NOT EXISTS commands (id TEXT PRIMARY KEY)')
        self.db.commit()
        self.condition=threading.Condition(threading.RLock())
        self.worker=None
        self.catalog_provider=None
        row=self.db.execute('SELECT revision,document FROM game WHERE id=1').fetchone()
        self.document={'revision':row[0],**json.loads(row[1])} if row else {'revision':0,'state':None,'view':None}
        migrated = migrate_ids(self.document)
        if migrated != self.document:
            migrated['revision'] += 1
            with self.db:
                self.db.execute('UPDATE game SET revision=?,document=? WHERE id=1',
                                (migrated['revision'],json.dumps({k:v for k,v in migrated.items() if k!='revision'},ensure_ascii=False)))
            self.document = migrated

    def engine(self,state,action):
        if self.worker is None or self.worker.poll() is not None:
            self.worker=subprocess.Popen([os.environ.get('GWENT_NODE','node'),'--max-old-space-size=96','game/game-worker.js'],cwd=self.root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='utf-8',bufsize=1)
        self.worker.stdin.write(json.dumps({'state':state,'action':action,'catalog':self.engine_catalog()},ensure_ascii=False)+'\n')
        self.worker.stdin.flush()
        line=self.worker.stdout.readline()
        if not line:raise RuntimeError('Game engine unavailable')
        result=json.loads(line)
        if 'error' in result:raise ValueError(result['error'])
        return result

    def engine_catalog(self):
        return self.catalog_provider() if self.catalog_provider else None

    @contextmanager
    def catalog_change(self, catalog_revision):
        """Serialize a catalog write with match actions, which also lock the match first."""
        with self.condition:
            def pin_before_commit():
                state = self.document['state']
                if state is None or state.get('matchCatalog') is not None:
                    return
                # A failed registry write can leave the same revision for a later match.
                command = f"pin-catalog-{catalog_revision}-{self.document['revision']}"
                self.act(command, {'type': 'pin-catalog', 'cards': self.engine_catalog()})

            yield pin_before_commit

    def read(self,after=-1,wait=0):
        deadline=time.monotonic()+min(20,max(0,wait))
        with self.condition:
            while self.document['revision']<=after and time.monotonic()<deadline:
                self.condition.wait(deadline-time.monotonic())
            return dict(self.document)

    def act(self,command_id,action):
        action = migrate_ids(action)
        if not isinstance(command_id,str) or not 8<=len(command_id)<=120:raise ValueError('Invalid command ID')
        if not isinstance(action,dict):raise ValueError('Missing action')
        with self.condition:
            if self.db.execute('SELECT 1 FROM commands WHERE id=?',(command_id,)).fetchone():return dict(self.document)
            if action.get('type')=='import' and self.document['state'] is not None:return dict(self.document)
            if self.document['state'] is None and action.get('type') not in ('import','new-game'):raise ValueError('Start a match on the Camera page first')
            result=self.engine(self.document['state'],action)
            if result['state']==self.document['state']:
                with self.db:self.db.execute('INSERT INTO commands VALUES (?)',(command_id,))
                return dict(self.document)
            revision=self.document['revision']+1
            with self.db:
                self.db.execute('INSERT OR REPLACE INTO game VALUES (1,?,?)',(revision,json.dumps(result,ensure_ascii=False)))
                self.db.execute('INSERT INTO commands VALUES (?)',(command_id,))
                self.db.execute('DELETE FROM commands WHERE rowid NOT IN (SELECT rowid FROM commands ORDER BY rowid DESC LIMIT 2000)')
            self.document={'revision':revision,**result}
            self.condition.notify_all()
            return dict(self.document)

    def close(self):
        with self.condition:
            if self.worker:
                self.worker.terminate()
                self.worker.wait(timeout=5)
                self.worker.stdin.close();self.worker.stdout.close()
            self.db.close()
