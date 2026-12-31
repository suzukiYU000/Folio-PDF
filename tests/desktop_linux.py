"""End-to-end Linux check using a private X server, session bus and fake Codex."""
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib import request, error

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'src-tauri/target/release/folio-desktop'


def isolated_run():
    with tempfile.TemporaryDirectory(prefix='folio-desktop-') as work:
        home = Path(work)
        fake = home / 'codex'
        shutil.copyfile(ROOT / 'tests/stub-codex.mjs', fake)
        fake.chmod(0o700)
        env = dict(os.environ, HOME=work, XDG_RUNTIME_DIR=work, XDG_CURRENT_DESKTOP='Folio',
                   XDG_DATA_HOME=str(home / 'data'), XDG_CONFIG_HOME=str(home / 'config'),
                   XDG_CACHE_HOME=str(home / 'cache'), GDK_BACKEND='x11', GIO_USE_VFS='local',
                   TAURI_WEBVIEW_AUTOMATION='true', PATH=work + os.pathsep + os.environ['PATH'])
        env.pop('WAYLAND_DISPLAY', None)
        subprocess.run(['xvfb-run', '-a', '-s', '-screen 0 1500x1060x24', 'dbus-run-session', '--',
                        sys.executable, __file__, '--isolated', work], env=env, check=True, cwd=work)


def wait(check, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(.15)
    raise TimeoutError(f'Timed out in check on line {check.__code__.co_firstlineno}')


def dialog(title, key):
    def xdo(*args):
        return subprocess.run(['xdotool', *args], timeout=5, capture_output=True, text=True).stdout.strip()
    window = wait(lambda: xdo('search', '--onlyvisible', '--name', title)).splitlines()[-1]
    xdo('windowfocus', '--sync', window)
    xdo('key', key)


class Driver:
    session = ''

    def __init__(self):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        self.url = 'http://127.0.0.1:' + str(port)
        self.driver = subprocess.Popen(['WebKitWebDriver', '--port=' + str(port)])

    def call(self, path, data=None, method=None):
        body = None if data is None else json.dumps(data).encode()
        req = request.Request(self.url + path, data=body, method=method,
                              headers={'Content-Type': 'application/json'})
        with request.urlopen(req, timeout=30) as res:
            return json.load(res)['value']

    def ready(self):
        try:
            return self.call('/status')
        except error.URLError:
            return False

    def start(self, *args):
        options = {'webkitgtk:browserOptions': {'binary': str(APP), 'args': list(args)}}
        result = self.call('/session', {'capabilities': {'alwaysMatch': options}})
        self.session = '/session/' + result['sessionId']
        wait(self.saved)

    def end(self):
        if self.session:
            self.call(self.session, method='DELETE')
            self.session = ''

    def js(self, script, *args):
        return self.call(self.session + '/execute/sync', {'script': script, 'args': list(args)})

    def saved(self):
        return self.js('return !!document.querySelector(".paper canvas[width]") && '
                       'document.body.innerText.includes("復元用に保存済み")')

    def click(self, label):
        wait(lambda: self.js('''
          const button=Array.from(document.querySelectorAll('button')).find(b=>
            b.getAttribute('aria-label')===arguments[0] && b.offsetWidth && !b.disabled)
          if (!button) return false
          button.click()
          return true
        ''', label))

    def key(self, key, shift=False):
        self.js('document.body.dispatchEvent(new KeyboardEvent("keydown",'
                '{bubbles:true,ctrlKey:true,key:arguments[0],shiftKey:arguments[1]}))', key, shift)

    def tabs(self):
        return self.js('return Array.from(document.querySelectorAll("[role=tab]"),'
                       'b=>b.getAttribute("aria-label"))')

    def dirty(self):
        return self.js('return document.title.includes("•")')

    def idle(self):
        return self.js('return !document.querySelector(".workspace[inert]")')


def exercise(app, home):
    source = home / '旅のしおり.pdf'
    second = home / '別名.pdf'
    original = (ROOT / 'assets/sample.pdf').read_bytes()
    source.write_bytes(original)
    second.write_bytes(original)
    wait(app.ready)
    app.start(str(source))
    assert app.tabs() == [source.name]
    app.click('AIに依頼')
    app.js('''
      const field=document.querySelector(".ai-task textarea")
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(field,"edit")
      field.dispatchEvent(new Event("input",{bubbles:true}))
    ''')
    app.click('Codexに依頼')
    app.click('変更を反映')
    wait(lambda: app.dirty() and app.saved())
    app.key('s')
    dialog('元のファイルに上書きしますか', 'Escape')
    wait(app.idle)
    assert source.read_bytes() == original and app.dirty()
    app.key('s')
    dialog('元のファイルに上書きしますか', 'Return')
    wait(lambda: not app.dirty() and app.saved())
    assert source.read_bytes().startswith(b'%PDF-') and source.read_bytes() != original
    subprocess.run([APP, second], timeout=15, check=True)
    wait(lambda: len(app.tabs()) == 2 and app.saved())
    assert app.tabs() == [source.name, second.name]
    app.end()
    app.start()
    assert app.tabs() == [source.name, second.name]
    app.js('document.querySelector("[role=tab]").click()')
    wait(lambda: app.js('return document.title.includes("旅のしおり")'))
    assert not app.dirty()
    app.key('z')
    wait(lambda: app.dirty() and app.saved())
    app.key('s', shift=True)
    dialog('名前を付けて保存', 'Escape')
    wait(app.idle)
    assert app.dirty()
    app.key('o')
    dialog('文書を開く', 'Escape')
    assert second.read_bytes() == original
    from desktop_mcp import exercise_mcp
    exercise_mcp(app, home, APP, wait, dialog, original)
    print('Desktop OK: open, simulated AI edit, cancel, save, second launch, restore, undo, Save As')


if __name__ == '__main__':
    if len(sys.argv) == 1:
        isolated_run()
    else:
        folder = Path(sys.argv[2])
        if (sys.argv[1] != '--isolated' or Path.home() != folder or Path.cwd() != folder
                or shutil.which('codex') != str(folder / 'codex')
                or (folder / 'codex').read_bytes() != (ROOT / 'tests/stub-codex.mjs').read_bytes()):
            raise SystemExit('Refusing to run without the temporary profile and stub')
        driver = Driver()
        try:
            exercise(driver, folder)
        finally:
            try:
                driver.end()
            finally:
                driver.driver.terminate()
                driver.driver.wait(timeout=5)
