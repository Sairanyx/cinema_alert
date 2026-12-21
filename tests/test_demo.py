import pytest

pytest.importorskip("flask")

from cinema_alert import web
from cinema_alert.demo import DemoAPI


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(web, "DEMO", True)
    monkeypatch.setattr(web, "_api", None)
    monkeypatch.setattr(web, "CONFIG_DIR", tmp_path)
    return web.app.test_client()


def test_demo_page_works_without_finnkino(client):
    assert len(client.get("/api/cinemas").json) == 2
    assert "IMAX" in client.get("/api/screens?site=1").json
    assert client.get("/api/films?site=1&screen=IMAX").json[0]["title"]
    watch = {"name": "n", "cinema": "1", "screen_contains": ["imax"]}
    shows = client.post("/api/matching-shows", json=watch).json
    assert client.post("/api/preview", json=watch).json["count"] > 0
    seats = client.get(f"/api/seatmap?showtime={shows[0]['id']}").json
    assert 0 < seats["free"] < seats["total"]


def test_demo_saves_nothing(client, tmp_path):
    r = client.post("/api/config", json={"feature": "sale",
                                            "entries": [{"name": "n", "cinema": "1"}]})
    assert r.json["demo"] and not list(tmp_path.iterdir())


def test_demo_cannot_call_finnkino():
    with pytest.raises(RuntimeError):
        DemoAPI().get("sites")
