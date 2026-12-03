"""Notices on the problem of the week page. A notice is a message (e.g. "Advent of Code takes
priority this month") that can:

- pause the problem of the week while it's active (the open week is hidden and can't be entered),
- ask for details in a form: full name, school email and year as for the weekly problem, plus
  fields the admin chooses (e.g. "Advent of Code username"). Answers are only shown to admins,
- hold points the admin enters by hand for an outside competition. They can be worked out from
  "parts" (e.g. Part 1 = 300, Part 2 = 200: the admin enters how many of each someone did), and
  they count on the school leaderboard for any period the notice overlaps."""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_teacher
from ..db import get_session
from ..engine.views import now
from ..limiter import limiter
from ..models import NoticeResponse, Teacher, WeeklyNotice, WeeklyPerson
from .problems import clean_email
from .weekly import IdentityIn, _people, full_name, notice_public, notice_responses, notice_standings, person_for

router = APIRouter(tags=["notices"])

MAX_FIELDS = 8
MAX_PARTS = 10


def _uuid(raw: str) -> uuid.UUID:
    try:
        return uuid.UUID(raw)
    except ValueError:
        raise HTTPException(404, "Not found") from None


# ------------------------------------------------------------------ public


async def _active(s: AsyncSession, notice_id: str) -> WeeklyNotice:
    n = await s.get(WeeklyNotice, _uuid(notice_id))
    if not n or not n.active:
        raise HTTPException(404, "Notice not found")
    return n


class RespondIn(IdentityIn):
    answers: dict[Annotated[str, Field(max_length=80)], Annotated[str, Field(max_length=200)]] = Field(default_factory=dict, max_length=MAX_FIELDS)


@router.post("/weekly/notices/{notice_id}/respond")
@limiter.limit("20/minute")
async def notice_respond(request: Request, notice_id: str, body: RespondIn, s: AsyncSession = Depends(get_session)):
    """Fill in (or update) the notice's form. One response per email; sending it again replaces
    the answers and keeps any points."""
    n = await _active(s, notice_id)
    if not n.form_fields:
        raise HTTPException(400, "This notice has no form")
    answers = {}
    for f in n.form_fields:
        v = " ".join((body.answers.get(f["label"]) or "").split())
        if f.get("required") and not v:
            raise HTTPException(422, f"Fill in {f['label']}")
        if v:
            answers[f["label"]] = v
    person = await person_for(s, body)
    r = (await s.scalars(select(NoticeResponse).where(NoticeResponse.notice_id == n.id, NoticeResponse.email == person.email))).first()
    if r is None:
        r = NoticeResponse(notice_id=n.id, email=person.email, points=0)
        s.add(r)
    r.answers, r.responded_at, r.updated_at = answers, now(), now()
    try:
        await s.flush()
    except IntegrityError:  # sent twice at the same moment
        await s.rollback()
        raise HTTPException(409, "Try again") from None
    return {"ok": True, "name": person.name, "email": person.email, "year_group": person.year_group}


@router.get("/weekly/notices/{notice_id}/mine")
async def notice_mine(notice_id: str, email: str, s: AsyncSession = Depends(get_session)):
    """Whether this email has filled in the form, and its points (not the answers)."""
    n = await _active(s, notice_id)
    try:
        email = clean_email(email)
    except ValueError:
        raise HTTPException(400, "Enter a valid email address") from None
    r = (await s.scalars(select(NoticeResponse).where(NoticeResponse.notice_id == n.id, NoticeResponse.email == email))).first()
    return {"responded": bool(r and r.responded_at), "points": r.points if r else None}


# ------------------------------------------------------------------ admin


