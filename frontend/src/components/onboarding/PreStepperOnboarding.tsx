'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { BRANDING } from '@/config/branding';
import { toast } from 'sonner';
import { WelcomeRunningDog } from './WelcomeRunningDog';
import {
  INDUSTRIES_CATALOG as FALLBACK_INDUSTRIES,
  ORG_SIZE_BRACKETS as FALLBACK_ORG_SIZE_BRACKETS,
  getLocalRecommendedSetup,
} from '@/lib/onboarding-recommendations';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  GraduationCap,
  HardHat,
  Headset,
  HeartPulse,
  Landmark,
  Layers,
  Loader2,
  Mail,
  Megaphone,
  Shield,
  ShoppingBag,
  Sparkles,
  Truck,
  Users,
} from 'lucide-react';

export type PreStepperStage =
  | 'welcome'
  | 'industries_size'
  | 'recommended_modules'
  | 'org_structure_choice'
  | 'appoint_administrator';

interface PreStepperOnboardingProps {
  workspaceName?: string;
  initialStage?: PreStepperStage;
  initialIndustries?: string[];
  initialOrgSize?: string;
  initialEnabledModules?: string[];
  initialFeatureToggles?: Record<string, string[]>;
  onEnterStepper: (updatedStatus?: any, targetMode?: string) => void;
  onSkipToDashboard: (updatedStatus?: any) => void;
}

const INDUSTRY_ICON_MAP: Record<string, any> = {
  Code2,
  Headset,
  Megaphone,
  Landmark,
  HeartPulse,
  ShoppingBag,
  Truck,
  GraduationCap,
  HardHat,
  Briefcase,
};

// 4 Storyboard Categories from Screen 3
const STORYBOARD_FEATURE_GROUPS = [
  {
    id: 'common',
    title: 'Common Modules',
    color: 'text-blue-600 bg-blue-500/10 border-blue-500/30',
    icon: Building2,
    items: [
      { id: 'projects_tasks', label: 'Projects & Tasks', modKey: 'projects' },
      { id: 'people_teams', label: 'People & Teams', modKey: 'people' },
      { id: 'calendar', label: 'Calendar', modKey: 'calendar' },
      { id: 'attendance', label: 'Attendance', modKey: 'attendance' },
      { id: 'reports_analytics', label: 'Reports & Analytics', modKey: 'analytics' },
    ],
  },
  {
    id: 'software',
    title: 'Software Development',
    color: 'text-indigo-600 bg-indigo-500/10 border-indigo-500/30',
    icon: Code2,
    items: [
      { id: 'sprint_planning', label: 'Sprint Planning', modKey: 'projects' },
      { id: 'bug_tracking', label: 'Bug Tracking', modKey: 'quality' },
      { id: 'backlog_management', label: 'Backlog Management', modKey: 'tasks' },
    ],
  },
  {
    id: 'marketing',
    title: 'Marketing',
    color: 'text-amber-600 bg-amber-500/10 border-amber-500/30',
    icon: Megaphone,
    items: [
      { id: 'campaign_management', label: 'Campaign Management', modKey: 'projects' },
      { id: 'marketing_workflows', label: 'Marketing Workflows', modKey: 'work_queue' },
    ],
  },
  {
    id: 'hr',
    title: 'Human Resources',
    color: 'text-emerald-600 bg-emerald-500/10 border-emerald-500/30',
    icon: Users,
    items: [
      { id: 'recruitment', label: 'Recruitment', modKey: 'people' },
      { id: 'employee_onboarding', label: 'Employee Onboarding', modKey: 'people' },
      { id: 'leave_management', label: 'Leave Management', modKey: 'leave' },
    ],
  },
];

