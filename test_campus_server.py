"""Run with python -m unittest -v test_campus_server.py. Uses disposable SQLite files."""

import os
import ast
import base64
import json
from pathlib import Path
import sqlite3
from contextlib import contextmanager
import uuid
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from datetime import datetime, timezone
from html.parser import HTMLParser
from unittest.mock import patch

TEST_TEMP = Path(__file__).resolve().parent / ".tmp"
TEST_TEMP.mkdir(exist_ok=True)


@contextmanager
def disposable_database():
    path = TEST_TEMP / f"skillflex-test-{uuid.uuid4().hex}.db"
    try:
        yield path
    finally:
        path.unlink(missing_ok=True)


# Import-time initialization must also use a disposable database.
with disposable_database() as initial_database:
    with patch.dict(os.environ, {"SKILLFLEX_DATABASE": str(initial_database)}):
        import campus_server as server

from bubt_directory import BUBT_DIRECTORY


class SkillFlexTest(unittest.TestCase):
    def setUp(self):
        self.temporary = disposable_database()
        self.database_patch = patch.object(server, "DATABASE", self.temporary.__enter__())
        self.database_patch.start()
        server.init_db()
        self.client = server.app.test_client()

    def tearDown(self):
        self.database_patch.stop()
        self.temporary.__exit__(None, None, None)

    def login(self, student_id, route="/api/login"):
        response = self.client.post(route, json={"student_id": student_id, "name": "Nir", "role": "faculty"})
        self.assertEqual(response.status_code, 200)
        return response.json

    def headers(self, login):
        return {"Authorization": "Bearer " + login["token"]}

    def test_no_duplicate_python_functions_or_route_methods(self):
        source = Path(server.__file__).read_text(encoding="utf-8")
        names = [node.name for node in ast.parse(source).body if isinstance(node, ast.FunctionDef)]
        self.assertEqual(len(names), len(set(names)))
        routes = [(rule.rule, method) for rule in server.app.url_map.iter_rules()
                  for method in rule.methods - {"OPTIONS", "HEAD"}]
        self.assertEqual(len(routes), len(set(routes)))

    def test_all_page_assets_exist_and_internal_files_stay_private(self):
        class Page(HTMLParser):
            def __init__(self):
                super().__init__()
                self.ids, self.assets = [], []
            def handle_starttag(self, tag, attributes):
                values = dict(attributes)
                if "id" in values:
                    self.ids.append(values["id"])
                if tag == "script" and "src" in values:
                    self.assets.append(values["src"])
                if tag == "link" and values.get("rel") == "stylesheet":
                    self.assets.append(values["href"])
        for path in Path(server.__file__).parent.glob("*.html"):
            page = Page()
            page.feed(path.read_text(encoding="utf-8"))
            self.assertEqual(len(page.ids), len(set(page.ids)), path.name)
            with self.client.get("/" + path.name) as response:
                self.assertEqual(response.status_code, 200)
            for asset in page.assets:
                with self.client.get("/" + asset) as response:
                    self.assertEqual(response.status_code, 200, asset)
        for private in ("campus_server.py", "schema.sql", "bubt_directory.py", "skillflex.db"):
            self.assertEqual(self.client.get("/" + private).status_code, 404)

    def test_quiz_fallback_preserves_course_and_custom_topic_practice(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}):
            for topic in ("CSE 311", "Database systems", "Compiler design", "Campus networking"):
                response = self.client.post("/api/generate-quiz", json={"course_name": topic})
                self.assertEqual(response.status_code, 200)
                self.assertTrue(server.valid_quiz_questions(response.json["questions"]))

    def test_wallet_seed_reconciles_and_is_isolated_and_persistent(self):
        a, b = [self.login(i) for i in ("20245103061", "20245103056")]
        self.assertEqual(self.client.get("/api/wallet").status_code, 403)
        wallet = self.client.get("/api/wallet", headers=self.headers(a)).json["wallet"]
        self.assertEqual((wallet["locked"], wallet["available"], wallet["platformFee"], wallet["activeEscrows"]), (3250, 5840, 375, 2))
        self.assertEqual(sum(Decimal(str(row["amount"])) for row in wallet["transactions"]), Decimal(str(wallet["available"])))
        self.assertEqual(sum(row["fee"] for row in wallet["transactions"]), wallet["platformFee"])
        self.assertEqual(self.client.get("/api/wallet", headers=self.headers(a)).json["wallet"], wallet)
        server.init_db()
        self.assertEqual(self.client.get("/api/wallet", headers=self.headers(a)).json["wallet"], wallet)
        self.client.post("/api/wallet/approve", headers=self.headers(a), json={"student_id": b["user"]["student_id"]})
        other = self.client.get("/api/wallet", headers=self.headers(b)).json["wallet"]
        self.assertEqual(other["available"], 5840)

    def funded_task(self):
        client, member, outsider = [self.login(i) for i in ("20245103061", "20245103056", "20245103158")]
        task = self.client.post("/api/tasks", headers=self.headers(client), json=dict(
            title="Flask API consultation for library app", category="Programming", budget=1200,
            deadline="2027-01-20", description="Explain and review the API implementation")).json
        bid = self.client.post(f"/api/tasks/{task['id']}/bids", headers=self.headers(member), json=dict(
            amount=1000, delivery_days=2, message="I will review the API and explain fixes")).json["bids"][0]
        return client, member, outsider, task["id"], bid["id"]

    def test_client_funding_work_submission_and_member_payout(self):
        client, member, outsider, task_id, bid_id = self.funded_task()
        route = f"/api/tasks/{task_id}"
        self.assertEqual(self.client.post(route + "/escrow", headers=self.headers(member), json={"bid_id": bid_id}).status_code, 403)
        response = self.client.post(route + "/escrow", headers=self.headers(client), json={"bid_id": bid_id})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["wallet"]["available"], 4840)
        self.assertEqual(response.json["wallet"]["locked"], 4250)
        escrow = next(row for row in response.json["wallet"]["escrows"] if row["task_id"] == task_id)
        self.assertEqual((escrow["client_name"], escrow["provider_name"], escrow["amount"], escrow["net"]),
                         ("Nirasha Rahman", "Jannatun Nisa", 1000, 850))
        self.assertEqual(self.client.post(route + "/escrow", headers=self.headers(client), json={"bid_id": bid_id}).status_code, 400)
        self.assertEqual(self.client.post(route + "/approve", headers=self.headers(client)).status_code, 400)
        self.assertEqual(self.client.post("/api/wallet/approve", headers=self.headers(client), json={"escrow_id": escrow["id"]}).status_code, 400)
        self.assertEqual(self.client.post(route + "/submit-work", headers=self.headers(outsider)).status_code, 403)
        self.assertEqual(self.client.post(route + "/submit-work", headers=self.headers(client)).status_code, 403)
        self.assertEqual(self.client.post(route + "/submit-work", headers=self.headers(member)).status_code, 200)
        self.assertEqual(self.client.post(route + "/approve", headers=self.headers(member)).status_code, 403)
        self.assertEqual(self.client.post("/api/wallet/approve", headers=self.headers(member), json={"escrow_id": escrow["id"]}).status_code, 403)
        response = self.client.post(route + "/approve", headers=self.headers(client))
        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.json["wallet"]["available"], response.json["wallet"]["locked"]), (4840, 3250))
        provider_wallet = self.client.get("/api/wallet", headers=self.headers(member)).json["wallet"]
        self.assertEqual((provider_wallet["available"], provider_wallet["locked"], provider_wallet["platformFee"]), (6690, 3250, 525))
        payout = provider_wallet["transactions"][0]
        self.assertEqual((payout["task_id"], payout["gross"], payout["fee"], payout["amount"]), (task_id, 1000, 150, 850))
        self.assertEqual(self.client.post(route + "/approve", headers=self.headers(client)).status_code, 400)
        self.assertEqual(self.client.post(route + "/bids", headers=self.headers(member), json=dict(amount=1500, delivery_days=3, message="Changed proposal")).status_code, 400)
        task = next(task for task in self.client.get("/api/tasks").json if task["id"] == task_id)
        self.assertEqual((task["escrow_status"], task["work_status"], task["provider_id"]), ("Released", "Approved", "20245103056"))
        hidden = self.client.get("/api/wallet", headers=self.headers(outsider)).json["wallet"]
        self.assertFalse(any(row["task_id"] == task_id for row in hidden["escrows"]))
        server.init_db()
        self.assertEqual(self.client.get("/api/wallet", headers=self.headers(member)).json["wallet"], provider_wallet)

    def test_task_escrow_insufficient_funds_and_concurrent_approval(self):
        client, member, _, task_id, bid_id = self.funded_task()
        self.client.post("/api/wallet/withdraw", headers=self.headers(client), json={"amount": "5840"})
        self.assertEqual(self.client.post(f"/api/tasks/{task_id}/escrow", headers=self.headers(client), json={"bid_id": bid_id}).status_code, 400)
        # Release one old escrow to restore available funds, then fund the actual task.
        self.client.post("/api/wallet/approve", headers=self.headers(client))
        self.assertEqual(self.client.post(f"/api/tasks/{task_id}/escrow", headers=self.headers(client), json={"bid_id": bid_id}).status_code, 200)
        self.client.post(f"/api/tasks/{task_id}/submit-work", headers=self.headers(member))
        def approve(_):
            with server.app.test_client() as api:
                return api.post(f"/api/tasks/{task_id}/approve", headers=self.headers(client)).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(approve, range(2))), [200, 400])
        wallet = self.client.get("/api/wallet", headers=self.headers(member)).json["wallet"]
        self.assertEqual(len([row for row in wallet["transactions"] if row["task_id"] == task_id and row["type"] == "Task payout"]), 1)

    def test_simulation_keeps_unfinished_and_other_clients_task_funds_locked(self):
        client, member, _, task_id, bid_id = self.funded_task()
        headers = self.headers(client)
        self.client.post(f"/api/tasks/{task_id}/escrow", headers=headers, json={"bid_id": bid_id})
        for _ in range(2):
            self.client.post("/api/wallet/approve", headers=headers)
        # Work has not been submitted, so simulation credits separate funds.
        response = self.client.post("/api/wallet/approve", headers=headers).json
        self.assertEqual(response["action"], "simulated")
        escrow = next(row for row in response["wallet"]["escrows"] if row["task_id"] == task_id)
        self.assertEqual((escrow["status"], escrow["work_status"]), ("Locked", "In progress"))
        self.client.post(f"/api/tasks/{task_id}/submit-work", headers=self.headers(member))
        # The member cannot release the client's task escrow using the simulation route.
        for _ in range(3):
            provider = self.client.post("/api/wallet/approve", headers=self.headers(member)).json
        self.assertEqual(provider["action"], "simulated")
        self.assertEqual(next(row for row in provider["wallet"]["escrows"] if row["task_id"] == task_id)["status"], "Locked")
        # The actual client may approve submitted work through the helper.
        approved = self.client.post("/api/wallet/approve", headers=headers).json
        self.assertEqual(approved["action"], "released")
        self.assertEqual(next(row for row in approved["wallet"]["escrows"] if row["task_id"] == task_id)["status"], "Released")

    def test_wallet_simulation_releases_escrow_then_repeats_standard_payouts(self):
        account = self.login("20245103061")
        headers = self.headers(account)
        first = self.client.post("/api/wallet/approve", headers=headers).json
        second = self.client.post("/api/wallet/approve", headers=headers).json
        third = self.client.post("/api/wallet/approve", headers=headers).json
        fourth = self.client.post("/api/wallet/approve", headers=headers).json
        self.assertEqual(first["wallet"]["available"], 6860)
        self.assertEqual(first["wallet"]["locked"], 2050)
        self.assertEqual(second["wallet"]["available"], 8602.5)
        self.assertEqual(second["wallet"]["platformFee"], 862.5)
        self.assertEqual(second["wallet"]["locked"], 0)
        self.assertEqual(third["action"], "simulated")
        self.assertEqual((third["wallet"]["available"], third["wallet"]["platformFee"], third["wallet"]["locked"]), (9622.5, 1042.5, 0))
        self.assertEqual(fourth["wallet"]["available"], 10642.5)
        self.assertNotEqual(third["wallet"]["transactions"][0]["title"], fourth["wallet"]["transactions"][0]["title"])
        for response in (first, second, third, fourth):
            payout = response["wallet"]["transactions"][0]
            self.assertEqual(payout["status"], "Completed")
            self.assertEqual(payout["gross"] - payout["fee"], payout["amount"])
            self.assertEqual(payout["fee"], payout["gross"] * 0.15)

    def test_wallet_simulation_works_with_zero_available_and_zero_locked(self):
        account = self.login("20245103061")
        headers = self.headers(account)
        for _ in range(2):
            self.client.post("/api/wallet/approve", headers=headers)
        self.client.post("/api/wallet/withdraw", headers=headers, json={"amount": "8602.50"})
        response = self.client.post("/api/wallet/approve", headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["action"], "simulated")
        self.assertEqual(response.json["wallet"]["available"], 1020)
        self.assertEqual(response.json["wallet"]["locked"], 0)
        self.assertEqual(response.json["wallet"]["activeEscrows"], 0)
        self.assertEqual(response.json["wallet"]["transactions"][0]["amount"], 1020)

    def test_wallet_demo_labels_migrate_without_changing_ledger_values(self):
        account = self.login("20245103061")
        headers = self.headers(account)
        self.client.get("/api/wallet", headers=headers)
        with server.db_session() as connection:
            for _ in range(3):
                connection.execute("""INSERT INTO wallet_transactions
                    (student_id, title, type, status, amount_paisa, gross_paisa, fee_paisa)
                    VALUES ('20245103061', 'Sample campus task payout', 'Task payout', 'Completed', 102000, 120000, 18000)""")
        before = self.client.get("/api/wallet", headers=headers).json["wallet"]
        server.init_db()
        after = self.client.get("/api/wallet", headers=headers).json["wallet"]
        self.assertEqual((before["available"], before["locked"], before["platformFee"]), (after["available"], after["locked"], after["platformFee"]))
        self.assertEqual([{k: v for k, v in row.items() if k != "title"} for row in before["transactions"]],
                         [{k: v for k, v in row.items() if k != "title"} for row in after["transactions"]])
        self.assertEqual(len({row["title"] for row in after["transactions"][:3]}), 3)
        self.assertTrue(all(row["title"] != "Sample campus task payout" for row in after["transactions"]))
        server.init_db()
        self.assertEqual(self.client.get("/api/wallet", headers=headers).json["wallet"], after)

    def test_wallet_withdrawal_validation_and_exact_cents(self):
        account = self.login("20245103061")
        headers = self.headers(account)
        for invalid in (None, True, {}, [], 0, -10, "0.00", "0.001", "NaN", "Infinity", "1e2", "10000", "1000000000"):
            response = self.client.post("/api/wallet/withdraw", headers=headers, json={"amount": invalid})
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.is_json)
        response = self.client.post("/api/wallet/withdraw", headers=headers, json={"amount": "0.01"})
        self.assertEqual(response.json["wallet"]["available"], 5839.99)
        self.assertEqual(response.json["wallet"]["transactions"][0]["amount"], -0.01)
        response = self.client.post("/api/wallet/withdraw", headers=headers, json={"amount": "5839.99"})
        wallet = response.json["wallet"]
        self.assertEqual(wallet["available"], 0)
        self.assertEqual(wallet["transactions"][0]["type"], "Withdrawal")
        self.assertEqual(wallet["locked"], 3250)
        self.assertEqual(wallet["platformFee"], 375)
        self.assertEqual(self.client.post("/api/wallet/withdraw", headers=headers, json={"amount": 1}).status_code, 400)
        self.assertEqual(self.client.post("/api/wallet/withdraw", headers=headers, json=[]).status_code, 400)

    def test_wallet_concurrent_mutations_cannot_overdraw_or_double_release(self):
        account = self.login("20245103061")
        headers = self.headers(account)
        self.client.get("/api/wallet", headers=headers)
        def withdraw(_):
            with server.app.test_client() as client:
                return client.post("/api/wallet/withdraw", headers=headers, json={"amount": 4000}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(withdraw, range(2))), [200, 400])
        self.assertEqual(self.client.get("/api/wallet", headers=headers).json["wallet"]["available"], 1840)
        def approve(_):
            with server.app.test_client() as client:
                return client.post("/api/wallet/approve", headers=headers, json={}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(list(pool.map(approve, range(2))), [200, 200])
        wallet = self.client.get("/api/wallet", headers=headers).json["wallet"]
        self.assertEqual(wallet["activeEscrows"], 0)
        self.assertEqual(wallet["locked"], 0)
        self.assertEqual(wallet["available"], 4602.5)

    def test_exact_directory_and_idempotent_migration(self):
        self.assertEqual(len(BUBT_DIRECTORY), 50)
        self.assertEqual(len({entry[0] for entry in BUBT_DIRECTORY}), 50)
        server.init_db()
        with server.db_session() as connection:
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM users").fetchone()[0], 50)
            connection.execute("UPDATE users SET name='Nir', full_name='Nir', role='student'")
        server.init_db()
        for student_id, name, role in BUBT_DIRECTORY:
            data = self.login(student_id)
            self.assertEqual(data["user"]["full_name"], name)
            self.assertEqual(data["user"]["name"], name)
            self.assertEqual(data["user"]["role"], role)
        self.assertTrue({"20245103101", "20245103102", "20245103103"}.isdisjoint({i for i, _, _ in BUBT_DIRECTORY}))

    def test_old_schema_preserves_tasks_and_repairs_identity(self):
        with server.db_session() as connection:
            connection.executescript("""
                DROP TABLE messages; DROP TABLE auth_sessions; DROP TABLE tasks; DROP TABLE users;
                CREATE TABLE users (student_id TEXT PRIMARY KEY, name TEXT, department TEXT, semester TEXT);
                CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, category TEXT, budget INTEGER, deadline TEXT, description TEXT);
                INSERT INTO users VALUES ('20245103061', 'Nir', 'CSE', '5');
                INSERT INTO users VALUES ('12345678901', 'Nir', 'CSE', '5');
                INSERT INTO tasks VALUES (77, 'Existing work', 'Academic', 100, '2026-12-25', 'Keep this existing task');
            """)
        server.init_db()
        self.assertEqual(self.login("20245103061")["user"]["full_name"], "Nirasha Rahman")
        self.assertEqual(self.login("12345678901")["user"]["full_name"], "BUBT Member 8901")
        self.assertEqual(self.client.get("/api/tasks").json[0]["id"], 77)

    def test_legacy_chat_schema_migrates_without_losing_messages(self):
        with server.db_session() as connection:
            connection.executescript("""
                DROP TABLE messages;
                CREATE TABLE messages (id INTEGER PRIMARY KEY, sender_id TEXT, receiver_id TEXT,
                    content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
                INSERT INTO messages (id, sender_id, receiver_id, content)
                    VALUES (42, '20245103061', '20245103056', 'Existing conversation');
            """)
        server.init_db()
        server.init_db()
        a = self.login("20245103061")
        response = self.client.get("/api/chat/messages?receiver_id=20245103056", headers=self.headers(a))
        self.assertEqual(response.json["messages"][0]["message_text"], "Existing conversation")
        self.assertFalse(response.json["messages"][0]["is_encrypted"])
        with server.db_session() as connection:
            self.assertEqual({row[1] for row in connection.execute("PRAGMA table_info(messages)")},
                             {"id", "sender_id", "receiver_id", "message_text", "is_encrypted", "created_at", "task_id"})

    def test_seed_task_posters_are_directory_members_and_stay_fixed(self):
        directory = {student_id: name for student_id, name, role in BUBT_DIRECTORY}
        original = self.client.get("/api/tasks").json
        self.assertEqual(len(original), 3)
        for task in original:
            self.assertEqual(task["creator_name"], directory[task["creator_id"]])
        with server.db_session() as connection:
            connection.execute("UPDATE tasks SET creator_id=NULL WHERE id=2")
        server.init_db()
        server.init_db()
        self.assertEqual(self.client.get("/api/tasks").json, original)

    def test_task_context_is_persistent_scoped_and_does_not_weaken_pair_privacy(self):
        poster, bidder, asha = [self.login(i) for i in ("20245103061", "20245103056", "20245103158")]
        task_data = dict(title="Task context example", category="Programming", budget=1000,
                         deadline="2026-12-25", description="Explain a Python program together")
        task_ids = [self.client.post("/api/tasks", headers=self.headers(poster), json=task_data).json["id"] for _ in range(2)]
        for task_id, text in ((task_ids[0], "First task only"), (task_ids[1], "Second task only"), (None, "General conversation")):
            response = self.client.post("/api/chat/messages", headers=self.headers(bidder), json={
                "receiver_id": "20245103061", "message_text": text, "task_id": task_id})
            self.assertEqual(response.status_code, 200)
        server.init_db()
        for viewer, peer in ((poster, "20245103056"), (bidder, "20245103061")):
            response = self.client.get(f"/api/chat/messages?receiver_id={peer}&task_id={task_ids[0]}", headers=self.headers(viewer))
            self.assertEqual([m["message_text"] for m in response.json["messages"]], ["First task only"])
            self.assertEqual(response.json["task"]["title"], "Task context example")
            self.assertEqual(response.json["messages"][0]["task_id"], task_ids[0])
        general = self.client.get("/api/chat/messages?receiver_id=20245103056", headers=self.headers(poster))
        self.assertEqual(len(general.json["messages"]), 3)
        third = self.client.get(f"/api/chat/messages?receiver_id=20245103061&task_id={task_ids[0]}", headers=self.headers(asha))
        self.assertEqual(third.json["messages"], [])
        invalid_pair = self.client.post("/api/chat/messages", headers=self.headers(bidder), json={
            "receiver_id": "20245103158", "message_text": "Wrong pair", "task_id": task_ids[0]})
        self.assertEqual(invalid_pair.status_code, 403)
        for invalid in (True, 0, -1, "bad", [], 2 ** 64):
            response = self.client.post("/api/chat/messages", headers=self.headers(bidder), json={
                "receiver_id": "20245103061", "message_text": "Bad context", "task_id": invalid})
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.is_json)
        response = self.client.get("/api/chat/messages?receiver_id=20245103061&task_id=999999", headers=self.headers(bidder))
        self.assertEqual(response.status_code, 404)

    def test_validation_and_json_errors(self):
        for invalid in (None, [], "bad", {}, {"student_id": 20245103061}, {"student_id": "123"}, {"student_id": "１２３４５６７８９０１"}):
            response = self.client.post("/api/login", json=invalid)
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.is_json)
        response = self.client.post("/api/verify", data="broken", content_type="application/json")
        self.assertEqual(response.status_code, 400)
        for path in ("/api/session", "/api/chat/users", "/api/chat/messages"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 403)
            self.assertTrue(response.is_json)
        for path, method, status in (("/api/missing", "get", 404), ("/api/login", "put", 405)):
            response = getattr(self.client, method)(path)
            self.assertEqual(response.status_code, status)
            self.assertTrue(response.is_json)
        with patch.object(server, "get_db", side_effect=sqlite3.OperationalError("unavailable")):
            with self.assertLogs(server.app.logger, level="ERROR"):
                response = self.client.get("/api/tasks")
        self.assertEqual(response.status_code, 500)
        self.assertTrue(response.is_json)

    def test_sessions_do_not_share_cookies_or_identity(self):
        a = self.login("20245103061", "/api/verify")
        b = self.login("20245103056")
        self.assertNotEqual(a["token"], b["token"])
        for account in (a, b, a):
            response = self.client.get("/api/session", headers=self.headers(account))
            self.assertEqual(response.json["user"], account["user"])
            self.assertNotIn("Set-Cookie", response.headers)
            self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.client.post("/api/logout", headers=self.headers(a))
        self.assertEqual(self.client.get("/api/session", headers=self.headers(a)).status_code, 403)
        self.assertEqual(self.client.get("/api/session", headers=self.headers(b)).status_code, 200)
        # SQLite-backed tokens survive initialization and expire server-side.
        server.init_db()
        self.assertEqual(self.client.get("/api/session", headers=self.headers(b)).status_code, 200)
        with server.db_session() as connection:
            connection.execute("UPDATE auth_sessions SET expires_at='2000-01-01'")
        self.assertEqual(self.client.get("/api/session", headers=self.headers(b)).status_code, 403)

    def test_unknown_id_has_stable_fallback(self):
        first = self.login("12345678901")
        self.assertEqual(first["user"]["full_name"], "BUBT Member 8901")
        self.assertEqual(first["user"]["role"], "BUBT Member")
        self.assertEqual(first["user"], self.login("12345678901")["user"])

    def test_private_chat_sender_and_pair_filtering(self):
        a, b, c = [self.login(i) for i in ("20245103061", "20245103056", "20245103069")]
        aid, bid, cid = [u["user"]["student_id"] for u in (a, b, c)]
        contacts = self.client.get("/api/chat/users", headers=self.headers(a)).json["users"]
        self.assertEqual(len(contacts), 49)
        self.assertNotIn(aid, [u["student_id"] for u in contacts])
        for sender, recipient, text in ((a, bid, "AB only"), (b, aid, "BA reply"), (a, cid, "AC private"), (b, cid, "BC private")):
            response = self.client.post("/api/chat/messages", headers=self.headers(sender), json={"receiver_id": recipient, "content": text})
            self.assertEqual(response.status_code, 200)
        for viewer, peer in ((a, bid), (b, aid)):
            response = self.client.get("/api/chat/messages", headers=self.headers(viewer), query_string={"receiver_id": peer, "sender_id": cid})
            self.assertEqual([m["content"] for m in response.json["messages"]], ["AB only", "BA reply"])
            self.assertEqual(response.json["messages"][0]["sender_name"], "Nirasha Rahman")
        self.assertEqual([m["content"] for m in self.client.get("/api/chat/messages", headers=self.headers(c), query_string={"receiver_id": aid}).json["messages"]], ["AC private"])
        response = self.client.post("/api/chat/messages", headers=self.headers(a), json={"sender_id": bid, "receiver_id": cid, "content": "forged"})
        self.assertEqual(response.status_code, 403)
        for body in ([], {}, {"receiver_id": aid, "content": "self"}, {"receiver_id": "00000000000", "content": "unknown"}, {"receiver_id": bid, "content": "   "}):
            response = self.client.post("/api/chat/messages", headers=self.headers(a), json=body)
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.is_json)

    def test_recent_contacts_only_include_this_users_conversations(self):
        nir, asha, nirasha = [self.login(i) for i in ("20245103069", "20245103158", "20245103061")]
        self.client.post("/api/chat/messages", headers=self.headers(nir), json={
            "receiver_id": "20245103158", "message_text": "Hello Asha"})
        self.client.post("/api/chat/messages", headers=self.headers(nirasha), json={
            "receiver_id": "20245103056", "message_text": "An unrelated private conversation"})
        users = self.client.get("/api/chat/users", headers=self.headers(asha)).json["users"]
        self.assertEqual(users[0]["student_id"], "20245103069")
        self.assertEqual(users[0]["full_name"], "Khurshid Jahan (Nir)")
        self.assertTrue(users[0]["has_messages"])
        self.assertTrue(all(not user["has_messages"] for user in users[1:]))
        self.assertTrue(all("message_text" not in user for user in users))

    def test_post_chat_contacts_include_only_its_senders_and_bidders(self):
        owner, nir, nisa, asha = [self.login(i) for i in ("20245103061", "20245103069", "20245103056", "20245103158")]
        task_data = dict(title="Post chat participants", category="Programming", budget=1000,
                         deadline="2026-12-25", description="Discuss this task before proposing a price")
        task_id = self.client.post("/api/tasks", headers=self.headers(owner), json=task_data).json["id"]
        contacts_route = f"/api/chat/users?task_id={task_id}"
        self.assertEqual(self.client.get(contacts_route, headers=self.headers(owner)).json["users"], [])
        # General messages are not incorrectly assigned to this specific task.
        self.client.post("/api/chat/messages", headers=self.headers(asha), json={
            "receiver_id": "20245103061", "message_text": "General chat only"})
        self.client.post("/api/chat/messages", headers=self.headers(nir), json={
            "receiver_id": "20245103061", "message_text": "Discuss before bidding", "task_id": task_id})
        self.client.post(f"/api/tasks/{task_id}/bids", headers=self.headers(nisa), json={
            "amount": 850, "delivery_days": 2, "message": "Official price and delivery offer"})
        response = self.client.get(contacts_route, headers=self.headers(owner))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["task"]["id"], task_id)
        contacts = response.json["users"]
        self.assertEqual([contact["student_id"] for contact in contacts], ["20245103069", "20245103056"])
        self.assertTrue(contacts[0]["has_messages"])
        self.assertTrue(contacts[0]["has_incoming"])
        self.assertFalse(contacts[0]["has_bid"])
        self.assertTrue(contacts[1]["has_bid"])
        self.assertFalse(contacts[1]["has_messages"])
        self.assertNotIn("20245103061", [contact["student_id"] for contact in contacts])
        self.assertNotIn("20245103158", [contact["student_id"] for contact in contacts])
        self.assertEqual(self.client.get(contacts_route, headers=self.headers(nir)).status_code, 403)
        self.assertEqual(self.client.get("/api/chat/users?task_id=999999", headers=self.headers(owner)).status_code, 404)
        for invalid in ("bad", "", "0", "-1", "99999999999999999"):
            response = self.client.get("/api/chat/users", query_string={"task_id": invalid}, headers=self.headers(owner))
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.is_json)

    def test_task_author_comes_from_token_and_faculty_permissions(self):
        a = self.login("20245103061")
        task = dict(title="New task example", category="Programming", budget=1000, deadline="2026-12-25", description="Help explain a Python program", creator_id="20245103056")
        self.assertEqual(self.client.post("/api/tasks", json=task).status_code, 403)
        response = self.client.post("/api/tasks", headers=self.headers(a), json=task)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["creator_id"], "20245103061")
        self.assertEqual(response.json["creator_name"], "Nirasha Rahman")
        self.assertEqual(self.client.get("/api/tasks").json[0]["creator_name"], "Nirasha Rahman")
        task["category"] = "Research Assistance"
        self.assertEqual(self.client.post("/api/tasks", headers=self.headers(a), json=task).status_code, 403)
        faculty = self.login("19920103001")
        self.assertEqual(self.client.post("/api/tasks", headers=self.headers(faculty), json=task).status_code, 201)

    def test_bids_use_token_identity_and_limit_proposal_visibility(self):
        poster, bidder, asha = [self.login(i) for i in ("20245103061", "20245103056", "20245103158")]
        task = dict(title="Bidding example", category="Programming", budget=1200, deadline="2026-12-25", description="Help explain this Python code")
        task_id = self.client.post("/api/tasks", headers=self.headers(poster), json=task).json["id"]
        route = f"/api/tasks/{task_id}/bids"
        proposal = dict(amount=1000, delivery_days=3, message="I can explain the code", bidder_name="Fake name")
        self.assertEqual(self.client.post(route, json=proposal).status_code, 403)
        self.assertEqual(self.client.post(route, headers=self.headers(poster), json=proposal).status_code, 403)
        self.assertEqual(self.client.post(route, headers=self.headers(bidder), json=proposal | {"bidder_id": "20245103158"}).status_code, 403)
        response = self.client.post(route, headers=self.headers(bidder), json=proposal)
        self.assertEqual(response.status_code, 200)
        bid = response.json["bids"][0]
        self.assertEqual((bid["bidder_id"], bid["bidder_name"], bid["poster_id"], bid["poster_name"]),
                         ("20245103056", "Jannatun Nisa", "20245103061", "Nirasha Rahman"))
        self.client.post(route, headers=self.headers(bidder), json=proposal | {"amount": 1100})
        self.assertEqual(len(self.client.get(route, headers=self.headers(poster)).json["bids"]), 1)
        self.assertEqual(self.client.get(route, headers=self.headers(poster)).json["bids"][0]["amount"], 1100)
        self.assertEqual(self.client.get(route, headers=self.headers(asha)).json["bids"], [])
        self.assertEqual(self.client.get("/api/bids", headers=self.headers(asha)).json["bids"], [])
        server.init_db()
        self.assertEqual(self.client.get("/api/bids", headers=self.headers(bidder)).json["bids"][0]["bidder_name"], "Jannatun Nisa")
        for changes in ({"amount": True}, {"amount": -1}, {"delivery_days": 31}, {"message": "  "}):
            response = self.client.post(route, headers=self.headers(bidder), json=proposal | changes)
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.is_json)
        self.assertEqual(self.client.get("/api/tasks/999999/bids", headers=self.headers(bidder)).status_code, 404)

    def test_encrypted_envelopes_remain_private_and_validate_flags(self):
        a, b, asha = [self.login(i) for i in ("20245103061", "20245103056", "20245103158")]
        payload = json.dumps({"v": 1, "salt": base64.b64encode(bytes(16)).decode(),
                              "iv": base64.b64encode(bytes(12)).decode(), "ciphertext": base64.b64encode(bytes(32)).decode()})
        message = {"receiver_id": "20245103056", "message_text": payload, "is_encrypted": True}
        response = self.client.post("/api/chat/messages", headers=self.headers(a), json=message)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json["messages"][0]["is_encrypted"])
        self.assertEqual(response.json["messages"][0]["message_text"], payload)
        self.assertEqual(len(self.client.get("/api/chat/messages?peer_id=20245103061", headers=self.headers(b)).json["messages"]), 1)
        for peer in ("20245103061", "20245103056"):
            self.assertEqual(self.client.get(f"/api/chat/messages?receiver_id={peer}", headers=self.headers(asha)).json["messages"], [])
        for changes in ({"is_encrypted": "true"}, {"is_encrypted": 1}, {"message_text": "plain text"}, {"message_text": "[]"}, {"message_text": '{"v":1}'}, {"message_text": json.dumps({"v": 1, "salt": [], "iv": "", "ciphertext": ""})}):
            response = self.client.post("/api/chat/messages", headers=self.headers(a), json=message | changes)
            self.assertEqual(response.status_code, 400)
            self.assertTrue(response.is_json)


if __name__ == "__main__":
    unittest.main()
