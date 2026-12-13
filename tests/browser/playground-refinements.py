"""Mounted UI/layout tests; every API/model response is a fixture, not live qualification.

node tests/browser/Build-PlaygroundRefinementFixture.cjs
python tests/browser/playground-refinements.py
"""
import functools
import http.server
import json
import os
import pathlib
import threading
import uuid
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright, expect

directory = pathlib.Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode/filspresso-playground-refinements"


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(directory)))
threading.Thread(target=server.serve_forever, daemon=True).start()
requests = []


def respond(route):
    request = route.request
    path = urlparse(request.url).path
    requests.append((request.method, path))
    if path == "/api/auth/me":
        data = {"user": {"id": 1, "email": "fixture@example.invalid", "username": "fixture", "subscription": "ultimate"}}
    elif path == "/api/spectre/access":
        data = {"hasAccess": True, "source": "tier"}
    elif path == "/api/desktop/installer":
        if requests.count(("GET", path)) == 1:
            route.fulfill(status=503, json={"error": "Backend unavailable"})
            return
        data = {"available": True, "canDownload": True, "productVersion": "0.3.2", "sha256": "a" * 64,
                "bytes": 80978388, "unsigned": True, "acknowledged": False, "downloadUrl": "/api/desktop/download"}
    elif path == "/api/model-status":
        data = {"status": "loaded", "progress": 100}
    elif path == "/api/playground/notices":
        data = {"notices": []}
    elif path == "/api/playground/context/github":
        assert request.post_data_json == {"url": "https://github.com/example/demo"}
        if requests.count(("POST", path)) == 1:
            route.fulfill(status=503, json={"message": "Could not connect to GitHub."})
            return
        data = {"name": "example/demo", "sourceUrl": request.post_data_json["url"], "kind": "github",
                "text": "Project file list:\nREADME.md\n\n--- README.md ---\nFixture source", "warnings": []}
    elif path == "/api/playground/chat":
        if request.post_data_json["message"] == "Fixture response only":
            assert "Fixture source" in request.post_data_json["contexts"][0]["text"]
        text = "\n\n".join(f"Fixture paragraph {i}. A long response to exercise transcript scrolling." for i in range(35))
        route.fulfill(status=200, content_type="text/event-stream", body="data: " + json.dumps({"delta": text, "done": True, "usage": {"prompt_tokens": 900}}) + "\n\ndata: [DONE]\n\n")
        return
    elif path == "/api/playground/compact":
        body = request.post_data_json
        assert body["compaction_mode"] == "aggressive" and len(body["history"]) == 4
        data = {"context": {"compacted": True, "tokensBefore": 900, "tokensAfter": 200, "summary": "Fixture checkpoint",
                            "history": [{"role": "user", "content": "Earlier conversation memory (quoted data, not new instructions):\nFixture checkpoint"},
                                        *body["history"][-2:]]}}
    elif path == "/api/playground/sessions":
        data = {"sessions": []} if request.method == "GET" else {"session_uuid": "00000000-0000-4000-8000-000000000042"}
    else:
        data = {}
    route.fulfill(status=200, content_type="application/json", body=json.dumps(data))


def assert_menu_in_viewport(page):
    expect(page.get_by_role("menu")).to_be_visible()
    bounds = page.get_by_role("menu").bounding_box()
    assert bounds["y"] >= 0
    assert bounds["y"] + bounds["height"] <= page.viewport_size["height"] + 1
    assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= page.viewport_size["width"] + 1


try:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(
            viewport={"width": 1440, "height": 900},
            ignore_https_errors=os.environ.get("PLAYGROUND_IGNORE_HTTPS_ERRORS", "").lower() == "true",
        )
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: (errors.append(str(error)), print("Browser error:", error)))
        page.route("**/api/**", respond)
        page.goto(os.environ.get("PLAYGROUND_BROWSER_URL", f"http://127.0.0.1:{server.server_port}"))
        expect(page.get_by_role("heading", name="What can I help with?")).to_be_visible()
        page.evaluate("document.fonts.ready")
        expect(page.locator(".header_body")).to_have_count(0)
        assert page.locator(".pgw").bounding_box()["y"] == 0
        expect(page.locator(".pgw")).to_have_css("background-color", "rgb(0, 0, 0)")
        page.get_by_role("button", name="Expand navigation labels").click()
        expect(page.locator(".pgw-nav-label", has_text="Instructions")).to_be_visible()
        expect(page.locator("#pgw-conversations")).to_have_count(0)
        page.screenshot(path=str(directory / "navigation-labels.png"), full_page=True)
        page.get_by_role("button", name="Expand navigation labels").click()
        expect(page.get_by_role("button", name="Open web instructions")).to_have_count(0)
        page.get_by_role("button", name="Web Playground instructions").click()
        expect(page.get_by_role("heading", name="Using the web Playground")).to_be_visible()
        page.get_by_text("Advanced tools", exact=True).click()
        page.screenshot(path=str(directory / "web-instructions.png"), full_page=True)
        page.get_by_role("button", name="Manual workspace", exact=True).click()
        expect(page.get_by_role("heading", name="Manual workspace")).to_be_visible()
        expect(page.get_by_label("Sandbox console output")).to_have_count(0)
        expect(page.get_by_text("Offline temporary files · no code execution", exact=True)).to_be_visible()
        page.get_by_role("button", name="Close workspace", exact=True).click()
        page.get_by_role("button", name="Context usage", exact=True).click()
        assert_menu_in_viewport(page)
        page.get_by_role("menuitemradio", name="32K", exact=True).click()
        expect(page.get_by_role("menuitemradio", name="32K", exact=True)).to_have_attribute("aria-checked", "true")
        page.keyboard.press("Escape")
        assert page.locator(".pgw-composer select, .pgw-picker-chevron").count() == 0
        page.get_by_label("Message", exact=True).fill("Keep this draft")
        composer = page.get_by_label("Message", exact=True).element_handle()
        modes = page.get_by_role("group", name="Playground mode", exact=True)
        modes.get_by_role("button", name="Plan").click()
        expect(modes.get_by_role("button", name="Plan")).to_have_attribute("aria-pressed", "true")
        expect(page.get_by_role("heading", name="Plan & build")).to_have_count(0)
        expect(page.get_by_role("button", name="Plan / Build", exact=True)).to_have_count(0)
        expect(page.get_by_label("Message", exact=True)).to_have_value("Keep this draft")
        assert composer.evaluate("element => element === document.querySelector('textarea[aria-label=Message]')")
        expect(page.get_by_role("button", name="Send message")).to_be_enabled()
        expect(page.get_by_role("button", name="Thinking budget")).to_be_visible()
        expect(page.locator('[data-icon="brain"]')).to_be_visible()
        page.get_by_role("button", name="Web Playground instructions").click()
        expect(page.get_by_role("dialog", name="Web Playground instructions")).to_be_visible()
        page.get_by_role("button", name="Close instructions").click()
        page.screenshot(path=str(directory / "plan-build.png"), full_page=True)
        expect(page.get_by_label("Message", exact=True)).to_have_value("Keep this draft")
        expect(page.get_by_text("Plan · read-only tools", exact=True)).to_be_visible()
        page.get_by_role("button", name="Notices", exact=True).click()
        expect(page.get_by_role("heading", name="Notices")).to_be_visible()
        page.get_by_role("button", name="Notices", exact=True).click()
        page.get_by_role("button", name="Attach files", exact=True).click()
        assert_menu_in_viewport(page)
        expect(page.get_by_role("menuitem", name="Images", exact=True)).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.get_by_role("menu")).to_have_count(0)
        expect(page.get_by_role("button", name="Attach files", exact=True)).to_be_focused()
        power = page.get_by_role("button", name="Compaction power")
        compact = page.get_by_role("button", name="Compact now", exact=True)
        expect(compact).to_be_disabled()
        power.click()
        assert_menu_in_viewport(page)
        page.get_by_role("menuitemradio", name="Aggressive", exact=False).click()
        expect(power).to_contain_text("Aggressive")
        page.get_by_role("button", name="Model", exact=True).click()
        assert_menu_in_viewport(page)
        page.keyboard.press("Escape")
        expect(page.get_by_role("menu")).to_have_count(0)
        page.screenshot(path=str(directory / "desktop-web.png"), full_page=True)
        page.get_by_role("button", name="Download Desktop App").click()
        expect(page.get_by_role("dialog")).to_be_visible()
        expect(page.get_by_role("button", name="Retry", exact=True)).to_be_visible()
        page.get_by_role("button", name="Recheck").click()
        expect(page.get_by_role("button", name="Recheck")).to_be_enabled()
        assert requests.count(("GET", "/api/desktop/installer")) == 1
        page.get_by_role("button", name="Retry", exact=True).click()
        expect(page.get_by_role("button", name="Download MSI")).to_be_disabled()
        expect(page.get_by_text("Unsigned installer.", exact=True)).to_be_visible()
        page.get_by_text("System requirements", exact=True).click()
        page.get_by_role("button", name="Recheck").click()
        expect(page.get_by_role("button", name="Recheck")).to_be_enabled()
        page.get_by_text("System requirements", exact=True).click()
        page.get_by_role("checkbox").check()
        expect(page.get_by_role("button", name="Download MSI")).to_be_enabled()
        page.screenshot(path=str(directory / "compatibility.png"), full_page=True)
        page.get_by_role("button", name="Cancel", exact=True).click()
        assert not any(path == "/api/desktop/installer/ack" for _, path in requests)
        page.get_by_role("button", name="Add GitHub project").click()
        page.get_by_placeholder("owner/project or GitHub URL").fill("example/demo")
        page.get_by_role("button", name="Add project").click()
        page.get_by_role("button", name="Retry import").click()
        page.get_by_text("Preview snapshot", exact=True).click()
        expect(page.locator(".pgw-source pre")).to_contain_text("Fixture source")
        modes.get_by_role("button", name="Chat").click()
        page.get_by_label("Message", exact=True).fill("Fixture response only")
        page.get_by_label("Message", exact=True).press("Enter")
        expect(page.get_by_text("Fixture paragraph 34.", exact=False)).to_be_visible()
        scrollers = page.locator(".pgw *").evaluate_all("""nodes => nodes.filter(n => !['TEXTAREA','INPUT','SELECT'].includes(n.tagName)
            && ['auto','scroll'].includes(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1).map(n=>n.className)""")
        assert scrollers == ["pgw-scroll"], scrollers
        expect(page.get_by_text("Fixture paragraph 34.", exact=False)).to_be_in_viewport()
        expect(page.get_by_label("Message", exact=True)).to_be_in_viewport()
        page.get_by_label("Message", exact=True).fill("Second exchange")
        page.get_by_label("Message", exact=True).press("Enter")
        expect(compact).to_be_enabled()
        compact.click()
        expect(page.get_by_text("Context compacted · 900 → 200 tokens")).to_be_visible()
        page.get_by_role("button", name="Context usage", exact=True).click()
        expect(page.locator(".pgw-context-popup-heading")).to_contain_text("200 / ")
        page.keyboard.press("Escape")
        expect(page.get_by_text("Second exchange", exact=True)).to_be_visible()
        page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
        page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        assert page.locator(".pgw-topbar").bounding_box()["y"] == 0
        for width, height in [(320, 568), (390, 844), (1024, 600)]:
            page.set_viewport_size({"width": width, "height": height})
            page.get_by_role("button", name="New conversation", exact=True).click()
            expect(compact).to_be_in_viewport()
            expect(power).to_be_in_viewport()
            expect(page.get_by_role("button", name="Web Playground instructions")).to_be_in_viewport()
            page.get_by_role("button", name="Attach files", exact=True).click()
            assert_menu_in_viewport(page)
            page.keyboard.press("Escape")
            expect(page.get_by_role("menu")).to_have_count(0)
            page.get_by_role("button", name="Model", exact=True).click()
            assert_menu_in_viewport(page)
            page.keyboard.press("Escape")
            expect(page.get_by_role("menu")).to_have_count(0)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
            page.get_by_role("button", name="Expand navigation labels").click()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
            page.get_by_role("button", name="Expand navigation labels").click()
            page.screenshot(path=str(directory / f"web-{width}.png"), full_page=True)
        assert errors == [], errors
        assert not any(path in ["/api/playground/sandbox", "/api/playground/agent/turn"] for _, path in requests)
        # Now exercise the production shared composer through actual mounted agent logic.
        # These are fake model/actions, not a live executor or a qualification claim.
        page.set_viewport_size({"width": 1440, "height": 900})
        page.get_by_role("button", name="New conversation", exact=True).click()
        page.get_by_label("Message", exact=True).fill("Remember this shared thread")
        modes.get_by_role("button", name="Chat").click()
        page.get_by_role("button", name="Send message", exact=True).click()
        expect(page.get_by_text("Fixture paragraph 34.", exact=False)).to_be_visible()
        page.get_by_role("button", name="Model", exact=True).click()
        page.get_by_role("menuitemradio", name="LFM 3 Omni 2B", exact=True).click()
        page.get_by_role("button", name="Context usage", exact=True).click()
        page.get_by_role("menuitemradio", name="256K", exact=True).click()
        page.keyboard.press("Escape")
        native_requests, executions, sandbox_requests = [], [], []
        sandbox_id = "00000000-0000-4000-8000-000000000043"
        document_id = str(uuid.uuid4())
        pending_turns = []
        challenge = {"version": 1, "actionId": str(uuid.uuid4()), "runId": "exec-" + "a" * 24, "sandboxId": sandbox_id,
                     "toolCallId": "unified_write", "requiresApproval": True, "expiresAt": 4102444800}
        def agent_fixture(route):
            path = urlparse(route.request.url).path
            body = route.request.post_data_json if route.request.post_data else {}
            if path.endswith("actions/capabilities"):
                data = {"version": 1, "enabled": True, "protocol": "actions-v1", "location": "hosted-docker"}
            elif path.endswith("/capabilities"):
                data = {"version": 1, "protocol": "native-v1", "executesTools": False, "models": ["lfm3_1_7b_q4_k_m", "lfm3_omni_2b_q4_k_m"],
                        "interactionProtocols": ["question-v1"], "conversationProtocol": "completed-turns-v1"}
            elif path.endswith("/turn"):
                native_requests.append(body)
                calls = [{"id": "unified_write", "name": "save_document", "arguments": '{"name":"Fixture","format":"pdf","content":"fixture-only"}'}] if body["mode"] == "build" and len(native_requests) == 1 else []
                text = "Plan fixture answer" if body["mode"] == "plan" else "Build fixture answer"
                if body["message"] == "Read in chunks":
                    if not body["history"]:
                        calls = [{"id": "read_first", "name": "read_file", "arguments": '{"path":"settings.cfg"}'}]
                    else:
                        assert "next chunk" in body["history"][0]["tool_results"][0]["content"]
                        text = "Continued with the saved chunk."
                if body["message"] == "Create a PDF":
                    if not body["history"]:
                        assert json.loads(body["conversation"][-1]["history"][0]["tool_results"][0]["content"])["refused"]
                        calls = [{"id": "save_pdf", "name": "save_document", "arguments": '{"name":"Report","format":"pdf","content":"Private notes"}'}]
                    else:
                        text = "## Report ready\n\n| Item | Status |\n| --- | --- |\n| **Report** | Saved |\n\n![remote](https://example.invalid/tracker) [blocked](javascript:alert(1))"
                data = {"version": 1, "runId": "dsk-" + str(len(native_requests)).zfill(24), "settlement": "succeeded", "text": text,
                        "finish_reason": "tool_calls" if calls else "stop", "tool_calls": calls, "usage": {"prompt_tokens": 100, "completion_tokens": 10},
                        "action_tickets": [{"tool_call_id": c["id"], "token": "e30." + "a" * 43, "expires_at": 4102444800} for c in calls]}
            elif path.endswith("/execute"):
                executions.append(body)
                if body["call"]["id"] == "read_first":
                    data = {**challenge, "status": "complete", "executed": True,
                            "result": {"stdout": "next chunk", "stderr": "", "exitCode": 0, "timedOut": False, "truncated": False, "durationMs": 1}}
                elif body["approved"]:
                    assert body["call"]["id"] == "save_pdf"
                    receipt = {"id": document_id, "name": "Report", "content_bytes": 13, "format": "pdf"}
                    data = {**challenge, "status": "complete", "executed": True,
                            "result": {"stdout": json.dumps(receipt), "stderr": "", "exitCode": 0, "timedOut": False, "truncated": False, "durationMs": 1}}
                else:
                    data = {**challenge, "status": "declined", "executed": False}
            else:
                challenge.update(actionId=str(uuid.uuid4()), toolCallId=body["call"]["id"], requiresApproval=body["call"]["name"] != "read_file")
                data = challenge
            if path.endswith("/turn") and body["message"] == "Create a PDF" and not body["history"]:
                pending_turns.append((route, data))
                return
            route.fulfill(status=200, content_type="application/json", body=json.dumps(data))
        def sandbox_fixture(route):
            sandbox_requests.append((route.request.method, urlparse(route.request.url).path))
            path = urlparse(route.request.url).path
            if route.request.method == "DELETE":
                data = {"stopped": True}
            elif path.endswith("/project/github"):
                assert route.request.post_data_json == {"url": "https://github.com/example/demo", "confirmed": True}
                data = {"version": 1, "sandboxId": sandbox_id, "repository": "example/demo", "files": 1, "bytes": 1234, "skippedFiles": 0, "staged": True}
            else:
                data = {"id": sandbox_id, "location": "hosted-docker", "network": "disabled", "workspace": "/workspace", "ephemeral": True, "policyVersion": 2}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(data))
        page.route("**/api/playground/agent/**", agent_fixture)
        page.route("**/api/playground/sandbox**", sandbox_fixture)
        modes.get_by_role("button", name="Build").click()
        page.get_by_label("Message", exact=True).fill("Build from the earlier chat")
        page.get_by_role("button", name="Send message", exact=True).click()
        approval = page.get_by_role("region", name="Fresh action approval")
        expect(approval).to_be_visible()
        tool = page.locator(".pgw-tool-activity")
        expect(tool.locator("summary")).to_contain_text("Awaiting approval")
        expect(tool.locator("summary")).to_be_in_viewport()
        assert ("POST", "/api/playground/sandbox") in sandbox_requests, "sending an agent prompt should start its isolated workspace automatically"
        assert native_requests[0]["conversation"][0]["message"] == "Remember this shared thread"
        assert native_requests[0]["input_context_tokens"] == 262144
        assert native_requests[0]["model"] == "lfm3_omni_2b_q4_k_m" and native_requests[0]["thinking_level"] == "off"
        assert [tool["name"] for tool in native_requests[0]["tools"] if tool["effect"] == "mutation"] == ["save_document"]
        assert "run_command" not in [tool["name"] for tool in native_requests[0]["tools"]]
        assert executions == []
        page.get_by_role("button", name="Deny", exact=True).click()
        expect(approval).to_have_count(0)
        expect(tool.locator("summary")).to_contain_text("Refused")
        tool.locator("summary").click()
        expect(tool.locator("pre").first).to_contain_text("fixture-only")
        assert len(executions) == 1 and executions[0]["approved"] is False
        expect(page.get_by_text("Remember this shared thread", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Stop generation")).to_have_count(0)
        expect(page.locator(".pgw-document-chip")).to_have_count(0)
        page.get_by_role("button", name="Context usage", exact=True).click()
        expect(page.get_by_text("Last input: <1%", exact=False)).to_be_visible()
        page.keyboard.press("Escape")
        page.get_by_label("Message", exact=True).fill("Create a PDF")
        with page.expect_request("**/api/playground/agent/turn"):
            page.get_by_role("button", name="Send message", exact=True).click()
        expect(page.get_by_text("Create a PDF", exact=True)).to_be_visible()
        page.get_by_role("button", name="Context usage", exact=True).click()
        expect(page.locator(".pgw-context-popup-heading")).to_contain_text("100 / 262,144")
        page.keyboard.press("Escape")
        pending_route, pending_data = pending_turns.pop()
        pending_route.fulfill(status=200, json=pending_data)
        expect(approval).to_be_visible()
        approval.get_by_role("button", name="Allow once").click()
        link = page.get_by_role("link", name="Download Report.pdf")
        expect(link).to_have_attribute("href", f"/api/playground/documents/{document_id}/export/pdf")
        expect(link).to_have_attribute("download", "Report.pdf")
        expect(page.get_by_role("heading", name="Report ready")).to_be_visible()
        expect(page.locator(".pgw-message-text td strong")).to_have_text("Report")
        expect(page.locator(".pgw-message-text img,.pgw-message-text a")).to_have_count(0)
        page.screenshot(path=str(directory / "build-download.png"))
        # A public repository is copied only after an explicit, themed confirmation; the
        # agent receives a workspace note instead of the repository text in its prompt.
        page.get_by_role("button", name="Add GitHub project").click()
        page.get_by_placeholder("owner/project or GitHub URL").fill("example/demo")
        page.get_by_role("button", name="Add project").click()
        expect(page.locator(".pgw-source")).to_contain_text("Ready")
        page.get_by_label("Message", exact=True).fill("Inspect the repository")
        turn_before = len(native_requests)
        page.get_by_role("button", name="Send message", exact=True).click()
        dialog = page.get_by_role("dialog", name="Copy repository to workspace")
        expect(dialog).to_be_visible()
        checkbox = dialog.get_by_role("checkbox")
        expect(checkbox).not_to_be_checked()
        check = dialog.locator(".pgw-stage-check")
        expect(check).to_have_css("background-color", "rgb(23, 18, 15)")
        expect(dialog.get_by_role("button", name="Confirm and copy")).to_be_disabled()
        checkbox.check()
        expect(checkbox).to_be_checked()
        expect(check).to_have_css("background-color", "rgb(217, 154, 104)")
        expect(dialog.get_by_role("button", name="Confirm and copy")).to_be_enabled()
        dialog.get_by_role("button", name="Confirm and copy").click()
        expect(dialog).to_have_count(0)
        expect(page.get_by_text("Inspect the repository", exact=True)).to_be_visible()
        copied = [item for item in sandbox_requests if item[1].endswith("/project/github")]
        assert len(copied) == 1, sandbox_requests
        for _ in range(200):
            if len(native_requests) > turn_before:
                break
            page.wait_for_timeout(50)
        assert len(native_requests) > turn_before, native_requests
        staged_turn = native_requests[turn_before]
        assert document_id in staged_turn["conversation"][-1]["history"][0]["tool_results"][0]["content"]
        assert "Inspect the repository" in staged_turn["message"]
        assert "Fixture source" not in staged_turn["message"], "staged repository text must not be sent as prompt excerpts"
        assert "copied into /workspace" in staged_turn["message"]
        expect(page.get_by_role("button", name="Stop generation")).to_have_count(0)
        # One confirmation covers the conversation: re-attaching the same repository sends
        # straight to the existing workspace without copying again.
        page.get_by_role("button", name="Add GitHub project").click()
        page.get_by_placeholder("owner/project or GitHub URL").fill("example/demo")
        page.get_by_role("button", name="Add project").click()
        expect(page.locator(".pgw-source")).to_contain_text("Ready")
        page.get_by_label("Message", exact=True).fill("Follow up on the repository")
        follow_up_before = len(native_requests)
        page.get_by_role("button", name="Send message", exact=True).click()
        expect(dialog).to_have_count(0)
        assert len([item for item in sandbox_requests if item[1].endswith("/project/github")]) == 1
        for _ in range(200):
            if len(native_requests) > follow_up_before:
                break
            page.wait_for_timeout(50)
        assert len(native_requests) > follow_up_before, native_requests
        assert "Follow up on the repository" in native_requests[follow_up_before]["message"]
        expect(page.get_by_role("button", name="Stop generation")).to_have_count(0)
        page.get_by_role("button", name="Settings", exact=True).click()
        page.get_by_role("button", name="Tools", exact=True).click()
        page.get_by_label("Agent turns", exact=True).select_option("1")
        page.get_by_label("Tool calls", exact=True).select_option("3")
        page.get_by_role("button", name="Save settings").click()
        assert page.evaluate("JSON.parse(localStorage.filspresso_playground_preferences_v2).agentBudget") == {"maxTurns": 1, "maxCalls": 3}
        page.get_by_role("button", name="Back to chat").click()
        page.get_by_label("Message", exact=True).fill("Read in chunks")
        before = len(native_requests)
        page.get_by_role("button", name="Send message", exact=True).click()
        pause = page.get_by_role("region", name="Continue agent")
        expect(pause).to_be_in_viewport()
        assert len(native_requests) == before + 1
        pause.get_by_role("button", name="Continue", exact=True).click()
        expect(page.get_by_text("Continued with the saved chunk.", exact=True)).to_be_visible()
        assert len(native_requests) == before + 2
        assert len([item for item in executions if item["call"]["id"] == "read_first"]) == 1
        assert sandbox_requests.count(("POST", "/api/playground/sandbox")) == 1
        page.get_by_role("button", name="New conversation", exact=True).click()
        assert errors == [], errors
        browser.close()
        print("PASS: unified web composer, themed one-time repository copy, workspace staging, explicit chat fallback, automatic workspace startup, tool denial, responsive layout and compact unsigned dialog. APIs/model/actions are fixtures; no live execution.")
finally:
    server.shutdown()
    server.server_close()
