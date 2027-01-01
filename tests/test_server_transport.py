import io
import unittest
from unittest.mock import patch

from backend import vision_server


class TransportTests(unittest.TestCase):
    def test_only_audio_files_inside_sounds_are_served(self):
        import http.client
        import threading
        from http.server import ThreadingHTTPServer
        from pathlib import Path
        from tempfile import TemporaryDirectory

        with TemporaryDirectory() as directory, patch.object(vision_server, "ROOT", Path(directory)):
            root = Path(directory)
            (root / "Sounds").mkdir()
            (root / "Sounds/card placed.wav").write_bytes(b"sound")
            (root / "Sounds/notes.txt").write_bytes(b"notes")
            (root / "outside.wav").write_bytes(b"outside")
            with ThreadingHTTPServer(("127.0.0.1", 0), vision_server.Handler) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    for route, status in [
                        ("/Sounds/card%20placed.wav", 200),
                        ("/Sounds/notes.txt", 404),
                        ("/Sounds/%2e%2e/outside.wav", 404),
                    ]:
                        with self.subTest(route=route):
                            connection = http.client.HTTPConnection(*server.server_address, timeout=5)
                            try:
                                connection.request("GET", route)
                                response = connection.getresponse()
                                self.assertEqual(response.status, status)
                                if status == 200:
                                    self.assertEqual(response.read(), b"sound")
                            finally:
                                connection.close()
                finally:
                    server.shutdown()
                    thread.join()

    def test_browser_handoff_is_local_authenticated_one_use_and_expires(self):
        import http.client
        import json
        import threading
        from http.server import ThreadingHTTPServer

        with ThreadingHTTPServer(("127.0.0.1", 0), vision_server.Handler) as server:
            server.desktop_session = "a" * 64
            server.browser_ticket_lock = threading.Lock()
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            def request(method, path, headers=None):
                connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                connection.request(method, path, headers=headers or {})
                response = connection.getresponse()
                result = (response.status, dict(response.getheaders()), response.read())
                connection.close()
                return result

            owner = {"Cookie": "gwent_desktop=" + server.desktop_session}
            try:
                self.assertEqual(request("POST", "/api/desktop/browser")[0], 403)
                self.assertEqual(
                    request("POST", "/api/desktop/browser", owner | {"Origin": "https://other.example"})[0],
                    403,
                )
                status, _, body = request("POST", "/api/desktop/browser", owner)
                self.assertEqual(status, 200)
                ticket = json.loads(body)["ticket"]
                path = "/desktop-browser?ticket=" + ticket
                self.assertEqual(request("GET", path, {"Host": "untrusted.example"})[0], 403)
                self.assertEqual(request("GET", path, {"Sec-Fetch-Site": "cross-site"})[0], 403)
                self.assertEqual(request("GET", path + "bad")[0], 403)
                status, headers, _ = request("GET", path)
                self.assertEqual(status, 303)
                self.assertEqual(headers["Location"], "/index.html")
                self.assertIn("HttpOnly", headers["Set-Cookie"])
                self.assertIn("SameSite=Strict", headers["Set-Cookie"])
                self.assertNotIn("Max-Age", headers["Set-Cookie"])
                self.assertNotIn("Expires", headers["Set-Cookie"])
                self.assertEqual(headers["Cache-Control"], "no-store")
                self.assertEqual(headers["Referrer-Policy"], "no-referrer")
                browser = {"Cookie": headers["Set-Cookie"].split(";")[0]}
                self.assertEqual(request("GET", "/index.html", browser)[0], 200)
                # The handoff code expires; the actual browser session has no timer.
                with patch.object(
                    vision_server.time, "monotonic", return_value=vision_server.time.monotonic() + 30 * 86400
                ):
                    self.assertEqual(request("GET", "/index.html", browser)[0], 200)
                    self.assertEqual(request("GET", "/camera.html", browser)[0], 200)
                self.assertEqual(request("GET", path)[0], 403)
                _, _, body = request("POST", "/api/desktop/browser", owner)
                ticket = json.loads(body)["ticket"]
                server.browser_ticket = (ticket, 0)
                self.assertEqual(request("GET", "/desktop-browser?ticket=" + ticket)[0], 403)
                self.assertEqual(request("GET", "/index.html", browser)[0], 200)
            finally:
                server.shutdown()
                thread.join()

    def test_busy_reply_drains_upload_before_acquiring_lock(self):
        payload = b'{"image":"' + b"a" * 10000 + b'"}'
        handler = object.__new__(vision_server.Handler)
        handler.path = "/api/vision/scan"
        handler.headers = {"Content-Length": str(len(payload))}
        handler.rfile = io.BytesIO(payload)
        replies = []
        handler.json_response = lambda data, status=200: replies.append((data, status))

        class BusyLock:
            def acquire(inner, timeout):
                self.assertEqual(timeout, 2)
                self.assertEqual(handler.rfile.tell(), len(payload))
                return False

        with patch.object(vision_server, "LOCK", BusyLock()):
            handler.do_POST()
        self.assertEqual(replies[0][1], 429)


