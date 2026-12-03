"""Notices on the problem of the week page: a message that can pause it, a form, and points
entered by hand for an outside competition (e.g. Advent of Code).

Revision ID: 0011_weekly_notices
Revises: 0010_weekly_points
Create Date: 2026-12-03
"""

import sqlalchemy as sa
from alembic import op

from app.models import NoticeResponse, WeeklyNotice

revision = "0011_weekly_notices"
down_revision = "0010_weekly_points"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    have = set(sa.inspect(bind).get_table_names())
    for model in (WeeklyNotice, NoticeResponse):
        if model.__tablename__ not in have:
            model.__table__.create(bind)


def downgrade() -> None:
    op.drop_table("notice_responses")
    op.drop_table("weekly_notices")
