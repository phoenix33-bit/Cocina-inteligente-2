"""Pruebas sin red para los dos alojamientos. Python >= 3.11 y Node >= 22."""
import json
import os
from pathlib import Path
from shutil import copyfile
from subprocess import run
from tempfile import TemporaryDirectory
import tomllib
import unittest

ROOT = Path(__file__).resolve().parents[1]
PAGE = "/inventory-v09.html"
PUBLIC = "sb_publishable_offline_fixture_only_1234"
NL_SITE = "https://ksc-offline.netlify.app"
VC_SITE = "https://ksc-offline.vercel.app"
NL = dict(NETLIFY="true", CONTEXT="production", URL=NL_SITE, KSC_ORIGIN=NL_SITE,
          KSC_PUBLISHABLE_KEY=PUBLIC)
VC = dict(VERCEL="1", VERCEL_ENV="production", VERCEL_TARGET_ENV="production",
          KSC_ORIGIN=VC_SITE, KSC_PUBLISHABLE_KEY=PUBLIC)


class Web(unittest.TestCase):
    def test_configuracion(self):
        nl = tomllib.loads((ROOT / "netlify.toml").read_text(encoding="utf8"))
        vc = json.loads((ROOT / "vercel.json").read_text(encoding="utf8"))
        self.assertEqual(nl["build"]["command"], "node build.mjs")
        self.assertEqual(vc["buildCommand"], nl["build"]["command"])
        self.assertEqual(nl["build"]["publish"], "public")
        self.assertEqual(vc["outputDirectory"], "public")
        self.assertEqual(vc["git"]["deploymentEnabled"], {"produccion": False})
        self.assertIs(nl["build"]["processing"]["html"]["pretty_urls"], False)
        self.assertIs(vc["cleanUrls"], False)
        self.assertEqual(nl["redirects"], [
            {"from": "/", "to": PAGE, "status": 302, "force": True}])
        self.assertEqual(vc["redirects"], [
            {"source": "/", "destination": PAGE, "permanent": False}])
        self.assertEqual(nl["headers"][0]["for"], "/*")
        self.assertEqual(vc["headers"][0]["source"], "/(.*)")
        expected = {"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
                    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                    "X-Robots-Tag": "noindex, nofollow"}
        self.assertEqual(nl["headers"][0]["values"], expected)
        self.assertEqual({h["key"]: h["value"] for h in vc["headers"][0]["headers"]}, expected)

    def build(self, config, *, reject=False, dirty=False):
        with TemporaryDirectory() as work:
            base = Path(work)
            for name in ("build.mjs", "inventory-v09.html.in"):
                copyfile(ROOT / name, base / name)
            out = base / "public"
            if dirty:
                out.mkdir()
                (out / "previo.txt").write_text("conservar")
            env = {k: os.environ[k] for k in ("PATH", "SystemRoot") if k in os.environ}
            proc = run(["node", "build.mjs"], cwd=base, env=env | config,
                       capture_output=True, text=True, timeout=15)
            if config.get("KSC_PUBLISHABLE_KEY"):
                self.assertNotIn(config["KSC_PUBLISHABLE_KEY"], proc.stdout + proc.stderr)
            if reject:
                self.assertNotEqual(proc.returncode, 0)
                if dirty:
                    self.assertEqual([p.name for p in out.iterdir()], ["previo.txt"])
                    self.assertEqual((out / "previo.txt").read_text(), "conservar")
                else:
                    self.assertFalse(out.exists())
                return
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual([p.name for p in out.iterdir()], [PAGE[1:]])
            html = (out / PAGE[1:]).read_text(encoding="utf8")
            self.assertIn("window.location.origin!=='" + config["KSC_ORIGIN"] + "'", html)
            self.assertIn("redirectTo:window.location.origin+'" + PAGE + "'", html)
            self.assertNotIn("@@KSC_", html)
            self.assertIn(PUBLIC, html)
            self.assertIn("PROD v0.9.18", html)
            self.assertIn("const SUPABASE_URL='https://kbahtxxidtyyrtuduokw.supabase.co'", html)
            self.assertIn("kitchen-v09-prod-draft:", html)
            self.assertIn("environment:'PROD'", html)
            self.assertIn("KSC-PROD-1", html)
            self.assertNotRegex(html, r"TEST|sb_secret_|service_role|\b(?:starters|DEFCATS|EXTRA|sauceNames)\b|\binitial\s*:\s*\d")
            self.assertIn("action:'ticket'", html)
            self.assertIn("ticket:token.id", html)
            return html

    def test_comparacion(self):
        nl = self.build(NL)
        vc = self.build(VC)
        self.assertEqual(nl.replace(NL_SITE, VC_SITE), vc)
        domain = "https://cocina.example.org"
        self.assertEqual(self.build(NL | dict(URL=domain, KSC_ORIGIN=domain)),
                         self.build(VC | dict(KSC_ORIGIN=domain)))

    def test_entornos(self):
        cases = [NL | dict(CONTEXT=c) for c in ("", "deploy-preview", "branch-deploy", "dev")]
        cases += [VC | dict(VERCEL_ENV=c) for c in ("", "preview", "development")]
        cases += [VC | dict(VERCEL_TARGET_ENV="staging"), NL | VC, NL | dict(VERCEL_ENV="preview"),
                  VC | dict(CONTEXT="dev"), {}, NL | dict(URL="https://different.example.org")]
        for i, env in enumerate(cases):
            with self.subTest(i=i):
                self.build(env, reject=True)

    def test_origen(self):
        for origin in ("", "http://cocina.example.org", "https://cocina.example.org/",
                       "https://cocina.example.org:8080", "https://test.example.org",
                       "https://cocina.example.org/login", "https://preview.example.org",
                       "https://abc--proyecto.netlify.app", VC_SITE):
            with self.subTest(origin=origin):
                self.build(NL | dict(KSC_ORIGIN=origin, URL=origin), reject=True)
        self.build(VC | dict(KSC_ORIGIN=NL_SITE), reject=True)

    def test_valores_y_carpeta(self):
        for env in (NL, VC):
            with self.subTest(host=env["KSC_ORIGIN"]):
                for key in ("", "sb_secret_offline_fixture_only_1234", "incorrecta"):
                    self.build(env | dict(KSC_PUBLISHABLE_KEY=key), reject=True)
                self.build(env, reject=True, dirty=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
