"""Build recognition snapshots off the scan path and publish one at a time."""
import json
import threading


class RecognitionIndex:
    def __init__(self, registry, factory, scan_lock):
        self._registry = registry
        self._factory = factory
        self._scan_lock = scan_lock
        self._lock = threading.Lock()
        self._worker = None
        self._pending = self._force = self._closed = False
        self._signature = None
        self._status = {'state': 'building', 'revision': 0, 'error': None}
        # Startup must fail synchronously if there is no usable first index.
        self._build(force=True)
        while self._pending:
            self._pending = self._force = False
            self._build(force=True)

    def status(self):
        with self._lock:
            return self._status.copy()

    def health(self):
        with self._lock:
            matcher = self._matcher
            return {'ok': True, 'references': len(matcher.refs), 'indexState': self._status['state'],
                    'retailIllustrations': matcher.illustrations.count,
                    'retailArtReady': matcher.illustrations.matcher is not None,
                    'matcher': 'cuda' if matcher.gpu is not None else 'cpu',
                    'gpuFallback': matcher.gpu_error, 'referenceProfile': self._profile}

    def for_scan(self):
        """The caller holds the scan lock through matching and leader-back checks."""
        selected = self._registry.reference_profile()
        with self._lock:
            return self._matcher if selected == self._profile else None

    def profile_changed(self):
        selected = self._registry.reference_profile()
        with self._lock:
            if selected == self._profile and self._status['state'] == 'ready':
                return
        self.request()

    def voice_changed(self):
        with self._lock:
            if self._status['state'] == 'ready':
                self._status['revision'] = self._registry.revision
            elif self._status['state'] == 'building':
                self._pending = True

    def request(self, *, force=False):
        with self._lock:
            if self._closed:
                return
            self._status.update(state='building', error=None)
            self._pending = True
            self._force |= force
            if self._worker is None:
                self._worker = threading.Thread(target=self._run, name='recognition-index', daemon=True)
                self._worker.start()

    def _run(self):
        while True:
            # Consume the queue or retire under the same lock used by request().
            with self._lock:
                if not self._pending or self._closed:
                    self._worker = None
                    return
                force = self._force
                self._pending = self._force = False
            try:
                self._build(force)
            except Exception as error:
                with self._lock:
                    if not self._pending:
                        self._status.update(state='error', error=str(error)[:300])

    def _build(self, force):
        registry = self._registry
        with registry.lock:
            revision = registry.revision
            profile = registry.reference_profile()
            cards = [dict(card, images=[]) for card in registry.cards()
                     if card.get('recognitionEnabled', True)]
            entries = registry.reference_entries(profile)
            art_revision = registry.illustration_revision if profile == 'en' else None

        signature = json.dumps([profile, entries, cards, art_revision], sort_keys=True)
        if force or signature != self._signature:
            illustrations = registry.retail_illustrations() if profile == 'en' else []
            candidate = self._factory(cards, entries, registry.directory, profile=profile, illustrations=illustrations)
        else:
            candidate = self._matcher

        if profile == 'en' and registry.camera_settings()['settings'].get('retail-art'):
            candidate.illustrations.prepare()

        # Never hold the registry or queue lock while waiting for a scan to finish.
        with self._scan_lock, registry.lock, self._lock:
            if (revision != registry.revision or profile != registry.reference_profile()
                    or (profile == 'en' and art_revision != registry.illustration_revision)):
                self._pending = True
                self._force |= force
                return
            self._matcher = candidate
            self._profile = profile
            self._signature = signature
            self._status.update(revision=revision, error=None,
                                state='building' if self._pending else 'ready')

    def wait(self):
        with self._lock:
            worker = self._worker
        if worker is not None:
            worker.join()

    def close(self):
        with self._lock:
            self._closed = True
        self.wait()
