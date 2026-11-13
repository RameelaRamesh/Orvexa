'use client';

import React, { useEffect, useState } from 'react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { BRANDING } from '@/config/branding';
import { toast } from 'sonner';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Layers,
  Loader2,
  Mail,
  Megaphone,
  MoreVertical,
  Network,
  Plus,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';

export type ControlCentreView =
  | 'hub'
  | 'structure'
  | 'modules'
  | 'roles'
  | 'invite'
  | 'invited_success';

interface OrganisationControlCentreProps {
  workspaceName?: string;
  initialView?: ControlCentreView;
  onGoToDashboard: () => void;
  onBack?: () => void;
}

export function OrganisationControlCentre({
  workspaceName = 'Aarav Technologies',
  initialView = 'hub',
  onGoToDashboard,
  onBack,
}: OrganisationControlCentreProps) {
  const [view, setView] = useState<ControlCentreView>(initialView);
  const [loading, setLoading] = useState(false);

  // Screen 7: Departments & Structure State
  const [structureTab, setStructureTab] = useState<'departments' | 'teams' | 'designations'>('departments');
  const [departments, setDepartments] = useState<Array<{ id: string; name: string; icon: string }>>([
    { id: 'dept-1', name: 'Software Development', icon: 'code' },
    { id: 'dept-2', name: 'Marketing', icon: 'marketing' },
    { id: 'dept-3', name: 'Human Resources', icon: 'hr' },
  ]);
  const [newDeptName, setNewDeptName] = useState('');
  const [showAddDept, setShowAddDept] = useState(false);

  // Teams sub-structure
  const [teams, setTeams] = useState<Array<{ id: string; name: string; dept: string }>>([
    { id: 'team-1', name: 'Frontend Team', dept: 'Software Development' },
    { id: 'team-2', name: 'Backend Team', dept: 'Software Development' },
    { id: 'team-3', name: 'QA Team', dept: 'Software Development' },
    { id: 'team-4', name: 'Digital Marketing', dept: 'Marketing' },
    { id: 'team-5', name: 'Content & Design', dept: 'Marketing' },
    { id: 'team-6', name: 'Recruitment', dept: 'Human Resources' },
  ]);
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamDept, setNewTeamDept] = useState('Software Development');

  // Screen 8: Team Features Toggles
  const [teamFeatures, setTeamFeatures] = useState<Record<string, Record<string, boolean>>>({
    software: {
      projects_tasks: true,
      sprint_planning: true,
      bug_tracking: true,
      backlog_management: true,
    },
    marketing: {
      campaign_management: true,
      content_planning: true,
      marketing_workflows: true,
      task_management: true,
    },
    hr: {
      recruitment: true,
      employee_onboarding: true,
      leave_management: true,
      employee_records: true,
    },
  });

  // Screen 9: Custom Roles & Permissions
  const [selectedRole, setSelectedRole] = useState('Technical Lead');
  const [customRoles, setCustomRoles] = useState<string[]>([
    'Technical Lead',
    'Software Developer',
    'QA Engineer',
    'Marketing Lead',
    'Digital Marketing Executive',
    'HR Lead',
    'Recruiter',
  ]);
  const [rolePermissions, setRolePermissions] = useState<Record<string, boolean>>({
    'projects:manage': true,
    'tasks:assign': true,
    'changes:approve': true,
    'reports:view': true,
    'time:log': true,
    'time:approve': true,
    'attendance:view': true,
    'attendance:clock': true,
    'attendance:edit': false,
    'leave:view': true,
    'leave:apply': true,
    'leave:approve': true,
    'people:view': true,
  });
  const [dataVisibility, setDataVisibility] = useState<'Team' | 'Own' | 'Department' | 'Organisation'>('Team');
  const [newRoleInput, setNewRoleInput] = useState('');
  const [showAddRole, setShowAddRole] = useState(false);

  // Screen 10: Invite Employees
  const [inviteMethod, setInviteMethod] = useState<'csv' | 'emails'>('emails');
  const [emailsInput, setEmailsInput] = useState('');
  const [inviteRoleChoice, setInviteRoleChoice] = useState('Software Developer');
  const [inviteDeptChoice, setInviteDeptChoice] = useState('Software Development');
  const [sentInvitesList, setSentInvitesList] = useState<Array<{ email: string; role: string }>>([]);

  const getHeaders = () => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
    const wsId = typeof window !== 'undefined' ? localStorage.getItem('activeWorkspaceId') : null;
    return {
      'Content-Type': 'application/json',
      Authorization: token ? `Bearer ${token}` : '',
      ...(wsId && wsId !== 'undefined' ? { 'x-workspace-id': wsId } : {}),
    };
  };

  // Persist team features to workspace settings
  const handleToggleTeamFeature = async (teamKey: string, featKey: string) => {
    const nextVal = !teamFeatures[teamKey]?.[featKey];
    const updated = {
      ...teamFeatures,
      [teamKey]: {
        ...(teamFeatures[teamKey] || {}),
        [featKey]: nextVal,
      },
    };
    setTeamFeatures(updated);

    try {
      await fetch(`${BRANDING.apiUrl}/workspaces/onboarding/step`, {
        method: 'PATCH',
        headers: getHeaders(),
        body: JSON.stringify({
          step: 'team_features',
          data: { teamFeatures: updated },
          markCompleted: false,
        }),
      });
      toast.success('Feature setting updated');
    } catch {
      // Local state kept responsive
    }
  };

  // Add department
  const handleAddDepartment = async () => {
    if (!newDeptName.trim()) return;
    const newDept = {
      id: `dept-${Date.now()}`,
      name: newDeptName.trim(),
      icon: 'briefcase',
    };
    setDepartments([...departments, newDept]);
    setNewDeptName('');
    setShowAddDept(false);

    try {
      await fetch(`${BRANDING.apiUrl}/departments`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ name: newDept.name }),
      });
      toast.success(`Department "${newDept.name}" created`);
    } catch {}
  };

  // Add Team
  const handleAddTeam = () => {
    if (!newTeamName.trim()) return;
    setTeams([...teams, { id: `team-${Date.now()}`, name: newTeamName.trim(), dept: newTeamDept }]);
    setNewTeamName('');
    toast.success(`Team "${newTeamName}" added under ${newTeamDept}`);
  };

  // Add Custom Role
  const handleAddCustomRole = () => {
    if (!newRoleInput.trim()) return;
    if (!customRoles.includes(newRoleInput.trim())) {
      setCustomRoles([...customRoles, newRoleInput.trim()]);
      setSelectedRole(newRoleInput.trim());
    }
    setNewRoleInput('');
    setShowAddRole(false);
    toast.success(`Role "${newRoleInput}" added`);
  };

  // Toggle single permission
  const handleTogglePermission = (permKey: string) => {
    setRolePermissions((prev) => ({
      ...prev,
      [permKey]: !prev[permKey],
    }));
  };

  // Select all permissions
  const handleSelectAllPermissions = () => {
    const allSelected: Record<string, boolean> = {};
    Object.keys(rolePermissions).forEach((k) => {
      allSelected[k] = true;
    });
    setRolePermissions(allSelected);
    toast.info('All permissions checked');
  };

  // Clear all permissions
  const handleClearAllPermissions = () => {
    const allCleared: Record<string, boolean> = {};
    Object.keys(rolePermissions).forEach((k) => {
      allCleared[k] = false;
    });
    setRolePermissions(allCleared);
    toast.info('All permissions cleared');
  };

  // Send team invites
  const handleSendTeamInvites = async () => {
    if (inviteMethod === 'emails' && !emailsInput.trim()) {
      toast.error('Please enter at least one email address.');
      return;
    }

    setLoading(true);
    const emails = emailsInput
      .split(/[\n,]+/)
      .map((e) => e.trim())
      .filter((e) => e.includes('@'));

    try {
      for (const email of emails) {
        await fetch(`${BRANDING.apiUrl}/people/invite`, {
          method: 'POST',
          headers: getHeaders(),
          body: JSON.stringify({
            email,
            accessRole: 'MEMBER',
            firstName: email.split('@')[0],
            sendEmail: true,
          }),
        }).catch(() => null);
      }

      setSentInvitesList(
        emails.map((e) => ({ email: e, role: inviteRoleChoice })),
      );
      toast.success(`${emails.length} invitations dispatched!`);
      setView('invited_success');
    } catch {
      toast.error('Failed to send invitations');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-primary/[0.02] py-8 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Navigation Breadcrumb / Header */}
        <div className="flex items-center justify-between border-b border-border/70 pb-4">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-foreground">{workspaceName}</span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold border border-emerald-500/20">
              Administrator
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {view !== 'hub' && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setView('hub')}
                className="text-xs text-muted-foreground hover:text-foreground gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Control Centre
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={onGoToDashboard}
              className="text-xs font-medium"
            >
              Go to Dashboard
            </Button>
          </div>
        </div>

        {/* ============================================================ */}
        {/* SCREEN 6: ORGANISATION CONTROL CENTRE (HUB) */}
        {/* ============================================================ */}
        {view === 'hub' && (
          <div className="space-y-6 animate-in fade-in duration-200">
            <div>
              <h1 className="text-2xl font-extrabold text-foreground tracking-tight">
                Organisation Control Centre
              </h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                Manage your organisation in one place.
              </p>
            </div>

            {/* 4 Pillars in 2x2 Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Card 1: Organisation Structure */}
              <Card
                onClick={() => setView('structure')}
                className="border-border hover:border-primary/50 transition-all cursor-pointer shadow-xs hover:shadow-md p-5 flex flex-col justify-between group"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="h-10 w-10 rounded-xl bg-blue-500/10 text-blue-600 flex items-center justify-center">
                      <Network className="h-5 w-5" />
                    </div>
                    <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/10">
                      Setup required
                    </Badge>
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground group-hover:text-primary transition-colors">
                      Organisation Structure
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Departments, teams and reporting relationships.
                    </p>
                  </div>
                </div>
                <div className="pt-4 flex items-center gap-1 text-xs font-semibold text-primary">
                  <span>Configure Structure</span>
                  <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
                </div>
              </Card>

              {/* Card 2: Modules & Features */}
              <Card
                onClick={() => setView('modules')}
                className="border-border hover:border-primary/50 transition-all cursor-pointer shadow-xs hover:shadow-md p-5 flex flex-col justify-between group"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="h-10 w-10 rounded-xl bg-purple-500/10 text-purple-600 flex items-center justify-center">
                      <Layers className="h-5 w-5" />
                    </div>
                    <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10">
                      Active
                    </Badge>
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground group-hover:text-primary transition-colors">
                      Modules &amp; Features
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Manage enabled modules and team-specific capabilities.
                    </p>
                  </div>
                </div>
                <div className="pt-4 flex items-center gap-1 text-xs font-semibold text-primary">
                  <span>Configure Team Features</span>
                  <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
                </div>
              </Card>

              {/* Card 3: Roles & Permissions */}
              <Card
                onClick={() => setView('roles')}
                className="border-border hover:border-primary/50 transition-all cursor-pointer shadow-xs hover:shadow-md p-5 flex flex-col justify-between group"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="h-10 w-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                      <Shield className="h-5 w-5" />
                    </div>
                    <span className="text-[11px] text-muted-foreground font-medium">
                      {customRoles.length} Roles
                    </span>
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground group-hover:text-primary transition-colors">
                      Roles &amp; Permissions
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Create custom roles and define access.
                    </p>
                  </div>
                </div>
                <div className="pt-4 flex items-center gap-1 text-xs font-semibold text-primary">
                  <span>Manage Permissions</span>
                  <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
                </div>
              </Card>

              {/* Card 4: People & Invitations */}
              <Card
                onClick={() => setView('invite')}
                className="border-border hover:border-primary/50 transition-all cursor-pointer shadow-xs hover:shadow-md p-5 flex flex-col justify-between group"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="h-10 w-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                      <Users className="h-5 w-5" />
                    </div>
                    <Badge variant="outline" className="text-[10px]">Invite</Badge>
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground group-hover:text-primary transition-colors">
                      People &amp; Invitations
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Invite, organise and manage employees.
                    </p>
                  </div>
                </div>
                <div className="pt-4 flex items-center gap-1 text-xs font-semibold text-primary">
                  <span>Invite Your Team</span>
                  <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
                </div>
              </Card>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* SCREEN 7: ORGANISATION STRUCTURE */}
        {/* ============================================================ */}
        {view === 'structure' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            {/* Sub-stepper: Departments -> Teams -> Designations */}
            <div className="border-b border-border/70 p-4 flex items-center justify-between">
              <div className="flex items-center gap-4 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setStructureTab('departments')}
                  className={`pb-1 border-b-2 transition-all ${
                    structureTab === 'departments'
                      ? 'border-primary text-primary font-bold'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Departments
                </button>
                <button
                  type="button"
                  onClick={() => setStructureTab('teams')}
                  className={`pb-1 border-b-2 transition-all ${
                    structureTab === 'teams'
                      ? 'border-primary text-primary font-bold'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Teams
                </button>
                <button
                  type="button"
                  onClick={() => setStructureTab('designations')}
                  className={`pb-1 border-b-2 transition-all ${
                    structureTab === 'designations'
                      ? 'border-primary text-primary font-bold'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Designations
                </button>
              </div>
              <Badge variant="secondary" className="text-[10px]">Step 1 of 3</Badge>
            </div>

            <CardContent className="pt-6 space-y-5">
              {structureTab === 'departments' && (
                <>
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-bold text-foreground">Create Departments</h2>
                      <p className="text-xs text-muted-foreground">
                        Organise your company into functional divisions.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {departments.map((dept) => (
                      <div
                        key={dept.id}
                        className="flex items-center justify-between p-3.5 rounded-xl border border-border bg-card shadow-2xs"
                      >
                        <div className="flex items-center gap-3">
                          <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-xs">
                            {dept.name.startsWith('Software') ? '</>' : dept.name.startsWith('Marketing') ? '📣' : '👥'}
                          </div>
                          <span className="text-sm font-semibold text-foreground">{dept.name}</span>
                        </div>
                        <button type="button" className="text-muted-foreground hover:text-foreground p-1">
                          <MoreVertical className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {showAddDept ? (
                    <div className="flex items-center gap-2 p-3 rounded-xl border border-primary/30 bg-primary/[0.02]">
                      <input
                        type="text"
                        value={newDeptName}
                        onChange={(e) => setNewDeptName(e.target.value)}
                        placeholder="e.g. Finance & Operations"
                        className="flex-1 h-9 px-3 rounded-lg border border-input text-xs bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                      <Button size="sm" onClick={handleAddDepartment} className="text-xs font-semibold">
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setShowAddDept(false)} className="text-xs">
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowAddDept(true)}
                      className="text-xs font-semibold gap-1.5 text-primary border-primary/30 hover:bg-primary/5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Department
                    </Button>
                  )}
                </>
              )}

              {structureTab === 'teams' && (
                <>
                  <div>
                    <h2 className="text-lg font-bold text-foreground">Teams</h2>
                    <p className="text-xs text-muted-foreground">Teams operate inside departments.</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {teams.map((t) => (
                      <div key={t.id} className="p-3 rounded-xl border border-border bg-card">
                        <div className="text-xs font-semibold text-foreground">{t.name}</div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">{t.dept}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 pt-2">
                    <input
                      type="text"
                      value={newTeamName}
                      onChange={(e) => setNewTeamName(e.target.value)}
                      placeholder="New Team Name"
                      className="flex-1 h-9 px-3 rounded-lg border border-input text-xs bg-background"
                    />
                    <select
                      value={newTeamDept}
                      onChange={(e) => setNewTeamDept(e.target.value)}
                      className="h-9 px-2 rounded-lg border border-input text-xs bg-background"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.name}>{d.name}</option>
                      ))}
                    </select>
                    <Button size="sm" onClick={handleAddTeam} className="text-xs font-semibold">
                      Add Team
                    </Button>
                  </div>
                </>
              )}

              {structureTab === 'designations' && (
                <>
                  <div>
                    <h2 className="text-lg font-bold text-foreground">Designations</h2>
                    <p className="text-xs text-muted-foreground">Titles describe positions, permissions decide access.</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    {['Technical Lead', 'Software Developer', 'QA Engineer', 'Marketing Lead', 'Content Designer', 'HR Lead', 'Recruiter'].map((title) => (
                      <div key={title} className="p-2.5 rounded-lg border border-border bg-card">
                        {title}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>

            <CardFooter className="border-t border-border/70 pt-4 flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setView('hub')}
                className="text-xs gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Control Centre
              </Button>
              <Button
                type="button"
                size="default"
                onClick={() => setView('modules')}
                className="text-xs font-semibold gap-2"
              >
                <span>Continue to Team Features</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </CardFooter>
          </Card>
        )}

        {/* ============================================================ */}
        {/* SCREEN 8: TEAM FEATURES */}
        {/* ============================================================ */}
        {view === 'modules' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardHeader className="border-b border-border/70 pb-4">
              <CardTitle className="text-xl font-bold text-foreground">
                Configure Features for Each Team
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Enable the features your teams will use. Unselected capabilities stay hidden for that team.
              </CardDescription>
            </CardHeader>

            <CardContent className="pt-6 space-y-6">
              {/* Team 1: Software Development */}
              <div className="p-4 rounded-xl border border-border/80 bg-card space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-xs">
                    {'</>'}
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Software Development</h3>
                    <p className="text-[11px] text-muted-foreground">
                      Projects, Sprint Planning, Bug Tracking, Backlog Management
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                  {[
                    { key: 'projects_tasks', label: 'Projects & Tasks' },
                    { key: 'sprint_planning', label: 'Sprint Planning' },
                    { key: 'bug_tracking', label: 'Bug Tracking' },
                    { key: 'backlog_management', label: 'Backlog Management' },
                  ].map((feat) => {
                    const isOn = teamFeatures.software?.[feat.key] ?? true;
                    return (
                      <div
                        key={feat.key}
                        onClick={() => handleToggleTeamFeature('software', feat.key)}
                        className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
                          isOn ? 'border-primary/40 bg-primary/[0.04]' : 'border-border bg-muted/20 opacity-70'
                        }`}
                      >
                        <span className="font-medium text-foreground">{feat.label}</span>
                        <div
                          className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center ${
                            isOn ? 'bg-primary' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <div
                            className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                              isOn ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Team 2: Marketing */}
              <div className="p-4 rounded-xl border border-border/80 bg-card space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold text-xs">
                    📣
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Marketing</h3>
                    <p className="text-[11px] text-muted-foreground">
                      Campaign Management, Content Planning, Task Management
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                  {[
                    { key: 'campaign_management', label: 'Campaign Management' },
                    { key: 'content_planning', label: 'Content Planning' },
                    { key: 'marketing_workflows', label: 'Marketing Workflows' },
                    { key: 'task_management', label: 'Task Management' },
                  ].map((feat) => {
                    const isOn = teamFeatures.marketing?.[feat.key] ?? true;
                    return (
                      <div
                        key={feat.key}
                        onClick={() => handleToggleTeamFeature('marketing', feat.key)}
                        className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
                          isOn ? 'border-amber-500/40 bg-amber-500/[0.04]' : 'border-border bg-muted/20 opacity-70'
                        }`}
                      >
                        <span className="font-medium text-foreground">{feat.label}</span>
                        <div
                          className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center ${
                            isOn ? 'bg-amber-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <div
                            className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                              isOn ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Team 3: Human Resources */}
              <div className="p-4 rounded-xl border border-border/80 bg-card space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold text-xs">
                    👥
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Human Resources</h3>
                    <p className="text-[11px] text-muted-foreground">
                      Recruitment, Employee Onboarding, Leave Management
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                  {[
                    { key: 'recruitment', label: 'Recruitment' },
                    { key: 'employee_onboarding', label: 'Employee Onboarding' },
                    { key: 'leave_management', label: 'Leave Management' },
                    { key: 'employee_records', label: 'Employee Records' },
                  ].map((feat) => {
                    const isOn = teamFeatures.hr?.[feat.key] ?? true;
                    return (
                      <div
                        key={feat.key}
                        onClick={() => handleToggleTeamFeature('hr', feat.key)}
                        className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
                          isOn ? 'border-emerald-500/40 bg-emerald-500/[0.04]' : 'border-border bg-muted/20 opacity-70'
                        }`}
                      >
                        <span className="font-medium text-foreground">{feat.label}</span>
                        <div
                          className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center ${
                            isOn ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <div
                            className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                              isOn ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardContent>

            <CardFooter className="border-t border-border/70 pt-4 flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setView('structure')}
                className="text-xs gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Structure
              </Button>
              <Button
                type="button"
                size="default"
                onClick={() => setView('roles')}
                className="text-xs font-semibold gap-2"
              >
                <span>Continue to Roles &amp; Permissions</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </CardFooter>
          </Card>
        )}

        {/* ============================================================ */}
        {/* SCREEN 9: ROLES & PERMISSIONS */}
        {/* ============================================================ */}
        {view === 'roles' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardHeader className="border-b border-border/70 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-xl font-bold text-foreground">
                    Create Custom Roles
                  </CardTitle>
                  <CardDescription className="text-xs text-muted-foreground mt-0.5">
                    Define permissions and data scope for every role.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSelectAllPermissions}
                    className="text-xs"
                  >
                    Select All
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleClearAllPermissions}
                    className="text-xs"
                  >
                    Clear All
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-6 space-y-6">
              {/* Role Selector & Creator */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="flex-1">
                  <label className="text-xs font-semibold text-foreground mb-1 block">
                    Select Role to Configure
                  </label>
                  <select
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-input bg-background text-sm font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    {customRoles.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>

                {showAddRole ? (
                  <div className="flex items-end gap-2">
                    <input
                      type="text"
                      value={newRoleInput}
                      onChange={(e) => setNewRoleInput(e.target.value)}
                      placeholder="e.g. Project Coordinator"
                      className="h-10 px-3 rounded-lg border border-input text-xs bg-background"
                    />
                    <Button size="sm" onClick={handleAddCustomRole} className="h-10 text-xs">
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setShowAddRole(false)} className="h-10 text-xs">
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="sm:self-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="default"
                      onClick={() => setShowAddRole(true)}
                      className="h-10 text-xs font-semibold gap-1.5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New Role
                    </Button>
                  </div>
                )}
              </div>

              {/* Permissions Checkbox Matrix */}
              <div className="space-y-4 pt-2">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                  <span>Permissions Matrix for {selectedRole}</span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    {Object.values(rolePermissions).filter(Boolean).length} of {Object.keys(rolePermissions).length} granted
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {[
                    { key: 'projects:manage', label: 'Manage Projects' },
                    { key: 'tasks:assign', label: 'Assign Tasks' },
                    { key: 'changes:approve', label: 'Approve Changes' },
                    { key: 'reports:view', label: 'View Reports' },
                    { key: 'time:log', label: 'Log Time' },
                    { key: 'time:approve', label: 'Approve Timesheets' },
                    { key: 'attendance:view', label: 'View Attendance' },
                    { key: 'attendance:clock', label: 'Clock In / Out' },
                    { key: 'attendance:edit', label: 'Adjust Attendance' },
                    { key: 'leave:view', label: 'View Leave' },
                    { key: 'leave:apply', label: 'Apply Leave' },
                    { key: 'leave:approve', label: 'Approve Leave Requests' },
                    { key: 'people:view', label: 'View Directory' },
                  ].map((perm) => {
                    const checked = Boolean(rolePermissions[perm.key]);
                    return (
                      <label
                        key={perm.key}
                        className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer select-none transition-all ${
                          checked
                            ? 'border-primary/40 bg-primary/[0.04]'
                            : 'border-border bg-card opacity-70 hover:opacity-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleTogglePermission(perm.key)}
                          className="mt-0.5 h-4 w-4 rounded border-input accent-primary cursor-pointer shrink-0"
                        />
                        <span className="font-medium text-foreground">{perm.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Data Visibility Dropdown */}
              <div className="pt-4 border-t border-border/70 space-y-1.5 max-w-sm">
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
                  Data Visibility
                </label>
                <select
                  value={dataVisibility}
                  onChange={(e: any) => setDataVisibility(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-input bg-background text-sm font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="Team">Team — Access records within assigned team(s)</option>
                  <option value="Own">Own — Access only directly assigned tasks and records</option>
                  <option value="Department">Department — Access all teams inside department</option>
                  <option value="Organisation">Organisation — Full visibility across all departments</option>
                </select>
              </div>
            </CardContent>

            <CardFooter className="border-t border-border/70 pt-4 flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setView('modules')}
                className="text-xs gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Features
              </Button>
              <Button
                type="button"
                size="default"
                onClick={() => {
                  toast.success(`Role "${selectedRole}" saved successfully!`);
                  setView('invite');
                }}
                className="text-xs font-semibold gap-2"
              >
                <span>Save Role &amp; Continue</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </CardFooter>
          </Card>
        )}

        {/* ============================================================ */}
        {/* SCREEN 10: INVITE EMPLOYEES */}
        {/* ============================================================ */}
        {view === 'invite' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardHeader className="text-center space-y-2 pb-4 border-b border-border/70">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-600 shadow-xs">
                <Mail className="h-6 w-6 text-primary" />
              </div>
              <CardTitle className="text-xl font-bold text-foreground">
                Invite Your Team
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground max-w-md mx-auto">
                Upload a file or add email addresses to welcome teammates.
              </CardDescription>
            </CardHeader>

            <CardContent className="pt-6 space-y-6 max-w-xl mx-auto">
              {/* 2 Big Choice Cards: CSV vs Emails */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setInviteMethod('csv')}
                  className={`p-4 rounded-xl border text-center transition-all ${
                    inviteMethod === 'csv'
                      ? 'border-primary bg-primary/[0.05] ring-1 ring-primary/30'
                      : 'border-border bg-card hover:bg-muted/40'
                  }`}
                >
                  <Upload className="h-6 w-6 text-primary mx-auto mb-2" />
                  <div className="text-xs font-bold text-foreground">Import CSV / Excel</div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">Bulk upload sheet</div>
                </button>

                <button
                  type="button"
                  onClick={() => setInviteMethod('emails')}
                  className={`p-4 rounded-xl border text-center transition-all ${
                    inviteMethod === 'emails'
                      ? 'border-primary bg-primary/[0.05] ring-1 ring-primary/30'
                      : 'border-border bg-card hover:bg-muted/40'
                  }`}
                >
                  <Mail className="h-6 w-6 text-primary mx-auto mb-2" />
                  <div className="text-xs font-bold text-foreground">Add Emails</div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">Comma separated</div>
                </button>
              </div>

              {inviteMethod === 'emails' ? (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-foreground">
                      Email Addresses (Comma or line separated)
                    </label>
                    <textarea
                      rows={4}
                      value={emailsInput}
                      onChange={(e) => setEmailsInput(e.target.value)}
                      placeholder="alex@aaravtech.com, sarah@aaravtech.com, rahul@aaravtech.com"
                      className="w-full p-3 rounded-lg border border-input text-xs bg-background focus:outline-none focus:ring-1 focus:ring-primary font-mono"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-foreground">Assign Role</label>
                      <select
                        value={inviteRoleChoice}
                        onChange={(e) => setInviteRoleChoice(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg border border-input bg-background text-xs"
                      >
                        {customRoles.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-foreground">Department</label>
                      <select
                        value={inviteDeptChoice}
                        onChange={(e) => setInviteDeptChoice(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg border border-input bg-background text-xs"
                      >
                        {departments.map((d) => (
                          <option key={d.id} value={d.name}>{d.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="border-2 border-dashed border-border rounded-xl p-8 text-center space-y-3 bg-muted/20">
                  <Upload className="h-8 w-8 text-muted-foreground mx-auto" />
                  <div>
                    <span className="text-xs font-semibold text-foreground">Drop your employee CSV here</span>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Columns: email, firstName, lastName, department, role
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEmailsInput('arjun@aaravtech.com, priya@aaravtech.com, kiran@aaravtech.com');
                      setInviteMethod('emails');
                      toast.info('Sample employee list loaded');
                    }}
                    className="text-xs"
                  >
                    Load Sample Employees
                  </Button>
                </div>
              )}
            </CardContent>

            <CardFooter className="border-t border-border/70 pt-4 flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setView('roles')}
                className="text-xs gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Roles
              </Button>
              <Button
                type="button"
                size="default"
                disabled={loading}
                onClick={handleSendTeamInvites}
                className="text-xs font-semibold gap-2 px-6"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Sending Invitations...
                  </>
                ) : (
                  <>
                    <span>Send Invitations</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </CardFooter>
          </Card>
        )}

        {/* ============================================================ */}
        {/* SCREEN 11: EMPLOYEE ONBOARDING CONFIRMATION */}
        {/* ============================================================ */}
        {view === 'invited_success' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardContent className="pt-12 pb-10 px-6 text-center space-y-6 max-w-md mx-auto">
              {/* Big green circle */}
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg">
                <Check className="h-9 w-9 stroke-[3]" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-2xl font-extrabold text-foreground">
                  Invitation Sent!
                </h2>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  A welcome email has been sent to your team members.
                </p>
              </div>

              <div className="pt-4 flex flex-col gap-3">
                <Button
                  type="button"
                  size="default"
                  onClick={() => setView('hub')}
                  className="w-full font-semibold text-xs"
                >
                  View Invitations &amp; Control Centre
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="default"
                  onClick={onGoToDashboard}
                  className="w-full font-semibold text-xs gap-1.5"
                >
                  <span>Go to Dashboard</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
