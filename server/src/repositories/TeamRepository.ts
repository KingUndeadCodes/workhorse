import type { Kysely } from 'kysely';
import type { DB } from '../db/types';
import { persistState } from '../db/core';
import type { Team } from '../domain';

/** Reads/writes for the workspace's teams and who is in them. The rules (names, nesting, leads) are enforced in routes/teams.ts. */
export class TeamRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async list(): Promise<Team[]> {
    const [teams, members, loans] = await Promise.all([
      this.db.selectFrom('teams').selectAll().orderBy('created_at').execute(),
      this.db.selectFrom('team_members').selectAll().execute(),
      // A loan that has run out is simply no longer read; its row goes the next time its team is saved.
      this.db.selectFrom('team_loans').selectAll().where('ends_at', '>', new Date().toISOString()).orderBy('ends_at').execute(),
    ]);
    return teams.map((t) => ({
      id: t.id,
      workspaceId: t.workspace_id!,
      name: t.name!,
      parentId: t.parent_id ?? undefined,
      leadId: t.lead_id ?? undefined,
      memberIds: members.filter((m) => m.team_id === t.id).map((m) => m.user_id),
      loans: loans.filter((l) => l.team_id === t.id).map((l) => ({ userId: l.user_id, endsAt: l.ends_at })),
      createdAt: t.created_at!,
    }));
  }

  async create(team: Team): Promise<void> {
    await this.db
      .insertInto('teams')
      .values({ id: team.id, workspace_id: team.workspaceId, name: team.name, parent_id: team.parentId ?? null, lead_id: team.leadId ?? null, created_at: team.createdAt })
      .execute();
    await this.writePeople(team);
    persistState();
  }

  /** Writes the whole of `team`, members and loans included. */
  async save(team: Team): Promise<void> {
    await this.db
      .updateTable('teams')
      .set({ name: team.name, parent_id: team.parentId ?? null, lead_id: team.leadId ?? null })
      .where('id', '=', team.id)
      .execute();
    await this.writePeople(team);
    persistState();
  }

  /** Deletes one team. Its sub-teams move up to where it was, so nothing below it is lost. */
  async delete(team: Team): Promise<void> {
    await this.db.updateTable('teams').set({ parent_id: team.parentId ?? null }).where('parent_id', '=', team.id).execute();
    await this.db.deleteFrom('team_members').where('team_id', '=', team.id).execute();
    await this.db.deleteFrom('team_loans').where('team_id', '=', team.id).execute();
    await this.db.deleteFrom('teams').where('id', '=', team.id).execute();
    persistState();
  }

  /** Takes someone out of every team, for when they leave the workspace. */
  async removeUser(userId: string): Promise<void> {
    await this.db.deleteFrom('team_members').where('user_id', '=', userId).execute();
    await this.db.deleteFrom('team_loans').where('user_id', '=', userId).execute();
    await this.db.updateTable('teams').set({ lead_id: null }).where('lead_id', '=', userId).execute();
    persistState();
  }

  private async writePeople(team: Team): Promise<void> {
    await this.db.deleteFrom('team_members').where('team_id', '=', team.id).execute();
    if (team.memberIds.length) await this.db.insertInto('team_members').values(team.memberIds.map((user_id) => ({ team_id: team.id, user_id }))).execute();
    await this.db.deleteFrom('team_loans').where('team_id', '=', team.id).execute();
    if (team.loans?.length) await this.db.insertInto('team_loans').values(team.loans.map((l) => ({ team_id: team.id, user_id: l.userId, ends_at: l.endsAt }))).execute();
  }
}
