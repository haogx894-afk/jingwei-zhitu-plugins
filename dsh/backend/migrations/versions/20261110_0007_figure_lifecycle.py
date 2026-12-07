"""Keep version references intact while allowing owner cascade deletion."""
import sqlalchemy as sa
from alembic import op

revision = 'science0007'
down_revision = 'science0006'
branch_labels = None
depends_on = None


def upgrade():
    op.drop_constraint('figure_versions_asset_id_fkey', 'figure_versions', type_='foreignkey')
    op.create_foreign_key('figure_versions_asset_id_fkey', 'figure_versions', 'assets',
                          ['asset_id'], ['id'], deferrable=True, initially='DEFERRED')
    op.add_column('agent_runs', sa.Column('outcome', sa.Text(), nullable=True))


def downgrade():
    op.drop_column('agent_runs', 'outcome')
    op.drop_constraint('figure_versions_asset_id_fkey', 'figure_versions', type_='foreignkey')
    op.create_foreign_key('figure_versions_asset_id_fkey', 'figure_versions', 'assets',
                          ['asset_id'], ['id'], ondelete='RESTRICT')