export function PreStepperOnboarding({
  workspaceName,
  initialStage = 'welcome',
  initialIndustries = [],
  initialOrgSize = '26-50',
  initialEnabledModules = [],
  initialFeatureToggles = {},
  onEnterStepper,
  onSkipToDashboard,
}: PreStepperOnboardingProps) {
  const [stage, setStage] = useState<PreStepperStage>(initialStage);
  const [saving, setSaving] = useState(false);
  const [loadingRecs, setLoadingRecs] = useState(false);

  // Screen 2: Organisation Details
  const [orgName, setOrgName] = useState(workspaceName || 'Aarav Technologies');
  const [orgLocation, setOrgLocation] = useState('India');
  const [selectedIndustries, setSelectedIndustries] = useState<string[]>(
    initialIndustries.length > 0 ? initialIndustries : ['IT_SOFTWARE', 'MARKETING_AGENCY'],
  );
  const [selectedOrgSize, setSelectedOrgSize] = useState<string>(initialOrgSize || '26-50');

  // Screen 3: Recommended Features (all 4 categories pre-checked)
  const [recommendedItemToggles, setRecommendedItemToggles] = useState<Record<string, boolean>>({
    projects_tasks: true,
    people_teams: true,
    calendar: true,
    attendance: true,
    reports_analytics: true,
    sprint_planning: true,
    bug_tracking: true,
    backlog_management: true,
    campaign_management: true,
    marketing_workflows: true,
    recruitment: true,
    employee_onboarding: true,
    leave_management: true,
  });

  // Screen 5: Administrator appointment state
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPermissions, setAdminPermissions] = useState<'FULL' | 'DELEGATED'>('FULL');
  const [sendingAdminInvite, setSendingAdminInvite] = useState(false);
  const [adminInviteSuccess, setAdminInviteSuccess] = useState(false);
  const [adminInviteLink, setAdminInviteLink] = useState('');

  // Catalog hydration
  const [recommendations, setRecommendations] = useState<any>(null);
  const [enabledModules, setEnabledModules] = useState<string[]>(
    initialEnabledModules.length > 0
      ? initialEnabledModules
      : ['projects', 'tasks', 'people', 'calendar', 'attendance', 'analytics', 'quality', 'work_queue', 'leave'],
  );
  const [featureToggles, setFeatureToggles] = useState<Record<string, string[]>>(initialFeatureToggles);
  const [selectedStarterRoleKeys, setSelectedStarterRoleKeys] = useState<string[]>([]);

  const getHeaders = () => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
    const wsId = typeof window !== 'undefined' ? localStorage.getItem('activeWorkspaceId') : null;
    return {
      'Content-Type': 'application/json',
      Authorization: token ? `Bearer ${token}` : '',
      ...(wsId && wsId !== 'undefined' ? { 'x-workspace-id': wsId } : {}),
    };
  };

  const applyRecommendationsPayload = (payload: any, applyDefaults: boolean) => {
    setRecommendations(payload);
    if (applyDefaults || enabledModules.length === 0) {
      const recMods: string[] = Array.isArray(payload?.recommendedModules) ? payload.recommendedModules : [];
      if (recMods.length > 0) setEnabledModules(recMods);
      if (payload?.recommendedFeatureToggles && typeof payload.recommendedFeatureToggles === 'object') {
        setFeatureToggles(payload.recommendedFeatureToggles);
      }
    }
    if (Array.isArray(payload?.starterRoleTemplates)) {
      setSelectedStarterRoleKeys(payload.starterRoleTemplates.map((r: any) => r.key));
    }
    return payload;
  };

  const fetchRecommendations = async (industries: string[], orgSize: string, applyDefaults: boolean) => {
    setLoadingRecs(true);
    try {
      const qs = new URLSearchParams();
      if (industries.length > 0) qs.set('industries', industries.join(','));
      if (orgSize) qs.set('orgSize', orgSize);

      const res = await fetch(`${BRANDING.apiUrl}/workspaces/onboarding/recommendations?${qs.toString()}`, {
        headers: getHeaders(),
      });
      const raw = await res.json().catch(() => null);
      if (res.ok && raw) {
        const payload = raw?.data !== undefined ? raw.data : raw;
        if (Array.isArray(payload?.allModulesCatalog) && payload.allModulesCatalog.length > 0) {
          return applyRecommendationsPayload(payload, applyDefaults);
        }
      }
    } catch {
      // Offline / fallback handled below
    } finally {
      setLoadingRecs(false);
    }

    const fallbackPayload = getLocalRecommendedSetup(industries, orgSize);
    return applyRecommendationsPayload(fallbackPayload, applyDefaults);
  };

  useEffect(() => {
    if (stage === 'industries_size' && !recommendations) {
      fetchRecommendations(selectedIndustries, selectedOrgSize, enabledModules.length === 0);
    } else if (stage === 'recommended_modules' && !recommendations) {
      fetchRecommendations(selectedIndustries, selectedOrgSize, enabledModules.length === 0);
    }
  }, [stage]);

  const savePreStepperStep = async (step: string, data: any) => {
    setSaving(true);
    try {
      const res = await fetch(`${BRANDING.apiUrl}/workspaces/onboarding/step`, {
        method: 'PATCH',
        headers: getHeaders(),
        body: JSON.stringify({ step, data, markCompleted: false }),
      });
      const raw = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(raw?.message || 'Failed to save progress');
      const updated = raw?.data !== undefined ? raw.data : raw;
      return updated;
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save setup progress');
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const handleWelcomeContinue = async () => {
    try {
      await savePreStepperStep('welcome', { welcomeDone: true });
    } catch {}
    setStage('industries_size');
  };

  const handleIndustriesSizeContinue = async () => {
    if (selectedIndustries.length === 0) {
      toast.error('Please select at least one industry your organization serves.');
      return;
    }
    try {
      await savePreStepperStep('industries_size', {
        name: orgName,
        industries: selectedIndustries,
        orgSize: selectedOrgSize,
        country: orgLocation,
      });
      await fetchRecommendations(selectedIndustries, selectedOrgSize, true);
      setStage('recommended_modules');
    } catch {}
  };

  const handleModulesContinue = async () => {
    try {
      await savePreStepperStep('recommended_modules', {
        enabledModules,
        moduleFeatureToggles: featureToggles,
        recommendedFeatures: recommendedItemToggles,
      });
      setStage('org_structure_choice');
    } catch {}
  };

  const handleOrgChoice = async (choice: 'setup_now' | 'skip_later') => {
    try {
      const updated = await savePreStepperStep('org_structure_choice', { choice });
      if (choice === 'setup_now') {
        onEnterStepper(updated);
      } else {
        onSkipToDashboard(updated);
      }
    } catch {}
  };

  const toggleIndustry = (key: string) => {
    setSelectedIndustries((prev) =>
      prev.includes(key) ? (prev.length > 1 ? prev.filter((i) => i !== key) : prev) : [...prev, key],
    );
  };

  // Toggle single recommended feature item (Screen 3)
  const toggleRecommendedItem = (itemId: string, modKey: string) => {
    setRecommendedItemToggles((prev) => {
      const next = !prev[itemId];
      const updated = { ...prev, [itemId]: next };
      if (next) {
        setEnabledModules((mods) => (mods.includes(modKey) ? mods : [...mods, modKey]));
      } else {
        const hasOtherActive = STORYBOARD_FEATURE_GROUPS.some((g) =>
          g.items.some((it) => it.id !== itemId && it.modKey === modKey && updated[it.id]),
        );
        if (!hasOtherActive) {
          setEnabledModules((mods) => mods.filter((k) => k !== modKey));
        }
      }
      return updated;
    });
  };

  const selectAllRecommendedItems = () => {
    const allOn: Record<string, boolean> = {};
    STORYBOARD_FEATURE_GROUPS.forEach((g) =>
      g.items.forEach((it) => {
        allOn[it.id] = true;
      }),
    );
    setRecommendedItemToggles(allOn);
    setEnabledModules(['projects', 'tasks', 'people', 'calendar', 'attendance', 'analytics', 'quality', 'work_queue', 'leave']);
    toast.info('All recommended features enabled');
  };

  const clearAllRecommendedItems = () => {
    const allOff: Record<string, boolean> = {};
    STORYBOARD_FEATURE_GROUPS.forEach((g) =>
      g.items.forEach((it) => {
        allOff[it.id] = false;
      }),
    );
    setRecommendedItemToggles(allOff);
    setEnabledModules([]);
    toast.info('All features unchecked');
  };

  // Screen 5: Send Administrator Invite
  const handleSendAdminInvite = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!adminEmail.trim()) {
      toast.error('Please enter the Administrator email address.');
      return;
    }
    setSendingAdminInvite(true);
    try {
      const res = await fetch(`${BRANDING.apiUrl}/people/invite`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          email: adminEmail.trim(),
          accessRole: 'ADMIN',
          firstName: 'Administrator',
          lastName: '',
          sendEmail: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || 'Failed to send administrator invitation');

      const inviteLink =
        data?.inviteLink ||
        data?.data?.inviteLink ||
        `${typeof window !== 'undefined' ? window.location.origin : ''}/accept-invitation?token=${data?.token || ''}`;
      setAdminInviteLink(inviteLink);
      setAdminInviteSuccess(true);
      toast.success('Administrator invitation sent successfully!');

      await savePreStepperStep('appoint_administrator', {
        email: adminEmail.trim(),
        permissions: adminPermissions,
      });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to appoint Administrator');
    } finally {
      setSendingAdminInvite(false);
    }
  };

  const industriesCatalog = recommendations?.industriesCatalog || FALLBACK_INDUSTRIES;
  const orgSizeBrackets = recommendations?.orgSizeBrackets || FALLBACK_ORG_SIZE_BRACKETS;

  // Screen 1: Welcome with Running Dog
  if (stage === 'welcome') {
    return (
      <WelcomeRunningDog
        workspaceName={orgName}
        onContinue={handleWelcomeContinue}
        saving={saving}
      />
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-primary/[0.03] py-8 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Top 4-Step Stepper Bar (1. Organisation -> 2. Features -> 3. Structure -> 4. Invite) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border/80">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground font-black text-base shadow-xs">
              {orgName?.charAt(0)?.toUpperCase() || 'O'}
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-primary flex items-center gap-1.5">
                <Sparkles className="h-3 w-3" />
                <span>Tailored Workspace Setup</span>
              </div>
              <h1 className="text-lg font-bold text-foreground">
                {orgName || workspaceName || BRANDING.name}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-4 text-xs font-medium">
            {[
              { id: 'industries_size', num: 1, label: 'Organisation' },
              { id: 'recommended_modules', num: 2, label: 'Features' },
              { id: 'org_structure_choice', num: 3, label: 'Structure' },
              { id: 'invite', num: 4, label: 'Invite' },
            ].map((stepItem, idx) => {
              const order = ['industries_size', 'recommended_modules', 'org_structure_choice', 'appoint_administrator'];
              const currentIdx = stage === 'appoint_administrator' ? 2 : order.indexOf(stage);
              const isActive = (stage === 'appoint_administrator' && stepItem.id === 'org_structure_choice') || stage === stepItem.id;
              const isDone = currentIdx > idx;

              return (
                <div
                  key={stepItem.id}
                  className={`flex items-center gap-1.5 transition-colors ${
                    isActive
                      ? 'text-primary font-bold'
                      : isDone
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-muted-foreground'
                  }`}
                >
                  <span
                    className={`h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                      isActive
                        ? 'bg-primary text-primary-foreground'
                        : isDone
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {isDone ? '✓' : stepItem.num}
                  </span>
                  <span>{stepItem.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* ============================================================ */}
        {/* SCREEN 2: ORGANISATION DETAILS */}
        {/* ============================================================ */}
        {stage === 'industries_size' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardHeader className="border-b border-border/60 pb-4">
              <CardTitle className="text-xl font-bold text-foreground">
                Tell us about your organisation
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Set up your organisation name, the industries you serve, and team size.
              </CardDescription>
            </CardHeader>

            <CardContent className="pt-6 space-y-6">
              {/* Field 1: Organisation Name */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Organisation Name
                </label>
                <input
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="e.g. Aarav Technologies"
                  className="w-full h-10 px-3 rounded-lg border border-input bg-background text-sm font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              {/* Field 2: Industries Served */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 text-primary" />
                    <span>Industries Served</span>
                  </label>
                  <span className="text-[11px] text-muted-foreground">
                    {selectedIndustries.length} selected (multi-select)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {industriesCatalog.map((ind: any) => {
                    const selected = selectedIndustries.includes(ind.key);
                    const IconComp = INDUSTRY_ICON_MAP[ind.icon] || Briefcase;
                    return (
                      <button
                        key={ind.key}
                        type="button"
                        onClick={() => toggleIndustry(ind.key)}
                        className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/30 shadow-2xs'
                            : 'border-border bg-card hover:bg-muted/40'
                        }`}
                      >
                        <div
                          className={`mt-0.5 p-2 rounded-lg shrink-0 ${
                            selected ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          <IconComp className="h-4 w-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs sm:text-sm font-semibold text-foreground truncate">
                              {ind.label}
                            </span>
                            {selected && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
                            {ind.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Field 3: Number of Employees (8 Brackets) */}
              <div className="space-y-3 pt-3 border-t border-border/70">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-primary" />
                    <span>Number of Employees</span>
                  </label>
                  <span className="text-[11px] text-muted-foreground">Select one bracket</span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {orgSizeBrackets.map((b: any) => {
                    const active = selectedOrgSize === b.key;
                    return (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() => setSelectedOrgSize(b.key)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'border-primary bg-primary/[0.08] ring-1 ring-primary/40 shadow-2xs'
                            : 'border-border bg-card hover:bg-muted/40'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-foreground">{b.label}</span>
                          {active && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                        </div>
                        <p className="text-[10px] text-muted-foreground mt-1 leading-snug">
                          {b.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Field 4: Location */}
              <div className="space-y-1.5 pt-3 border-t border-border/70">
                <label className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Location
                </label>
                <input
                  type="text"
                  value={orgLocation}
                  onChange={(e) => setOrgLocation(e.target.value)}
                  placeholder="e.g. India"
                  className="w-full h-10 px-3 rounded-lg border border-input bg-background text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            </CardContent>

            <CardFooter className="border-t border-border/60 pt-4 flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setStage('welcome')}
                className="text-xs gap-1.5 text-muted-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>
              <Button
                type="button"
                size="default"
                disabled={saving || loadingRecs}
                onClick={handleIndustriesSizeContinue}
                className="text-xs sm:text-sm font-semibold gap-2 px-6"
              >
                {saving || loadingRecs ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Preparing Recommendations...
                  </>
                ) : (
                  <>
                    Continue
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </CardFooter>
          </Card>
        )}

        {/* ============================================================ */}
        {/* SCREEN 3: RECOMMENDED FEATURES */}
        {/* ============================================================ */}
        {stage === 'recommended_modules' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardHeader className="border-b border-border/60 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-xl font-bold text-foreground">
                    Recommended for {orgName || 'Aarav Technologies'}
                  </CardTitle>
                  <CardDescription className="text-xs text-muted-foreground mt-0.5">
                    You can customise these anytime.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={selectAllRecommendedItems}
                    className="text-xs"
                  >
                    Select All
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={clearAllRecommendedItems}
                    className="text-xs"
                  >
                    Clear All
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-6 space-y-6">
              {/* 4 Categorized Cards Matching the Storyboard */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {STORYBOARD_FEATURE_GROUPS.map((group) => {
                  const IconComp = group.icon;
                  return (
                    <div
                      key={group.id}
                      className="p-4 rounded-xl border border-border/80 bg-card shadow-2xs space-y-3"
                    >
                      <div className="flex items-center gap-2">
                        <div className={`p-1.5 rounded-lg ${group.color}`}>
                          <IconComp className="h-4 w-4" />
                        </div>
                        <h3 className="text-sm font-bold text-foreground">{group.title}</h3>
                      </div>

                      <div className="space-y-2 pt-1">
                        {group.items.map((item) => {
                          const isChecked = Boolean(recommendedItemToggles[item.id]);
                          return (
                            <label
                              key={item.id}
                              className={`flex items-center gap-2.5 p-2 rounded-lg border text-xs cursor-pointer select-none transition-all ${
                                isChecked
                                  ? 'border-primary/40 bg-primary/[0.04]'
                                  : 'border-border bg-muted/20 opacity-70 hover:opacity-100'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleRecommendedItem(item.id, item.modKey)}
                                className="h-4 w-4 rounded border-input accent-primary cursor-pointer shrink-0"
                              />
                              <span className="font-medium text-foreground">{item.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>

            <CardFooter className="border-t border-border/60 pt-4 flex items-center justify-between">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStage('industries_size')}
                className="text-xs gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>
              <Button
                type="button"
                size="default"
                disabled={saving}
                onClick={handleModulesContinue}
                className="text-xs sm:text-sm font-semibold gap-2 px-6"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    Continue
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </CardFooter>
          </Card>
        )}

        {/* ============================================================ */}
        {/* SCREEN 4: ORGANISATION SETUP */}
        {/* ============================================================ */}
        {stage === 'org_structure_choice' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardContent className="pt-12 pb-10 px-6 text-center space-y-6 max-w-lg mx-auto">
              {/* Big green circle with checkmark */}
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg">
                <Check className="h-9 w-9 stroke-[3]" />
              </div>

              <div className="space-y-2">
                <h2 className="text-xl sm:text-2xl font-extrabold text-foreground tracking-tight">
                  Would you like to configure your organisation structure now?
                </h2>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  You can set it up yourself or assign an Administrator.
                </p>
              </div>

              {/* 3 action buttons: Administrator is DEFAULT, Set Up Now, Skip for Later */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4">
                {/* DEFAULT / PRIMARY action */}
                <Button
                  type="button"
                  size="lg"
                  onClick={() => setStage('appoint_administrator')}
                  className="w-full sm:w-auto font-bold bg-primary text-primary-foreground hover:bg-primary/90 px-6 shadow-md ring-2 ring-primary/20"
                >
                  Appoint an Administrator
                </Button>

                {/* Secondary action */}
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  disabled={saving}
                  onClick={() => handleOrgChoice('setup_now')}
                  className="w-full sm:w-auto font-semibold border-border hover:bg-muted/50 px-6"
                >
                  Set Up Now
                </Button>
              </div>

              {/* Skip for later (kept as requested) */}
              <div className="pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() => handleOrgChoice('skip_later')}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Skip for Later
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ============================================================ */}
        {/* SCREEN 5: APPOINT AN ADMINISTRATOR */}
        {/* ============================================================ */}
        {stage === 'appoint_administrator' && (
          <Card className="border-border shadow-md animate-in fade-in duration-200">
            <CardHeader className="text-center space-y-2 pb-4 border-b border-border/60">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-600 shadow-xs">
                <Shield className="h-7 w-7 text-primary" />
              </div>
              <CardTitle className="text-xl font-bold text-foreground">
                Appoint an Administrator
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground max-w-md mx-auto">
                Invite someone to manage your organisation structure and team setup.
              </CardDescription>
            </CardHeader>

            <CardContent className="pt-6 pb-6 px-6 sm:px-10 space-y-5 max-w-xl mx-auto">
              {!adminInviteSuccess ? (
                <form onSubmit={handleSendAdminInvite} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-primary" />
                      <span>Administrator Email Address</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="admin@aaravtech.com"
                      className="w-full h-10 px-3 rounded-lg border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                      <span>Assign Permissions</span>
                      <span className="text-[11px] text-muted-foreground">Control access</span>
                    </label>
                    <select
                      value={adminPermissions}
                      onChange={(e: any) => setAdminPermissions(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-input bg-background text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      <option value="FULL">Full Access — Manage structure, teams, modules, permissions &amp; invitations</option>
                      <option value="DELEGATED">Delegated Access — Custom administrative permissions</option>
                    </select>
                  </div>

                  <div className="pt-4 border-t border-border/60 flex items-center justify-between">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setStage('org_structure_choice')}
                      className="text-xs gap-1.5 text-muted-foreground"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back
                    </Button>
                    <Button
                      type="submit"
                      size="default"
                      disabled={sendingAdminInvite || !adminEmail.trim()}
                      className="font-semibold gap-2 px-6"
                    >
                      {sendingAdminInvite ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Sending Invitation...
                        </>
                      ) : (
                        <>
                          Send Invitation
                          <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="space-y-5 animate-in fade-in">
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-center space-y-2">
                    <div className="flex items-center justify-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold text-sm">
                      <CheckCircle2 className="h-5 w-5" />
                      <span>Invitation Sent to {adminEmail}!</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Your Administrator has been appointed with authority to configure departments, teams, roles, and enabled capabilities.
                    </p>
                  </div>

                  {adminInviteLink && (
                    <div className="space-y-2">
                      <span className="text-xs font-semibold text-foreground">Shareable Administrator Link</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={adminInviteLink}
                          className="flex-1 h-9 px-3 text-xs rounded-lg border border-input bg-muted/40 font-mono text-muted-foreground"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            navigator.clipboard.writeText(adminInviteLink);
                            toast.success('Administrator link copied to clipboard!');
                          }}
                          className="gap-1.5 text-xs"
                        >
                          <Copy className="h-3.5 w-3.5" /> Copy
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="pt-4 border-t border-border/60 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(adminEmail)}&su=${encodeURIComponent('Invitation to join as Administrator')}&body=${encodeURIComponent(`You have been appointed as Administrator for ${orgName || 'ORVEXA'}.\n\nAccept your invitation here:\n${adminInviteLink}`)}`;
                        window.open(gmailUrl, '_blank');
                      }}
                      className="w-full sm:w-auto text-xs gap-1.5"
                    >
                      <Mail className="h-3.5 w-3.5 text-red-500" />
                      Compose in Gmail
                    </Button>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onSkipToDashboard()}
                        className="flex-1 sm:flex-initial text-xs"
                      >
                        Go to Dashboard
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onEnterStepper()}
                        className="flex-1 sm:flex-initial font-semibold text-xs gap-1.5"
                      >
                        Continue Setup <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
