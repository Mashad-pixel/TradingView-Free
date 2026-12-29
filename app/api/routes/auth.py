import logging
from typing import Optional
from fastapi import APIRouter, Header, HTTPException
from ...core import config
from ...schemas.requests import AuthCredentialsReq
from ..dependencies import repo

log = logging.getLogger("replaydesk.auth")
router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register")
def auth_register(req: AuthCredentialsReq):
    try:
        return repo.register_user(req.username, req.password)
    except HTTPException:
        raise
    except Exception as exc:
        msg = str(exc).lower()
        if "unique" in msg or "exists" in msg or "duplicate" in msg:
            raise HTTPException(status_code=409, detail="Username already exists.")
        log.exception("User registration failed")
        raise HTTPException(status_code=500, detail="Registration failed due to a server error.")


@router.post("/login")
def auth_login(req: AuthCredentialsReq):
    user = repo.login_user(req.username, req.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or password.")
    return user


@router.get("/me")
def auth_me(x_auth_token: Optional[str] = Header(default=None)):
    user = repo.get_user_by_token(x_auth_token)
    return {"authenticated": user is not None, "require_auth": config.REQUIRE_AUTH, "user": user}


@router.post("/logout")
def auth_logout(x_auth_token: Optional[str] = Header(default=None)):
    if x_auth_token:
        repo.revoke_token(x_auth_token)
    return {"status": "logged_out"}
