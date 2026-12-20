from datetime import timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.config import get_settings
from app.db import Base, get_db
from app.demo.fixtures import build_pulse_stages
from app.demo.lifecycle import cleanup_expired_demo_sessions, create_demo_identity
from app.main import app
from app.models import DemoSession, Project, Session as AuthSession, User, utc_now


def _setup_engine():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

    @event.listens_for(engine, "connect")
    def _enable_fks(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)

    def override_db():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_db] = override_db
    return engine


def test_publication_can_collect_remote_answers_without_a_workspace():
    engine = _setup_engine()
    base = "/api/v1/clarification-form"
    headers = {"Authorization": f"Bearer {uuid4()}"}
    try:
        with TestClient(app) as publisher, TestClient(app) as recipient:
            payload = {"title": "Booking policy", "questions": [{"question_text": "Who approves a booking?",
                       "question_type": "short_text", "required": True, "display_order": 1}]}
            published = publisher.post(f"{base}/shared/publish", json=payload, headers=headers)
            assert published.status_code == 201, published.text
            form = published.json()
            public_path = f"{base}/{form['public_token']}"
            public = recipient.get(public_path).json()
            qid = public["questions"][0]["id"]
            response = recipient.post(f"{public_path}/submit", json={"answers": {qid: "Owner"}})
            assert response.status_code == 201, response.text
            manage = f"{base}/manage/{form['id']}"
            assert recipient.get(f"{manage}/submissions").status_code == 401
            assert recipient.get(f"{manage}/submissions", headers={"Authorization": f"Bearer {uuid4()}"}).status_code == 404
            assert publisher.get(f"{manage}/submissions", headers=headers).json()[0]["answers"][qid] == "Owner"
            rotated = publisher.post(f"{manage}/rotate-token", headers=headers).json()
            assert recipient.get(public_path).status_code == 404
            assert recipient.get(f"{base}/{rotated['public_token']}").status_code == 200
            assert publisher.post(f"{manage}/close", headers=headers).status_code == 200
            assert publisher.post(f"{manage}/revoke", headers=headers).status_code == 200
            assert recipient.get(f"{base}/{rotated['public_token']}").status_code == 404
            with Session(engine) as db:
                assert db.scalar(select(User)) is None
                assert db.scalar(select(Project)) is None
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_demo_expiry_and_safe_cleanup_preserves_normal_and_active_users():
    engine = _setup_engine()
    try:
        with TestClient(app) as client_demo, TestClient(app) as client_real:
            # A legacy demo identity from a previous release.
            with Session(engine) as db:
                legacy, _ = create_demo_identity(db, get_settings())
                db.commit()
                demo_user = {"id": legacy.id}
            real_user = client_real.post(
                "/auth/signup", json={"email": "real@example.com", "password": "Password123!"}
            ).json()["user"]

            # Active demo session is NOT cleaned up
            with Session(engine) as db:
                assert cleanup_expired_demo_sessions(db) == 0
                assert db.get(User, demo_user["id"]) is not None

            # Expire demo session & its auth session
            with Session(engine) as db:
                past = utc_now() - timedelta(minutes=5)
                ds = db.scalar(select(DemoSession).where(DemoSession.user_id == demo_user["id"]))
                ds.expires_at = past
                for s in db.scalars(select(AuthSession).where(AuthSession.user_id == demo_user["id"])):
                    s.expires_at = past
                db.commit()

            # Expired demo session cannot authenticate
            assert client_demo.get("/auth/me").status_code == 401

            # Cleanup deletes expired demo user + cascades, preserves real user
            with Session(engine) as db:
                deleted = cleanup_expired_demo_sessions(db)
                db.commit()
                assert deleted == 1
                assert db.get(User, demo_user["id"]) is None
                assert db.scalars(select(Project).where(Project.user_id == demo_user["id"])).all() == []
                assert db.get(User, real_user["id"]) is not None
                # Idempotent second run
                assert cleanup_expired_demo_sessions(db) == 0
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_pulse_demo_stages_classify_as_software_with_stack_candidates():
    """Both Pulse Booking Platform stages must mark input.project_type as 'software' so WorkspaceOverview surfaces tech stack candidates."""
    stages = build_pulse_stages()
    assert len(stages) == 2, "expected baseline PDF + simulated comparison stages"
    for stage in stages:
        response = stage["response"]
        assert response.input.project_type == "software", (
            f"stage {response.analysis_id} input.project_type must be 'software', got {response.input.project_type!r}"
        )
        assert response.stack_candidates, (
            f"stage {response.analysis_id} must expose tech stack candidates for the software classification"
        )
