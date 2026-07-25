// @ts-nocheck
/**
 * TeamsManager — CRUD UI for commission teams.
 *
 * Creates/updates/deletes rows in the `teams` table via
 * trpc.commission.{getTeams,createTeam,updateTeam,deleteTeam}.
 *
 * NOTE: The teams table must be created first. Run the SQL in
 * scripts/create-teams-table-api.ts or paste into the Supabase SQL editor:
 *
 *   CREATE TABLE IF NOT EXISTS public.teams (
 *     id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 *     tenant_id             uuid NOT NULL,
 *     name                  text NOT NULL,
 *     lead_agent            text,
 *     team_split_percentage numeric(5,2) NOT NULL DEFAULT 0,
 *     created_at            timestamptz NOT NULL DEFAULT now(),
 *     updated_at            timestamptz NOT NULL DEFAULT now()
 *   );
 *   CREATE INDEX IF NOT EXISTS teams_tenant_id_idx ON public.teams(tenant_id);
 *   ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
 *   CREATE POLICY teams_tenant_isolation ON public.teams
 *     USING (tenant_id::text = (current_setting('request.jwt.claims',true)::json->>'sub'));
 */

import { useState } from 'react';
import { trpc } from '@/lib/trpc';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Plus, Pencil, Trash2, Users, Check, X, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface TeamForm {
  name: string;
  leadAgent: string;
  teamSplitPercentage: number;
}

const empty: TeamForm = { name: '', leadAgent: '', teamSplitPercentage: 0 };

export default function TeamsManager() {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<TeamForm>(empty);
  const [adding, setAdding] = useState(false);

  const { data: teams = [], isLoading, refetch, error } = trpc.commission.getTeams.useQuery();
  const createMutation = trpc.commission.createTeam.useMutation({ onSuccess: () => { refetch(); setAdding(false); setForm(empty); toast.success('Team created'); } });
  const updateMutation = trpc.commission.updateTeam.useMutation({ onSuccess: () => { refetch(); setEditingId(null); toast.success('Team updated'); } });
  const deleteMutation = trpc.commission.deleteTeam.useMutation({ onSuccess: () => { refetch(); toast.success('Team deleted'); } });

  const handleSaveNew = () => {
    if (!form.name.trim()) { toast.error('Team name is required'); return; }
    createMutation.mutate({ name: form.name.trim(), leadAgent: form.leadAgent || undefined, teamSplitPercentage: form.teamSplitPercentage });
  };

  const handleSaveEdit = (id: string) => {
    if (!form.name.trim()) { toast.error('Team name is required'); return; }
    updateMutation.mutate({ id, name: form.name.trim(), leadAgent: form.leadAgent || undefined, teamSplitPercentage: form.teamSplitPercentage });
  };

  const startEdit = (team: any) => {
    setEditingId(team.id);
    setForm({ name: team.name, leadAgent: team.leadAgent ?? '', teamSplitPercentage: team.teamSplitPercentage ?? 0 });
  };

  if (error?.message?.includes('42P01') || (teams.length === 0 && error)) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-900/10 dark:border-amber-800 p-6 text-sm">
        <p className="font-semibold text-amber-800 dark:text-amber-300 mb-2">Teams table not created yet</p>
        <p className="text-amber-700 dark:text-amber-400 mb-3">Run the following SQL in the <a href="https://supabase.com/dashboard/project/doiiywpqkdvaxevvuerb/sql" target="_blank" rel="noopener noreferrer" className="underline">Supabase SQL editor</a>:</p>
        <pre className="bg-amber-100 dark:bg-amber-900/30 rounded p-3 text-xs overflow-x-auto text-amber-900 dark:text-amber-200">
{`CREATE TABLE IF NOT EXISTS public.teams (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL,
  name                  text NOT NULL,
  lead_agent            text,
  team_split_percentage numeric(5,2) NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teams_tenant_id_idx ON public.teams(tenant_id);
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
CREATE POLICY teams_tenant_isolation ON public.teams
  USING (tenant_id::text =
    (current_setting('request.jwt.claims',true)::json->>'sub'));`}
        </pre>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-foreground">Commission Teams</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Create teams and assign agents in the Agents tab.</p>
        </div>
        {!adding && (
          <Button size="sm" className="gap-1.5" onClick={() => { setAdding(true); setForm(empty); }}>
            <Plus className="w-3.5 h-3.5" /> New Team
          </Button>
        )}
      </div>

      {/* Add form */}
      {adding && (
        <div className="border border-border rounded-xl p-4 bg-secondary/30 space-y-3">
          <p className="text-sm font-medium text-foreground">New team</p>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Name *</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. East Side Team" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Lead Agent</label>
              <Input value={form.leadAgent} onChange={(e) => setForm({ ...form, leadAgent: e.target.value })} placeholder="Agent name" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Team Split %</label>
              <Input type="number" min={0} max={100} value={form.teamSplitPercentage} onChange={(e) => setForm({ ...form, teamSplitPercentage: Number(e.target.value) })} />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="ghost" size="sm" onClick={() => setAdding(false)}><X className="w-3.5 h-3.5 mr-1" />Cancel</Button>
            <Button size="sm" onClick={handleSaveNew} disabled={createMutation.isPending}>
              {createMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1" />}
              Save
            </Button>
          </div>
        </div>
      )}

      {/* Team list */}
      {isLoading ? (
        <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
      ) : teams.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <Users className="w-8 h-8 mx-auto mb-3 opacity-40" />
          <p className="text-sm">No teams yet. Create one above.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {teams.map((team: any) => (
            <div key={team.id} className="border border-border rounded-xl p-4 bg-background">
              {editingId === team.id ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs text-muted-foreground mb-1 block">Name *</label>
                      <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                    </div>
                    <div>
                      <label className="text-xs text-muted-foreground mb-1 block">Lead Agent</label>
                      <Input value={form.leadAgent} onChange={(e) => setForm({ ...form, leadAgent: e.target.value })} />
                    </div>
                    <div>
                      <label className="text-xs text-muted-foreground mb-1 block">Team Split %</label>
                      <Input type="number" min={0} max={100} value={form.teamSplitPercentage} onChange={(e) => setForm({ ...form, teamSplitPercentage: Number(e.target.value) })} />
                    </div>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}><X className="w-3.5 h-3.5 mr-1" />Cancel</Button>
                    <Button size="sm" onClick={() => handleSaveEdit(team.id)} disabled={updateMutation.isPending}>
                      {updateMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1" />}
                      Save
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-4">
                  <div className="w-9 h-9 rounded-lg bg-blue-500/10 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4 text-blue-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-foreground text-sm">{team.name}</p>
                    {team.leadAgent && <p className="text-xs text-muted-foreground">Lead: {team.leadAgent}</p>}
                  </div>
                  <Badge variant="secondary" className="text-xs">{team.teamSplitPercentage}% team split</Badge>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="w-7 h-7" onClick={() => startEdit(team)}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="w-7 h-7 text-destructive hover:text-destructive" onClick={() => {
                      if (confirm(`Delete team "${team.name}"?`)) deleteMutation.mutate(team.id);
                    }}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
