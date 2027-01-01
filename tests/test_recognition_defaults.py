"""Shared recognition defaults must survive handoff to another camera."""
import tempfile
import unittest

from backend.registry_store import RegistryStore


class RecognitionDefaultsTests(unittest.TestCase):
    def setUp(self):
        state = tempfile.TemporaryDirectory()
        self.addCleanup(state.cleanup)
        self.store = RegistryStore(state.name, state.name, [])
        self.addCleanup(self.store.close)

    def language(self, mode, selected=True):
        result = self.store.camera_settings(
            {'retail-art': mode == 'international'}, seed=True,
            recognition_default=mode, selected=selected)
        self.assertEqual(set(result['settings']), {'retail-art'})
        return result['referenceProfile'], result['settings']['retail-art']

    def test_initial_international_setup_and_second_camera(self):
        self.assertEqual(self.language('international', selected=False), ('en', True))
        self.assertEqual(self.language('ru', selected=False), ('en', True))
        self.store.set_reference_profile('ru', seed=True)
        self.assertEqual(self.store.reference_profile(), 'en')

    def test_selection_after_first_setup(self):
        self.assertEqual(self.language('en', selected=False), ('all', False))
        self.store.set_reference_profile('en', seed=True)
        self.assertEqual(self.language('international'), ('en', True))
        self.assertEqual(self.language('ru'), ('ru', False))
        self.assertEqual(self.language('international'), ('en', True))
        self.assertEqual(self.language('en'), ('en', False))

    def test_manual_choices_win(self):
        self.language('international')
        self.store.camera_settings({'retail-art': False})
        self.assertEqual(self.language('international'), ('en', False))
        self.store.set_reference_profile('personal')
        self.assertEqual(self.language('international'), ('personal', False))

    def test_manual_opt_in_survives_english_selection(self):
        self.store.set_reference_profile('en')
        self.store.camera_settings({'retail-art': True})
        self.assertEqual(self.language('en'), ('en', True))
