import pytest

pytestmark = pytest.mark.e2e


def test_root_serves_frontend(client):
    response = client.get("/")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert '<script type="module" src="/app.js">' in response.text


@pytest.mark.parametrize(
    ("path", "content_type"),
    [
        ("/app.js", "text/javascript"),
        ("/api.js", "text/javascript"),
        ("/styles.css", "text/css"),
    ],
)
def test_static_assets(client, path, content_type):
    response = client.get(path)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith(content_type)


def test_api_routes_take_precedence_over_frontend(client):
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/docs").headers["content-type"].startswith("text/html")
    assert client.get("/openapi.json").json()["info"]["title"]
    # Las rutas de negocio siguen protegidas: no las atrapa el frontend.
    assert client.get("/espacios").status_code == 401


def test_unknown_path_returns_json_error(client):
    response = client.get("/no-existe")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "RESOURCE_NOT_FOUND"
