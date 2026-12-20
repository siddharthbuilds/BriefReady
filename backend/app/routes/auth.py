"""Authentication and account session routes."""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session as DbSession

from app.auth import (
    check_rate_limit,
    clear_session_cookie,
    create_session,
    current_user_required,
    hash_password,
    set_session_cookie,
    verify_dummy_password,
    verify_password,
)
from app.config import Settings, get_settings
from app.db import get_db
from app.models import Session as AuthSession, User

router = APIRouter(prefix="/auth", tags=["auth"])


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    display_name: str | None = None
    last_seen_release: str | None = None
    is_demo: bool = False


class AuthUserResponse(BaseModel):
    user: UserOut


class SignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    display_name: str | None = Field(default=None, max_length=120)

    @field_validator("display_name")
    @classmethod
    def clean_display_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


def _normalize_email(email: str) -> str:
    return email.strip().lower()


@router.post("/signup", response_model=AuthUserResponse, status_code=status.HTTP_201_CREATED)
def signup(
    payload: SignupRequest,
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthUserResponse:
    check_rate_limit(request, bucket="signup")
    email = _normalize_email(str(payload.email))
    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        display_name=payload.display_name,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    session = create_session(db, user.id, request, settings)
    set_session_cookie(response, session.id, settings)
    return AuthUserResponse(user=UserOut.model_validate(user))


@router.post("/login", response_model=AuthUserResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthUserResponse:
    check_rate_limit(request, bucket="login")
    email = _normalize_email(str(payload.email))
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        verify_dummy_password(payload.password)
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    session = create_session(db, user.id, request, settings)
    set_session_cookie(response, session.id, settings)
    return AuthUserResponse(user=UserOut.model_validate(user))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    session_id = request.cookies.get(settings.session_cookie_name)
    if session_id:
        db.execute(delete(AuthSession).where(AuthSession.id == session_id))
        db.commit()
    res = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_session_cookie(res, settings)
    return res


@router.get("/me", response_model=AuthUserResponse)
def me(user: User = Depends(current_user_required)) -> AuthUserResponse:
    return AuthUserResponse(user=UserOut.model_validate(user))


class ReleaseAcknowledgement(BaseModel):
    release_id: str = Field(min_length=1, max_length=120, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]*$")


@router.post("/release-acknowledgement", status_code=status.HTTP_204_NO_CONTENT)
def acknowledge_release(
    payload: ReleaseAcknowledgement,
    user: User = Depends(current_user_required),
    db: DbSession = Depends(get_db),
) -> Response:
    user.last_seen_release = payload.release_id
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
