"""Notices on the problem of the week page: pausing it, a form, and points entered by hand."""

from datetime import datetime, timedelta, timezone

from .conftest import login_teacher, make_quiz
from .test_classroom import iso

AOC = {
    "title": "Advent of Code",
    "message_md": "Advent of Code takes priority this month.",
    "active": True,
    "pauses_weekly": True,
    "form_enabled": True,
    "form_fields": [{"label": "Advent of Code username", "required": True}],
    "points_enabled": True,
    "point_parts": [{"label": "Part 1", "points": 300}, {"label": "Part 2", "points": 200}],
}


def test_notice_pauses_collects_and_scores(client):
    c = client
    login_teacher(c)
    golf = make_quiz(c, "code_golf")["questions"][0]
    now = datetime.now(timezone.utc)
    week = c.post(
        "/api/weekly-admin",
        json={"question_id": golf["id"], "opens_at": iso(now - timedelta(hours=1)), "closes_at": iso(now + timedelta(days=6)), "published": True},
    ).json()

    assert c.post("/api/notices-admin", json={**AOC, "form_fields": []}).status_code == 422  # form on, no fields
    n = c.post("/api/notices-admin", json=AOC).json()
    nid = n["id"]
    assert n["active"] and n["point_parts"][1]["points"] == 200

    # --- public: the week is hidden and can't be entered while paused
    admin_cookies = dict(c.cookies)
    c.cookies.clear()
    idx = c.get("/api/weekly").json()
    assert idx["paused"] and idx["current"] is None
    assert idx["notices"][0]["title"] == "Advent of Code" and idx["notices"][0]["form_fields"][0]["label"] == "Advent of Code username"
    r = c.post(f"/api/weekly/{week['id']}/submit", json={"name": "Ada Lovelace", "email": "ada@school.example", "year_group": "5", "code": "print(1)"})
    assert r.status_code == 409 and "paused" in r.json()["detail"]

    me = {"name": "Ada Lovelace", "email": "ada@school.example", "year_group": "5"}
    assert c.post(f"/api/weekly/notices/{nid}/respond", json={**me, "answers": {}}).status_code == 422  # username required
    assert c.post(f"/api/weekly/notices/{nid}/respond", json={**me, "email": "ada@gmail.com", "answers": {"Advent of Code username": "ada"}}).status_code == 422
    assert c.post(f"/api/weekly/notices/{nid}/respond", json={**me, "answers": {"Advent of Code username": "ada-l"}}).status_code == 200
    assert c.post(f"/api/weekly/notices/{nid}/respond", json={**me, "answers": {"Advent of Code username": " ada-lovelace "}}).status_code == 200  # updates
    assert c.get(f"/api/weekly/notices/{nid}/mine", params={"email": "ada@school.example"}).json() == {"responded": True, "points": 0}
    assert c.get(f"/api/weekly/notices/{nid}/mine", params={"email": "bob@school.example"}).json()["responded"] is False
    assert "ada-lovelace" not in str(c.get("/api/weekly").json())  # answers are admin only

    # --- admin: points from parts, and someone added by hand
    c.cookies.update(admin_cookies)
    rows = c.get(f"/api/notices-admin/{nid}/responses").json()["rows"]
    assert rows[0]["answers"] == {"Advent of Code username": "ada-lovelace"} and rows[0]["email"] == "ada@school.example"
    assert c.put(f"/api/notices-admin/{nid}/points", json={"email": "ada@school.example", "counts": [10, 8]}).json()["points"] == 10 * 300 + 8 * 200
    assert c.put(f"/api/notices-admin/{nid}/points", json={"email": "bob@school.example", "counts": [3]}).status_code == 404  # unknown, no name
    assert c.put(f"/api/notices-admin/{nid}/points", json={"email": "bob@school.example", "name": "Bob Smith", "counts": [3]}).json()["points"] == 900

    c.cookies.clear()
    pub = c.get("/api/weekly").json()["notices"][0]
    assert [(r["name"], r["points"], r["rank"]) for r in pub["standings"]] == [("Ada Lovelace", 4600, 1), ("Bob Smith", 900, 2)]
    assert pub["points_updated_at"] and "email" not in pub["standings"][0]
    board = {r["name"]: r["points"] for r in c.get("/api/weekly/leaderboard").json()["rows"]}
    assert board["Ada Lovelace"] == 4600 and board["Bob Smith"] == 900
    assert {r["name"] for r in c.get("/api/weekly/leaderboard", params={"group": "seniors"}).json()["rows"]} == set()  # Ada is year 5, Bob has no year

    # changing what a part is worth works everyone's points out again
    c.cookies.update(admin_cookies)
    edited = c.put(f"/api/notices-admin/{nid}", json={**AOC, "point_parts": [{"label": "Part 1", "points": 100}, {"label": "Part 2", "points": 100}]}).json()
    assert [r["points"] for r in edited["standings"]] == [1800, 300]

    # --- turned off: the week is back
    c.put(f"/api/notices-admin/{nid}", json={**AOC, "active": False})
    c.cookies.clear()
    idx = c.get("/api/weekly").json()
    assert not idx["paused"] and idx["current"]["id"] == week["id"] and idx["notices"] == []
    assert c.post(f"/api/weekly/notices/{nid}/respond", json={**me, "answers": {"Advent of Code username": "x"}}).status_code == 404
    assert c.get("/api/weekly/leaderboard").json()["rows"][0]["points"] == 4600  # still counts (parts back to 300/200)

    # a message that doesn't pause anything
    c.cookies.update(admin_cookies)
    c.post("/api/notices-admin", json={"title": "Club is in room 4 this week", "active": True, "pauses_weekly": False})
    c.cookies.clear()
    idx = c.get("/api/weekly").json()
    assert not idx["paused"] and idx["current"] is not None and idx["notices"][0]["form_fields"] is None