class FieldIn(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    required: bool = True

    @field_validator("label")
    @classmethod
    def _label(cls, v: str) -> str:
        return " ".join(v.split())


class PartIn(BaseModel):
    label: str = Field(min_length=1, max_length=40)
    points: int = Field(ge=0, le=100_000)


class NoticeIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    message_md: str = Field(default="", max_length=5000)
    active: bool = False
    pauses_weekly: bool = True
    form_enabled: bool = False
    form_fields: list[FieldIn] = Field(default_factory=list, max_length=MAX_FIELDS)
    points_enabled: bool = False
    point_parts: list[PartIn] = Field(default_factory=list, max_length=MAX_PARTS)
    starts_at: datetime | None = None
    ends_at: datetime | None = None

    @model_validator(mode="after")
    def _check(self):
        for k in ("starts_at", "ends_at"):
            v = getattr(self, k)
            if v is not None and v.tzinfo is None:
                raise ValueError(f"{k} needs a timezone")
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValueError("It has to end after it starts")
        labels = [f.label.casefold() for f in self.form_fields]
        if len(set(labels)) != len(labels):
            raise ValueError("Two form fields have the same name")
        if self.form_enabled and not self.form_fields:
            raise ValueError("Add at least one form field, or turn the form off")
        return self


async def _own(s: AsyncSession, notice_id: str, t: Teacher) -> WeeklyNotice:
    n = await s.get(WeeklyNotice, _uuid(notice_id))
    if not n or n.owner_id != t.id:
        raise HTTPException(404, "Notice not found")
    return n


def _apply(n: WeeklyNotice, body: NoticeIn) -> None:
    n.title, n.message_md = body.title.strip(), body.message_md
    n.active, n.pauses_weekly = body.active, body.pauses_weekly
    n.form_fields = [f.model_dump() for f in body.form_fields] if body.form_enabled else None
    n.points_enabled = body.points_enabled
    n.point_parts = [p.model_dump() for p in body.point_parts] or None
    if body.starts_at:
        n.starts_at = body.starts_at
    n.ends_at = body.ends_at


async def admin_notice(s: AsyncSession, n: WeeklyNotice) -> dict:
    responses = await notice_responses(s, n.id)
    return {
        **(await notice_public(s, n)),
        "active": n.active,
        "responses": len([r for r in responses if r.responded_at]),
        "created_at": n.created_at.isoformat(),
    }


@router.get("/notices-admin")
async def notices_list(t: Teacher = Depends(current_teacher), s: AsyncSession = Depends(get_session)):
    rows = (await s.scalars(select(WeeklyNotice).where(WeeklyNotice.owner_id == t.id).order_by(WeeklyNotice.created_at.desc()))).all()
    return [await admin_notice(s, n) for n in rows]


@router.post("/notices-admin")
async def notices_create(body: NoticeIn, t: Teacher = Depends(current_teacher), s: AsyncSession = Depends(get_session)):
    n = WeeklyNotice(owner_id=t.id, starts_at=body.starts_at or now())
    _apply(n, body)
    s.add(n)
    await s.flush()
    return await admin_notice(s, n)


@router.put("/notices-admin/{notice_id}")
async def notices_edit(notice_id: str, body: NoticeIn, t: Teacher = Depends(current_teacher), s: AsyncSession = Depends(get_session)):
    n = await _own(s, notice_id, t)
    old_parts = [p["points"] for p in n.point_parts or []]
    _apply(n, body)
    new_parts = [p["points"] for p in n.point_parts or []]
    if new_parts != old_parts and new_parts:  # part values changed: work everyone's points out again
        for r in await notice_responses(s, n.id):
            counts = (list(r.counts or []) + [0] * len(new_parts))[: len(new_parts)]
            r.counts, r.points = counts, sum(c * v for c, v in zip(counts, new_parts))
        n.points_updated_at = now()
    return await admin_notice(s, n)


@router.delete("/notices-admin/{notice_id}")
async def notices_delete(notice_id: str, t: Teacher = Depends(current_teacher), s: AsyncSession = Depends(get_session)):
    await s.delete(await _own(s, notice_id, t))
    return {"ok": True}


@router.get("/notices-admin/{notice_id}/responses")
async def notices_responses(notice_id: str, t: Teacher = Depends(current_teacher), s: AsyncSession = Depends(get_session)):
    """Everyone's answers, emails and points (admin only)."""
    n = await _own(s, notice_id, t)
    return {**(await admin_notice(s, n)), "rows": notice_standings(n, await notice_responses(s, n.id), await _people(s), with_email=True)}


class PointsIn(BaseModel):
    email: str = Field(max_length=200)
    name: str | None = Field(default=None, max_length=60)  # only to add someone who hasn't entered anything yet
    counts: list[Annotated[int, Field(ge=0, le=10_000)]] | None = Field(default=None, max_length=MAX_PARTS)
    points: int | None = Field(default=None, ge=0, le=1_000_000)  # when the notice has no parts
    note: str | None = Field(default=None, max_length=200)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        return clean_email(v)


@router.put("/notices-admin/{notice_id}/points")
async def notices_set_points(notice_id: str, body: PointsIn, t: Teacher = Depends(current_teacher), s: AsyncSession = Depends(get_session)):
    """Set someone's points: how many of each part they've done (points worked out), or the
    points themselves when the notice has no parts. Someone new can be added with a name."""
    n = await _own(s, notice_id, t)
    p = await s.get(WeeklyPerson, body.email)
    if p is None:
        if not body.name:
            raise HTTPException(404, "Nobody has entered with that email. Add their full name to add them.")
        try:
            name = full_name(body.name)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        p = WeeklyPerson(email=body.email, name=name)
        s.add(p)
    parts = [x["points"] for x in n.point_parts or []]
    r = (await s.scalars(select(NoticeResponse).where(NoticeResponse.notice_id == n.id, NoticeResponse.email == body.email))).first()
    if r is None:
        r = NoticeResponse(notice_id=n.id, email=body.email, points=0)
        s.add(r)
    if parts:
        counts = (list(body.counts or []) + [0] * len(parts))[: len(parts)]
        r.counts, r.points = counts, sum(c * v for c, v in zip(counts, parts))
    else:
        r.counts, r.points = None, body.points or 0
    r.points_note = (body.note or "").strip() or None
    r.updated_at = n.points_updated_at = now()
    await s.flush()
    return {"ok": True, "points": r.points, "points_updated_at": n.points_updated_at.isoformat()}


@router.delete("/notices-admin/{notice_id}/responses/{response_id}")
async def notices_remove_response(notice_id: str, response_id: int, t: Teacher = Depends(current_teacher), s: AsyncSession = Depends(get_session)):
    n = await _own(s, notice_id, t)
    r = await s.get(NoticeResponse, response_id)
    if not r or r.notice_id != n.id:
        raise HTTPException(404, "Not found")
    await s.delete(r)
    n.points_updated_at = now()
    return {"ok": True}