class CameraSettingsTests(unittest.TestCase):
    def test_persistence_merge_seed_and_atomic_validation(self):
        import tempfile
        from pathlib import Path

        from backend.registry_store import RegistryStore

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RegistryStore(root, root, [])
            self.assertEqual(store.camera_settings()["settings"], {})
            store.camera_settings({"field-layout": "nlg-paired", "vision-fps": "15"}, seed=True)
            store.camera_settings({"vision-fps": "30"})
            store.camera_settings({"field-layout": "classic"}, seed=True)
            self.assertEqual(
                store.camera_settings()["settings"], {"field-layout": "nlg-paired", "vision-fps": "30"}
            )
            for invalid in [
                {"sound-volume": 12},
                {"vision-fps": "900"},
                {"vision-align": "false"},
                {"vision-threshold": float("nan")},
                {"field-layout": "unknown"},
                {"vision-fps": "10", "zones-auto": None},
            ]:
                with self.assertRaises(ValueError):
                    store.camera_settings(invalid)
            self.assertEqual(store.camera_settings()["settings"]["vision-fps"], "30")
            store.close()
            store = RegistryStore(root, root, [])
            self.assertEqual(store.camera_settings()["settings"]["field-layout"], "nlg-paired")
            store.close()

    def test_manual_template_selection_survives_registry_restart(self):
        import tempfile
        from pathlib import Path

        from backend.registry_store import RegistryStore

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for layout in ("manual", "manual-retail", "manual-paired"):
                store = RegistryStore(root, root, [])
                store.camera_settings({"field-layout": layout})
                store.close()
                store = RegistryStore(root, root, [])
                self.assertEqual(store.camera_settings()["settings"]["field-layout"], layout)
                store.close()

    def test_http_settings_get_and_patch(self):
        import json
        import tempfile
        import threading
        import urllib.request
        from http.server import ThreadingHTTPServer
        from pathlib import Path

        from backend.registry_store import RegistryStore

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = RegistryStore(root, root, [])
            with (
                patch.object(vision_server, "REGISTRY", store),
                patch.object(vision_server.Handler, "desktop_authorized", return_value=True),
            ):
                with ThreadingHTTPServer(("127.0.0.1", 0), vision_server.Handler) as server:
                    thread = threading.Thread(target=server.serve_forever, daemon=True)
                    thread.start()
                    try:
                        url = "http://127.0.0.1:" + str(server.server_port) + "/api/camera-settings"
                        req = urllib.request.Request(
                            url,
                            data=json.dumps(
                                {"settings": {"zones-auto": False, "vision-threshold": 40}}
                            ).encode(),
                            headers={"Content-Type": "application/json"},
                        )
                        with urllib.request.urlopen(req) as response:
                            self.assertEqual(json.load(response)["settings"]["zones-auto"], False)
                        with urllib.request.urlopen(url) as response:
                            self.assertEqual(json.load(response)["settings"]["vision-threshold"], 40)
                    finally:
                        server.shutdown()
                        thread.join()
            store.close()


if __name__ == "__main__":
    unittest.main()
