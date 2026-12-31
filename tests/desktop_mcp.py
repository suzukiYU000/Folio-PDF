"""Actual stdio traffic against a Tauri tab, called only by desktop_linux.py's private X session."""
import json
import select
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor


class Client:
    def __init__(self, exe):
        self.proc = subprocess.Popen([exe, '--mcp'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.counter = 0
        hello = self.rpc("initialize", dict(protocolVersion="2025-11-25", capabilities={},
                                            clientInfo={"name": "FolioTest", "version": "1"}))
        assert hello["serverInfo"]["name"] == "folio-pdf"
        self.rpc("notifications/initialized", {}, notify=True)
        tools = self.rpc("tools/list", {})["tools"]
        assert {t["name"] for t in tools} == {"folio_status", "folio_inspect", "folio_edit", "folio_undo", "folio_save_as"}

    def rpc(self, method, params, notify=False):
        self.counter += 1
        data = dict(jsonrpc="2.0", method=method, params=params)
        if not notify:
            data["id"] = self.counter
        print(json.dumps(data), file=self.proc.stdin, flush=True)
        if not notify:
            assert select.select([self.proc.stdout], [], [], 18)[0], method
            response = json.loads(self.proc.stdout.readline())
            assert response["id"] == self.counter and "result" in response, response.get("error")
            return response["result"]

    def call(self, name, fail=False, **args):
        result = self.rpc("tools/call", {"name": "folio_" + name, "arguments": args})
        body = result["structuredContent"]
        assert bool(result.get("isError")) == fail, (name, body.get("error"))
        return body

    def close(self):
        self.proc.stdin.close()
        assert self.proc.wait(timeout=5) == 0


def save_at(path, wait):
    def xdo(*args):
        return subprocess.run(['xdotool', *args], timeout=6, capture_output=True, text=True).stdout.strip()
    window = wait(lambda: xdo('search', '--onlyvisible', '--name', '名前を付けて保存')).splitlines()[-1]
    xdo('windowfocus', '--sync', window)
    time.sleep(.4)
    xdo('key', 'ctrl+a')
    xdo('type', '--delay', '8', str(path))
    time.sleep(.6)
    xdo('key', 'Return')
    wait(path.is_file, 10)


def exercise_mcp(app, home, exe, wait, dialog, original):
    client = Client(exe)
    call = client.call
    try:
        assert not call("status")["connected"]
        call("inspect", fail=True)
        app.js('document.querySelectorAll("[role=tab]")[1].click()')
        wait(lambda: app.js('return document.title.includes("別名")'))
        wait(app.saved)
        app.click("AIに依頼")
        app.click("このタブをCodexに接続")
        wait(lambda: call("status")["connected"])
        wait(lambda: app.js('return !document.querySelector("dialog[open]")'))
        status = call("status")
        assert status["pageCount"] == 5 and not status["unsaved"] and not status["changes"]
        call("inspect", fail=True, pages=[0])
        info = call("inspect", pages=[1])
        assert len(info["fonts"]) == 24 and "source" not in info
        objects = info["pages"][0]["objects"]
        title = next(e for e in objects if e.get("text") == "水と緑の回廊を歩く")
        line = next(e for e in objects if "北アルプス" in e.get("text", ""))
        photo = next(e for e in objects if e["kind"] == "image" and e["width"] < 170)
        steps = [dict(op="replace", id=title["id"], text="夏の上高地を歩く"),
                 dict(op="highlight", id=line["id"], quote="北アルプス"),
                 dict(op="comment", id=line["id"], quote="北アルプス", text="見出しを確認"),
                 dict(op="move", id=photo["id"], x=126)]
        token = info["inspection"]
        for bad in [dict(op="rotate", page=2, degrees=90), dict(op="delete", id="2.t6"),
                    dict(op="redactArea", page=1), dict(op="open", path="/etc/file"),
                    dict(op="move", id=photo["id"], x=9000)]:
            call("edit", fail=True, inspection=token, steps=steps[:1] + [bad])
        preview = call("edit", inspection=token, steps=steps, dryRun=True)
        assert not preview["applied"] and len(preview["preview"]) == 4
        assert call("status")["revision"] == info["revision"] and not app.dirty()
        edited = call("edit", inspection=token, steps=steps)
        assert edited["applied"] and len(edited["changes"]) == 4
        wait(lambda: app.dirty() and app.saved())
        assert len(call("status")["changes"]) == 4
        call("edit", fail=True, inspection=token, steps=steps)
        now = call("inspect", pages=[1])
        assert "夏の上高地を歩く" in [o.get("text") for o in now["pages"][0]["objects"]]
        assert any(o["kind"] == "image" and abs(o["x"] - 126) < .1 for o in now["pages"][0]["objects"])
        move = edited["changes"][-1]["changeId"]
        call("undo", fail=True, revision=info["revision"], changeId=move)
        undo = call("undo", revision=now["revision"], changeId=move)
        assert undo["undone"] and call("status")["changes"][-1]["undone"]
        call("undo", fail=True, revision=undo["revision"], changeId=move)
        call("edit", fail=True, inspection=now["inspection"], steps=steps)
        with ThreadPoolExecutor(1) as pool:
            reply = pool.submit(call, "save_as", fail=True, revision=undo["revision"])
            dialog("名前を付けて保存", "Escape")
            reply.result()
        assert app.dirty()
        with ThreadPoolExecutor(1) as pool:
            destination = home / "new-copy.pdf"
            reply = pool.submit(call, "save_as", revision=undo["revision"])
            save_at(destination, wait)
            assert reply.result()["saved"] and destination.read_bytes().startswith(b"%PDF-")
            assert destination.read_bytes() != original
        wait(lambda: app.idle() and not app.dirty())
        before = call("inspect", pages=[1])
        app.key("z")
        wait(lambda: call("status")["revision"] != before["revision"])
        call("edit", fail=True, inspection=before["inspection"], steps=steps)
        app.js('document.querySelector("[role=tab]").click()')
        wait(lambda: not call("status")["connected"])
        call("inspect", fail=True)
        app.click("AIに依頼")
        app.click("このタブをCodexに接続")
        wait(lambda: call("status")["connected"])
        call("edit", fail=True, inspection=token, steps=steps)
        app.click("AIに依頼")
        app.click("Codexとの接続を解除")
        wait(lambda: not call("status")["connected"])
        assert (home / "別名.pdf").read_bytes() == original
        print("MCP OK: share, inspect, validate, dry run, apply, stale edits, undo, save cancellation, revoke")
    finally:
        client.close()
