"""Allow independently published forms without a workspace account."""
from alembic import op
import sqlalchemy as sa

revision = "0019_shared_form_publisher"
down_revision = "0018_demo_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("clarification_forms") as batch:
        batch.alter_column("created_by_user_id", existing_type=sa.String(36), nullable=True)
        batch.add_column(sa.Column("publisher_digest", sa.String(64), nullable=True))
        batch.create_unique_constraint("uq_form_publisher_digest", ["publisher_digest"])


def downgrade() -> None:
    # Preserve published forms and their responses if a rollback is attempted.
    if op.get_bind().execute(sa.text("SELECT count(*) FROM clarification_forms WHERE created_by_user_id IS NULL")).scalar():
        raise RuntimeError("Archive and remove independently published forms before downgrading.")
    with op.batch_alter_table("clarification_forms") as batch:
        batch.drop_constraint("uq_form_publisher_digest", type_="unique")
        batch.drop_column("publisher_digest")
        batch.alter_column("created_by_user_id", existing_type=sa.String(36), nullable=False)
