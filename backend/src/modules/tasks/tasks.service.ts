import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { TaskStatus, PriorityLevel, ApprovalStatus } from '@prisma/client';
import { isTaskDeadlinePassed, isTaskOverdue } from '../../common/utils/task-overdue.util';
import {
  getDefaultDataScopeForRole,
  resolveMemberScopeContext,
  resolveMemberEffectivePermissions,
  satisfiesPermissionCode,
} from '../../common/utils/scope.util';

export interface WorkflowRule {
  id: string;
  name: string;
  description?: string;
  trigger: 'ON_CREATE' | 'ON_STATUS_CHANGE' | 'ON_REWORK' | 'ON_DUE_DATE_APPROACHING' | 'MANUAL';
  conditions: Array<{
    field: string;
    operator: 'EQUALS' | 'NOT_EQUALS' | 'CONTAINS' | 'GREATER_THAN' | 'IN';
    value: any;
  }>;
  actions: Array<{
    type: 'ASSIGN_USER' | 'SEND_NOTIFICATION' | 'CREATE_APPROVAL_REQUEST' | 'UPDATE_FIELD' | 'ESCALATE';
    payload: any;
  }>;
  isActive: boolean;
  createdAt: Date;
}

export interface WorkflowExecution {
  id: string;
  idempotencyKey: string;
  workflowRuleId: string;
  workflowRuleName: string;
  targetTaskId: string;
  targetTaskTitle: string;
  status: 'SUCCESS' | 'FAILED' | 'RETRYING';
  retryCount: number;
  maxRetries: number;
  executedActions: string[];
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class TasksService {
  private lastOverdueCheckByWorkspace = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------------------
  // UNIVERSAL WORK ITEM LISTING & FILTERING
  // ---------------------------------------------------------------------------

  async list(
    workspaceId: string,
    filter?: {
      projectId?: string;
      assigneeMembershipId?: string;
      status?: string;
      priority?: PriorityLevel;
      clientId?: string;
      search?: string;
      scope?: string;
    },
    userContext?: any,
  ) {
    const where: any = { workspaceId };
    this.checkOverdueTasks(workspaceId).catch(() => null);

    if (filter?.projectId) where.projectId = filter.projectId;
    if (filter?.assigneeMembershipId) where.assigneeMembershipId = filter.assigneeMembershipId;
    if (filter?.priority) where.priority = filter.priority;

    let filterStatus = filter?.status;
    let filterOverdue = false;
    let filterBlocked = false;

    if (filterStatus) {
      if (filterStatus === 'OVERDUE') {
        filterOverdue = true;
      } else if (filterStatus === 'BLOCKED') {
        filterBlocked = true;
      } else if (filterStatus === 'DONE') {
        where.status = TaskStatus.COMPLETED;
      } else if (filterStatus !== 'ALL') {
        where.status = filterStatus as TaskStatus;
      }
    }

    if (filter?.search) {
      where.OR = [
        { title: { contains: filter.search, mode: 'insensitive' } },
        { description: { contains: filter.search, mode: 'insensitive' } },
      ];
    }

    const roleUpper = (userContext?.accessRole || '').toUpperCase();
    const roleNameUpper = (userContext?.roleName || '').toUpperCase();
    const isGlobalAdmin = roleUpper === 'OWNER' || roleUpper === 'ADMIN';

    let effectiveScope = userContext?.dataScope;
    let allowedTeamIds: string[] = Array.isArray(userContext?.scopedTeamIds)
      ? userContext.scopedTeamIds.filter((id: any): id is string => Boolean(id))
      : [];
    if (userContext?.teamId && !allowedTeamIds.includes(userContext.teamId)) {
      allowedTeamIds.push(userContext.teamId);
    }
    const effectiveDepartmentId = userContext?.departmentId;

    if (userContext?.membershipId && !isGlobalAdmin) {
      const resolved = await resolveMemberScopeContext(this.prisma, workspaceId, {
        id: userContext.membershipId,
        accessRole: userContext.accessRole,
        roleId: userContext.roleId,
        dataScope: userContext.dataScope,
        teamId: userContext.teamId,
        departmentId: userContext.departmentId,
        role: userContext.roleName ? { id: userContext.roleId, name: userContext.roleName } : undefined,
      });
      if (
        !effectiveScope ||
        effectiveScope === 'ASSIGNED' ||
        effectiveScope === 'OWN' ||
        resolved.effectiveDataScope !== 'ASSIGNED'
      ) {
        effectiveScope = resolved.effectiveDataScope;
      }
      allowedTeamIds = Array.from(new Set([...allowedTeamIds, ...resolved.scopedTeamIds]));
    }
    const defaultRoleScope = getDefaultDataScopeForRole(roleUpper, roleNameUpper);
    if (!effectiveScope || effectiveScope === 'ASSIGNED' || effectiveScope === 'OWN') {
      if (defaultRoleScope && defaultRoleScope !== 'ASSIGNED') {
        effectiveScope = defaultRoleScope;
      }
    }
    effectiveScope = effectiveScope || (isGlobalAdmin ? 'GLOBAL' : 'ASSIGNED');

    if (filter?.scope) {
      const requestedScope = String(filter.scope).toUpperCase();
      if (requestedScope === 'DEPARTMENT' || requestedScope === 'DEPT') {
        if (isGlobalAdmin || defaultRoleScope === 'GLOBAL' || defaultRoleScope === 'DEPARTMENT' || defaultRoleScope === 'TEAM') {
          effectiveScope = 'DEPARTMENT';
        }
      } else if (requestedScope === 'GLOBAL' || requestedScope === 'ALL' || requestedScope === 'WORKSPACE') {
        if (isGlobalAdmin || defaultRoleScope === 'GLOBAL' || defaultRoleScope === 'DEPARTMENT' || defaultRoleScope === 'TEAM') {
          effectiveScope = 'GLOBAL';
        }
      } else if (requestedScope === 'TEAM' || requestedScope === 'TEAM_WORK') {
        effectiveScope = 'TEAM';
      } else if (requestedScope === 'MY_WORK' || requestedScope === 'OWN' || requestedScope === 'ASSIGNED') {
        effectiveScope = 'ASSIGNED';
      }
    }

    let tasks = await this.prisma.task.findMany({
      where,
      include: {
        project: {
          select: { id: true, name: true, key: true, status: true, clientId: true, createdAt: true },
        },
        assignee: {
          include: {
            user: { select: { firstName: true, lastName: true, avatarUrl: true, email: true } },
            department: { select: { name: true } },
            team: { select: { name: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (filter?.scope === 'MY_WORK' && userContext?.membershipId) {
      tasks = tasks.filter((t: any) => {
        const sla = (t.sla as any) || {};
        const assigneeIds: string[] = Array.isArray(sla.assigneeMembershipIds) ? sla.assigneeMembershipIds : [];
        return t.assigneeMembershipId === userContext.membershipId || assigneeIds.includes(userContext.membershipId);
      });
    } else if (
      userContext?.membershipId &&
      !isGlobalAdmin &&
      effectiveScope !== 'GLOBAL' &&
      effectiveScope !== 'ALL'
    ) {
      const myId = userContext.membershipId;
      const workspaceMembers = await this.prisma.membership
        ?.findMany?.({
          where: { workspaceId },
          select: { id: true, teamId: true, departmentId: true, reportsToId: true },
        })
        ?.catch?.(() => []) || [];
      const memberMap = new Map<string, any>();
      for (const m of workspaceMembers) memberMap.set(m.id, m);

      tasks = tasks.filter((t: any) => {
        const sla = (t.sla as any) || {};
        const assigneeIds: string[] = Array.from(
          new Set(
            [
              t.assigneeMembershipId,
              ...(Array.isArray(sla.assigneeMembershipIds) ? sla.assigneeMembershipIds : []),
            ].filter(Boolean),
          ),
        );
        const creatorId = sla.creatorMembershipId || null;
        const isAssignedToMe = assigneeIds.includes(myId);
        const isCreatedByMe =
          creatorId === myId ||
          (Array.isArray(sla.activityLog) &&
            sla.activityLog.some(
              (a: any) =>
                (a?.action === 'CREATED' || a?.action === 'REASSIGNED') && a?.actorId === myId,
            ));

        if (effectiveScope === 'ASSIGNED' || effectiveScope === 'OWN') {
          return isAssignedToMe || isCreatedByMe;
        }

        if (effectiveScope === 'DEPARTMENT') {
          const assigneeInDept = assigneeIds.some((aId) => {
            const mem = memberMap.get(aId) || (t.assigneeMembershipId === aId ? t.assignee : null);
            return !effectiveDepartmentId || Boolean(mem?.departmentId === effectiveDepartmentId);
          });
          const creatorMem = creatorId ? memberMap.get(creatorId) : null;
          const unassignedInMyDept =
            assigneeIds.length === 0 &&
            (!effectiveDepartmentId ||
              Boolean(
                (sla.departmentId === effectiveDepartmentId) ||
                  (creatorMem?.departmentId === effectiveDepartmentId),
              ));
          return (
            isAssignedToMe ||
            isCreatedByMe ||
            !effectiveDepartmentId ||
            Boolean(effectiveDepartmentId && sla.departmentId === effectiveDepartmentId) ||
            assigneeInDept ||
            unassignedInMyDept
          );
        }

        // Strict TEAM scope (default for MANAGER / Team Lead / custom Team-scoped roles):
        // Self, own created tasks, direct reports, tasks assigned to permitted team(s),
        // or department / workspace team tasks when no specific team ID is bound.
        if (isAssignedToMe || isCreatedByMe) return true;
        if (sla.teamId && allowedTeamIds.includes(sla.teamId)) return true;
        if (t.teamId && allowedTeamIds.includes(t.teamId)) return true;

        const matchesTeamOrReport = assigneeIds.some((aId) => {
          const mem = memberMap.get(aId) || (t.assigneeMembershipId === aId ? t.assignee : null);
          return (
            mem?.reportsToId === myId ||
            Boolean(mem?.teamId && allowedTeamIds.includes(mem.teamId)) ||
            (allowedTeamIds.length === 0 && effectiveDepartmentId && mem?.departmentId === effectiveDepartmentId) ||
            (allowedTeamIds.length === 0 && !effectiveDepartmentId)
          );
        });
        if (matchesTeamOrReport) return true;

        if (assigneeIds.length === 0 && creatorId) {
          const creatorMem = memberMap.get(creatorId);
          if (
            creatorMem?.reportsToId === myId ||
            Boolean(creatorMem?.teamId && allowedTeamIds.includes(creatorMem.teamId)) ||
            (allowedTeamIds.length === 0 && effectiveDepartmentId && creatorMem?.departmentId === effectiveDepartmentId) ||
            (allowedTeamIds.length === 0 && !effectiveDepartmentId)
          ) {
            return true;
          }
        }

        return false;
      });
    }

    if (filterOverdue) {
      tasks = tasks.filter((t: any) => isTaskOverdue(t));
    } else if (filterBlocked) {
      tasks = tasks.filter((t: any) => (t.sla as any)?.isBlocked || (t.sla as any)?.dependsOnTaskIds?.length > 0);
    }

    return tasks.map((t) => this.enrichTaskPayload(t));
  }

  async getById(workspaceId: string, id: string) {
    const task = await this.prisma.task.findFirst({
      where: { id, workspaceId },
      include: {
        project: {
          include: { client: true },
        },
        assignee: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true } },
            department: true,
            team: true,
            designation: true,
          },
        },
      },
    });

    if (!task) {
      throw new NotFoundException('Work item not found in workspace');
    }

    // Resolve dependencies details
    const metadata = (task.sla as any) || {};
    const depIds: string[] = metadata.dependsOnTaskIds || [];
    let dependenciesDetails: any[] = [];
    if (depIds.length > 0) {
      dependenciesDetails = await this.prisma.task.findMany({
        where: { id: { in: depIds }, workspaceId },
        select: { id: true, title: true, status: true, priority: true },
      });
    }

    const enriched = this.enrichTaskPayload(task);
    return {
      ...enriched,
      dependenciesDetails,
      isBlocked: dependenciesDetails.some((d) => d.status !== 'COMPLETED'),
    };
  }

  // ---------------------------------------------------------------------------
  // WORK ITEM CREATION & UPDATES (STANDALONE & LINKED)
  // ---------------------------------------------------------------------------

  async create(
    workspaceId: string,
    data: {
      title: string;
      description?: string;
      projectId?: string;
      assigneeMembershipId?: string;
      assigneeMembershipIds?: string[];
      status?: TaskStatus;
      priority?: PriorityLevel;
      dueDate?: Date | string;
      startDate?: Date | string;
      estimatedHours?: number;
      clientId?: string;
      departmentId?: string;
      assetId?: string;
      customFields?: Record<string, any>;
      dependsOnTaskIds?: string[];
      collaboratorIds?: string[];
      reviewRequired?: boolean;
      subtasks?: Array<{ title: string } | string>;
      progressMode?: 'MANUAL' | 'SUBTASK';
      attachments?: any[];
    },
    creatorMembershipId?: string,
  ) {
    if (!data.title || !data.title.trim()) {
      throw new BadRequestException('Work item title is required');
    }

    // Validate project if explicitly linked
    if (data.projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: data.projectId, workspaceId },
      });
      if (!proj) {
        throw new BadRequestException('Linked project not found in this workspace');
      }
    }

    // Validate dependency cycle if initial dependencies provided
    if (data.dependsOnTaskIds && data.dependsOnTaskIds.length > 0) {
      await this.validateDependencyIds(workspaceId, data.dependsOnTaskIds);
    }

    const initialStatus = data.status || TaskStatus.TODO;
    const initialProgress = initialStatus === TaskStatus.COMPLETED ? 100 : initialStatus === TaskStatus.IN_PROGRESS ? 25 : 0;

    const assigneeIds: string[] = Array.isArray(data.assigneeMembershipIds) && data.assigneeMembershipIds.length > 0
      ? data.assigneeMembershipIds.filter(Boolean)
      : data.assigneeMembershipId ? [data.assigneeMembershipId] : [];

    const primaryAssigneeId = assigneeIds.length > 0 ? assigneeIds[0] : null;

    const allCollaboratorIds = Array.from(new Set([
      ...(data.collaboratorIds || []),
      ...assigneeIds,
    ]));

    const initialSubtasks = Array.isArray(data.subtasks)
      ? data.subtasks.map((s: any) => ({
          id: `sub_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          title: typeof s === 'string' ? s.trim() : (s.title || '').trim(),
          isCompleted: false,
          createdAt: new Date().toISOString(),
        })).filter((s) => s.title)
      : [];

    const initialMetadata: any = {
      creatorMembershipId: creatorMembershipId || null,
      startDate: data.startDate ? new Date(data.startDate) : null,
      progress: initialProgress,
      progressMode: data.progressMode || (initialSubtasks.length > 0 ? 'SUBTASK' : 'MANUAL'),
      reviewRequired: Boolean(data.reviewRequired),
      subtasks: initialSubtasks,
      progressUpdates: [],
      clientId: data.clientId || null,
      departmentId: data.departmentId || null,
      assetId: data.assetId || null,
      customFields: data.customFields || {},
      dependsOnTaskIds: data.dependsOnTaskIds || [],
      collaboratorIds: allCollaboratorIds,
      assigneeMembershipIds: assigneeIds,
      comments: [],
      attachments: data.attachments || [],
      activityLog: [
        {
          action: 'CREATED',
          actorId: creatorMembershipId || 'SYSTEM',
          timestamp: new Date(),
          details: 'Work item created',
        },
      ],
      reworkCount: 0,
      isOverdue: false,
      overdueNotifiedAt: null,
    };

    const task = await this.prisma.task.create({
      data: {
        workspaceId,
        title: data.title.trim(),
        description: data.description?.trim() || null,
        projectId: data.projectId || null,
        assigneeMembershipId: primaryAssigneeId,
        status: initialStatus,
        priority: data.priority || PriorityLevel.MEDIUM,
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
        estimatedHours: data.estimatedHours ? Number(data.estimatedHours) : null,
        sla: initialMetadata,
      },
      include: {
        project: true,
        assignee: { include: { user: true } },
      },
    });

    // Notify ONLY assigned target user(s), never self-notifying the creator
    for (const memId of assigneeIds) {
      if (creatorMembershipId && memId === creatorMembershipId) continue;
      await this.sendNotification(
        workspaceId,
        memId,
        'New Work Item Assigned',
        `You have been assigned to: "${task.title}"`,
        `/app/projects?taskId=${task.id}`,
        'TASK_ASSIGNED',
      );
    }

    // Trigger durable workflow evaluation
    await this.evaluateWorkflows(workspaceId, 'ON_CREATE', task);

    return this.enrichTaskPayload(task);
  }

  async update(
    id: string,
    workspaceId: string,
    data: {
      title?: string;
      description?: string;
      status?: TaskStatus;
      priority?: PriorityLevel;
      assigneeMembershipId?: string;
      assigneeMembershipIds?: string[];
      dueDate?: Date | string;
      startDate?: Date | string;
      actualHours?: number;
      estimatedHours?: number;
      progress?: number;
      customFields?: Record<string, any>;
    },
    actorMembershipId?: string,
  ) {
    const existing = await this.prisma.task.findFirst({
      where: { id, workspaceId },
    });

    if (!existing) {
      throw new NotFoundException('Work item not found');
    }

    const currentMetadata = (existing.sla as any) || {};
    const activityLog = currentMetadata.activityLog || [];

    const newAssigneeIds = data.assigneeMembershipIds !== undefined
      ? (Array.isArray(data.assigneeMembershipIds) ? data.assigneeMembershipIds.filter(Boolean) : [])
      : data.assigneeMembershipId !== undefined
      ? (data.assigneeMembershipId ? [data.assigneeMembershipId] : [])
      : undefined;

    const primaryAssigneeId = newAssigneeIds !== undefined
      ? (newAssigneeIds.length > 0 ? newAssigneeIds[0] : null)
      : data.assigneeMembershipId;

    const isStatusChanging = data.status && data.status !== existing.status;
    const isAssigneeChanging = primaryAssigneeId !== undefined && primaryAssigneeId !== existing.assigneeMembershipId;
    const isDueDateChanging = data.dueDate && new Date(data.dueDate).getTime() !== (existing.dueDate ? new Date(existing.dueDate).getTime() : 0);

    // If status moving to COMPLETED, enforce permission-based completion rights & check dependencies
    if (data.status === TaskStatus.COMPLETED) {
      if (actorMembershipId) {
        const canComplete = await this.canActorCompleteTask(workspaceId, actorMembershipId);
        if (!canComplete) {
          throw new ForbiddenException(
            'Access restricted: Only roles with task completion or review permission can complete work items. Please submit the item for review.',
          );
        }
      }
      await this.verifyDependenciesCompleted(workspaceId, id, currentMetadata);
    }

    if (isStatusChanging) {
      activityLog.push({
        action: 'STATUS_CHANGED',
        actorId: actorMembershipId || 'SYSTEM',
        timestamp: new Date(),
        details: `Status changed from ${existing.status} to ${data.status}`,
      });
    }

    if (isAssigneeChanging || (newAssigneeIds !== undefined)) {
      activityLog.push({
        action: 'REASSIGNED',
        actorId: actorMembershipId || 'SYSTEM',
        timestamp: new Date(),
        details: primaryAssigneeId
          ? `Reassigned to membership ${primaryAssigneeId}`
          : `Assignees updated (${newAssigneeIds ? newAssigneeIds.length : 0} member(s) assigned)`,
      });
    }

    if (isDueDateChanging) {
      activityLog.push({
        action: 'DUE_DATE_UPDATED',
        actorId: actorMembershipId || 'SYSTEM',
        timestamp: new Date(),
        details: `Due date changed to ${new Date(data.dueDate!).toLocaleDateString()}`,
      });
    }

    const effectiveDueDate = data.dueDate !== undefined ? data.dueDate : existing.dueDate;
    const isDeadlineActive = effectiveDueDate ? !isTaskDeadlinePassed(effectiveDueDate) : true;

    const updatedMetadata = {
      ...currentMetadata,
      ...(isDeadlineActive ? { overdueNotifiedAt: null, isOverdue: false } : {}),
      ...(newAssigneeIds !== undefined
        ? {
            assigneeMembershipIds: newAssigneeIds,
            collaboratorIds: Array.from(new Set([...(currentMetadata.collaboratorIds || []), ...newAssigneeIds])),
          }
        : {}),
      ...(data.startDate ? { startDate: new Date(data.startDate) } : {}),
      ...(data.progress !== undefined ? { progress: Number(data.progress) } : isStatusChanging && data.status === 'COMPLETED' ? { progress: 100 } : {}),
      ...(data.customFields ? { customFields: { ...currentMetadata.customFields, ...data.customFields } } : {}),
      activityLog,
    };

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        ...(data.title ? { title: data.title.trim() } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.status ? { status: data.status } : {}),
        ...(data.priority ? { priority: data.priority } : {}),
        ...(primaryAssigneeId !== undefined ? { assigneeMembershipId: primaryAssigneeId } : {}),
        ...(data.dueDate ? { dueDate: new Date(data.dueDate) } : {}),
        ...(data.actualHours !== undefined ? { actualHours: Number(data.actualHours) } : {}),
        ...(data.estimatedHours !== undefined ? { estimatedHours: Number(data.estimatedHours) } : {}),
        sla: updatedMetadata,
      },
      include: {
        project: true,
        assignee: { include: { user: true } },
      },
    });

    const prevAssigneeIds: string[] = Array.isArray(currentMetadata.assigneeMembershipIds) && currentMetadata.assigneeMembershipIds.length > 0
      ? currentMetadata.assigneeMembershipIds
      : (existing.assigneeMembershipId ? [existing.assigneeMembershipId] : []);

    const addedAssigneeIds = newAssigneeIds
      ? newAssigneeIds.filter((memId) => !prevAssigneeIds.includes(memId) && memId !== actorMembershipId)
      : (isAssigneeChanging && primaryAssigneeId && primaryAssigneeId !== actorMembershipId ? [primaryAssigneeId] : []);

    for (const memId of addedAssigneeIds) {
      await this.sendNotification(
        workspaceId,
        memId,
        'Work Item Reassigned to You',
        `You are now assigned to: "${updated.title}"`,
        `/app/projects?taskId=${updated.id}`,
        'TASK_ASSIGNED',
      );
    }

    if (isStatusChanging) {
      await this.evaluateWorkflows(workspaceId, 'ON_STATUS_CHANGE', updated);
    }

    return this.enrichTaskPayload(updated);
  }

  // ---------------------------------------------------------------------------
  // LIFECYCLE ACTIONS: REASSIGN, REVIEW, REWORK, COMPLETE, REOPEN, ESCALATE
  // ---------------------------------------------------------------------------

  async reassign(id: string, workspaceId: string, newAssigneeMembershipId: string, actorMembershipId?: string, reason?: string) {
    const assignee = await this.prisma.membership.findFirst({
      where: { id: newAssigneeMembershipId, workspaceId },
      include: { user: true },
    });
    if (!assignee) {
      throw new NotFoundException('Assignee not found in this workspace');
    }

    return this.update(
      id,
      workspaceId,
      { assigneeMembershipId: newAssigneeMembershipId },
      actorMembershipId,
    );
  }

  async submitForReview(id: string, workspaceId: string, reviewerMembershipId?: string, actorMembershipId?: string, notes?: string) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Work item not found');

    const metadata = (task.sla as any) || {};
    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'SUBMITTED_FOR_REVIEW',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: notes || 'Submitted for review & quality check',
    });

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        status: TaskStatus.IN_REVIEW,
        sla: {
          ...metadata,
          progress: 75,
          isOverdue: false,
          reviewerMembershipId: reviewerMembershipId || metadata.reviewerMembershipId || null,
          activityLog,
        },
      },
      include: { project: true, assignee: { include: { user: true } } },
    });

    const effectiveReviewerId = reviewerMembershipId || metadata.reviewerMembershipId || null;

    if (effectiveReviewerId) {
      if (effectiveReviewerId !== actorMembershipId) {
        await this.sendNotification(
          workspaceId,
          effectiveReviewerId,
          'Work Item Ready for Review',
          `"${updated.title}" was submitted for your review.`,
          `/app/projects?taskId=${updated.id}`,
          'TASK_REVIEW',
        );
      }
    } else if (updated.assignee?.reportsToId && updated.assignee.reportsToId !== actorMembershipId) {
      await this.sendNotification(
        workspaceId,
        updated.assignee.reportsToId,
        'Work Item Ready for Review',
        `"${updated.title}" was submitted for review by ${updated.assignee?.user?.firstName || 'team member'}.`,
        `/app/projects?taskId=${updated.id}`,
        'TASK_REVIEW',
      );
    } else {
      const teamId = updated.assignee?.teamId;
      const managersToAlert = await this.findTaskReviewers(workspaceId, teamId);
      for (const m of (managersToAlert || [])) {
        if (m.id === actorMembershipId) continue;
        await this.sendNotification(
          workspaceId,
          m.id,
          'Work Item Ready for Review',
          `"${updated.title}" was submitted for review by ${updated.assignee?.user?.firstName || 'team member'}.`,
          `/app/projects?taskId=${updated.id}`,
          'TASK_REVIEW',
        );
      }
    }

    await this.evaluateWorkflows(workspaceId, 'ON_STATUS_CHANGE', updated);
    return this.enrichTaskPayload(updated);
  }

  async rejectToRework(id: string, workspaceId: string, reason: string, actorMembershipId?: string) {
    if (!reason || !reason.trim()) {
      throw new BadRequestException('A reason/feedback is required when rejecting to rework');
    }

    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Work item not found');

    const metadata = (task.sla as any) || {};
    const activityLog = metadata.activityLog || [];
    const reworkCount = (metadata.reworkCount || 0) + 1;

    activityLog.push({
      action: 'REJECTED_TO_REWORK',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: `Rework Cycle #${reworkCount}: ${reason.trim()}`,
    });

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        status: TaskStatus.IN_PROGRESS,
        sla: {
          ...metadata,
          progress: 35,
          isRework: true,
          reworkCount,
          lastReworkReason: reason.trim(),
          activityLog,
        },
      },
      include: { project: true, assignee: { include: { user: true } } },
    });

    if (updated.assigneeMembershipId) {
      await this.sendNotification(
        workspaceId,
        updated.assigneeMembershipId,
        'Work Item Returned for Rework',
        `"${updated.title}" requires revisions: ${reason.trim()}`,
        `/app/projects?taskId=${updated.id}`,
      );
    }

    await this.evaluateWorkflows(workspaceId, 'ON_REWORK', updated);
    return this.enrichTaskPayload(updated);
  }

  async complete(id: string, workspaceId: string, actorMembershipId?: string, actualHours?: number) {
    if (actorMembershipId) {
      const canComplete = await this.canActorCompleteTask(workspaceId, actorMembershipId);
      if (!canComplete) {
        throw new ForbiddenException(
          'Access restricted: Only roles with task completion or review permission can complete work items. Please submit the item for review.',
        );
      }
    }
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Work item not found');

    const metadata = (task.sla as any) || {};
    await this.verifyDependenciesCompleted(workspaceId, id, metadata);

    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'COMPLETED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: 'Work item successfully marked as COMPLETED',
    });

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        status: TaskStatus.COMPLETED,
        actualHours: actualHours !== undefined ? Number(actualHours) : task.actualHours,
        sla: {
          ...metadata,
          progress: 100,
          isOverdue: false,
          completedAt: new Date(),
          completedByManagerMembershipId: actorMembershipId || null,
          activityLog,
        },
      },
      include: { project: true, assignee: { include: { user: true } } },
    });

    await this.evaluateWorkflows(workspaceId, 'ON_STATUS_CHANGE', updated);
    return this.enrichTaskPayload(updated);
  }

  async reopen(id: string, workspaceId: string, reason?: string, actorMembershipId?: string) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Work item not found');

    const metadata = (task.sla as any) || {};
    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'REOPENED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: reason ? `Reopened: ${reason}` : 'Work item reopened',
    });

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        status: TaskStatus.IN_PROGRESS,
        sla: {
          ...metadata,
          progress: 30,
          activityLog,
        },
      },
      include: { project: true, assignee: { include: { user: true } } },
    });

    return this.enrichTaskPayload(updated);
  }

  async escalate(id: string, workspaceId: string, reason: string, escalateToMembershipId?: string, actorMembershipId?: string) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Work item not found');

    const metadata = (task.sla as any) || {};
    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'ESCALATED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: `Escalation: ${reason}`,
    });

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        priority: PriorityLevel.URGENT,
        sla: {
          ...metadata,
          isEscalated: true,
          escalatedToMembershipId: escalateToMembershipId || null,
          escalationReason: reason,
          escalatedAt: new Date(),
          activityLog,
        },
      },
      include: { project: true, assignee: { include: { user: true } } },
    });

    if (escalateToMembershipId) {
      await this.sendNotification(
        workspaceId,
        escalateToMembershipId,
        'Urgent Escalation: Work Item',
        `"${updated.title}" has been escalated to you: ${reason}`,
        `/app/projects?taskId=${updated.id}`,
      );
    }

    return this.enrichTaskPayload(updated);
  }

  // ---------------------------------------------------------------------------
  // COMMENTS / DISCUSSIONS THREAD
  // ---------------------------------------------------------------------------

  async addComment(id: string, workspaceId: string, authorMembershipId: string, authorName: string, text: string) {
    if (!text || !text.trim()) {
      throw new BadRequestException('Comment text cannot be empty');
    }

    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Work item not found');

    const metadata = (task.sla as any) || {};
    const comments = metadata.comments || [];
    const newComment = {
      id: `comm_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      authorMembershipId,
      authorName,
      text: text.trim(),
      createdAt: new Date(),
    };

    await this.prisma.task.update({
      where: { id },
      data: {
        sla: {
          ...metadata,
          comments: [...comments, newComment],
        },
      },
    });

    return newComment;
  }

  // ---------------------------------------------------------------------------
  // DEPENDENCIES MANAGEMENT & CYCLE DETECTION (DAG VALIDATION)
  // ---------------------------------------------------------------------------

  async setDependencies(id: string, workspaceId: string, dependsOnTaskIds: string[]) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Work item not found');

    // Remove duplicates and self
    const cleanIds = Array.from(new Set(dependsOnTaskIds.filter((depId) => depId !== id)));

    if (cleanIds.length > 0) {
      await this.validateDependencyIds(workspaceId, cleanIds);

      // Run cycle detection for each candidate dependency
      for (const depId of cleanIds) {
        const hasCycle = await this.wouldCreateCycle(workspaceId, id, depId);
        if (hasCycle) {
          throw new BadRequestException(
            `Circular dependency detected: Task cannot depend on "${depId}" as it creates an invalid cycle.`,
          );
        }
      }
    }

    const metadata = (task.sla as any) || {};
    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'DEPENDENCIES_UPDATED',
      actorId: 'SYSTEM',
      timestamp: new Date(),
      details: `Dependencies set to ${cleanIds.length} task(s)`,
    });

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        sla: {
          ...metadata,
          dependsOnTaskIds: cleanIds,
          activityLog,
        },
      },
    });

    return this.getById(workspaceId, id);
  }

  // ---------------------------------------------------------------------------
  // SUBTASKS, PROGRESS & EXTENSIONS
  // ---------------------------------------------------------------------------

  async addSubtask(id: string, workspaceId: string, title: string, actorMembershipId?: string) {
    if (!title || !title.trim()) {
      throw new BadRequestException('Subtask title is required');
    }
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Task not found');

    const metadata = (task.sla as any) || {};
    const subtasks = metadata.subtasks || [];
    const newSub = {
      id: `sub_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      title: title.trim(),
      isCompleted: false,
      createdAt: new Date().toISOString(),
    };
    const updatedSubtasks = [...subtasks, newSub];

    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'SUBTASK_ADDED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: `Added subtask: "${title.trim()}"`,
    });

    let newProgress = metadata.progress;
    if (metadata.progressMode === 'SUBTASK') {
      const completed = updatedSubtasks.filter((s: any) => s.isCompleted).length;
      newProgress = Math.round((completed / updatedSubtasks.length) * 100);
    }

    await this.prisma.task.update({
      where: { id },
      data: {
        sla: {
          ...metadata,
          subtasks: updatedSubtasks,
          progress: newProgress,
          activityLog,
        },
      },
    });

    return this.getById(workspaceId, id);
  }

  async toggleSubtask(id: string, workspaceId: string, subtaskId: string, isCompleted: boolean, actorMembershipId?: string) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Task not found');

    const metadata = (task.sla as any) || {};
    const subtasks = metadata.subtasks || [];
    const updatedSubtasks = subtasks.map((s: any) =>
      s.id === subtaskId ? { ...s, isCompleted: Boolean(isCompleted), completedAt: isCompleted ? new Date().toISOString() : null } : s
    );

    const targetSub = subtasks.find((s: any) => s.id === subtaskId);
    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: isCompleted ? 'SUBTASK_COMPLETED' : 'SUBTASK_REOPENED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: `Subtask "${targetSub?.title || subtaskId}" marked as ${isCompleted ? 'completed' : 'incomplete'}`,
    });

    let newProgress = metadata.progress;
    if (metadata.progressMode === 'SUBTASK' || metadata.subtaskProgressEnabled) {
      const completed = updatedSubtasks.filter((s: any) => s.isCompleted).length;
      newProgress = updatedSubtasks.length > 0 ? Math.round((completed / updatedSubtasks.length) * 100) : 0;
    }

    await this.prisma.task.update({
      where: { id },
      data: {
        sla: {
          ...metadata,
          subtasks: updatedSubtasks,
          progress: newProgress,
          activityLog,
        },
      },
    });

    return this.getById(workspaceId, id);
  }

  async deleteSubtask(id: string, workspaceId: string, subtaskId: string, actorMembershipId?: string) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Task not found');

    const metadata = (task.sla as any) || {};
    const subtasks = metadata.subtasks || [];
    const updatedSubtasks = subtasks.filter((s: any) => s.id !== subtaskId);

    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'SUBTASK_DELETED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: `Deleted subtask ${subtaskId}`,
    });

    let newProgress = metadata.progress;
    if (metadata.progressMode === 'SUBTASK') {
      const completed = updatedSubtasks.filter((s: any) => s.isCompleted).length;
      newProgress = updatedSubtasks.length > 0 ? Math.round((completed / updatedSubtasks.length) * 100) : 0;
    }

    await this.prisma.task.update({
      where: { id },
      data: {
        sla: {
          ...metadata,
          subtasks: updatedSubtasks,
          progress: newProgress,
          activityLog,
        },
      },
    });

    return this.getById(workspaceId, id);
  }

  async updateProgress(id: string, workspaceId: string, progress: number, comment?: string, actorMembershipId?: string, authorName?: string) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Task not found');

    const metadata = (task.sla as any) || {};
    const prevProgress = metadata.progress !== undefined ? metadata.progress : 0;
    const clampedProgress = Math.max(0, Math.min(100, Math.round(Number(progress))));

    const progressUpdates = metadata.progressUpdates || [];
    const updateRecord = {
      id: `prog_${Date.now()}`,
      previousProgress: prevProgress,
      newProgress: clampedProgress,
      updatedBy: authorName || 'Team Member',
      actorMembershipId: actorMembershipId || 'SYSTEM',
      updatedAt: new Date().toISOString(),
      comment: comment ? comment.trim() : null,
    };
    progressUpdates.push(updateRecord);

    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'PROGRESS_UPDATED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: `Progress updated from ${prevProgress}% to ${clampedProgress}%${comment ? `: "${comment.trim()}"` : ''}`,
    });

    let status = task.status;
    if (clampedProgress === 100 && !metadata.reviewRequired) {
      status = TaskStatus.COMPLETED;
    } else if (clampedProgress > 0 && status === TaskStatus.TODO) {
      status = TaskStatus.IN_PROGRESS;
    }

    await this.prisma.task.update({
      where: { id },
      data: {
        status,
        sla: {
          ...metadata,
          progress: clampedProgress,
          progressMode: 'MANUAL',
          progressUpdates,
          activityLog,
        },
      },
    });

    return this.getById(workspaceId, id);
  }

  async requestExtension(id: string, workspaceId: string, proposedDeadline: Date | string, reason: string, actorMembershipId?: string) {
    if (!reason || !reason.trim()) {
      throw new BadRequestException('Reason is required for deadline extension');
    }
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Task not found');

    const metadata = (task.sla as any) || {};
    const extensionRequest = {
      id: `ext_${Date.now()}`,
      proposedDeadline: new Date(proposedDeadline).toISOString(),
      currentDeadline: task.dueDate ? new Date(task.dueDate).toISOString() : null,
      reason: reason.trim(),
      requestedByMembershipId: actorMembershipId || 'SYSTEM',
      requestedAt: new Date().toISOString(),
      status: 'PENDING',
    };

    const activityLog = metadata.activityLog || [];
    activityLog.push({
      action: 'EXTENSION_REQUESTED',
      actorId: actorMembershipId || 'SYSTEM',
      timestamp: new Date(),
      details: `Extension requested to ${new Date(proposedDeadline).toLocaleDateString()}: "${reason.trim()}"`,
    });

    await this.prisma.task.update({
      where: { id },
      data: {
        sla: {
          ...metadata,
          extensionRequest,
          activityLog,
        },
      },
    });

    const managers = await this.findTaskReviewers(workspaceId);
    for (const m of managers) {
      if (m.id === actorMembershipId) continue;
      await this.sendNotification(
        workspaceId,
        m.id,
        'Deadline Extension Request',
        `Extension requested for "${task.title}" to ${new Date(proposedDeadline).toLocaleDateString()}. Reason: ${reason.trim()}`,
        `/app/projects?taskId=${task.id}`,
      );
    }

    return this.getById(workspaceId, id);
  }

  async reviewExtension(id: string, workspaceId: string, action: 'APPROVE' | 'REJECT', feedback?: string, actorMembershipId?: string) {
    const task = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!task) throw new NotFoundException('Task not found');

    const metadata = (task.sla as any) || {};
    const ext = metadata.extensionRequest;
    if (!ext || ext.status !== 'PENDING') {
      throw new BadRequestException('No pending extension request found for this task');
    }

    const activityLog = metadata.activityLog || [];
    let updatedDueDate = task.dueDate;

    if (action === 'APPROVE') {
      const oldDue = task.dueDate ? new Date(task.dueDate).toLocaleDateString() : 'None';
      const newDue = new Date(ext.proposedDeadline);
      updatedDueDate = newDue;

      activityLog.push({
        action: 'EXTENSION_APPROVED',
        actorId: actorMembershipId || 'SYSTEM',
        timestamp: new Date(),
        details: `Extension approved. Deadline updated from ${oldDue} to ${newDue.toLocaleDateString()}.${feedback ? ` Feedback: "${feedback.trim()}"` : ''}`,
      });

      ext.status = 'APPROVED';
      ext.reviewedByMembershipId = actorMembershipId;
      ext.reviewedAt = new Date().toISOString();
      ext.feedback = feedback || null;

      if (task.assigneeMembershipId) {
        await this.sendNotification(
          workspaceId,
          task.assigneeMembershipId,
          'Deadline Extension Approved',
          `Your extension request for "${task.title}" was approved. New deadline: ${newDue.toLocaleDateString()}.`,
          `/app/projects?taskId=${task.id}`,
        );
      }
    } else {
      activityLog.push({
        action: 'EXTENSION_REJECTED',
        actorId: actorMembershipId || 'SYSTEM',
        timestamp: new Date(),
        details: `Extension rejected.${feedback ? ` Reason: "${feedback.trim()}"` : ''}`,
      });

      ext.status = 'REJECTED';
      ext.reviewedByMembershipId = actorMembershipId;
      ext.reviewedAt = new Date().toISOString();
      ext.feedback = feedback || null;

      if (task.assigneeMembershipId) {
        await this.sendNotification(
          workspaceId,
          task.assigneeMembershipId,
          'Deadline Extension Rejected',
          `Your extension request for "${task.title}" was rejected.${feedback ? ` Feedback: "${feedback.trim()}"` : ''}`,
          `/app/projects?taskId=${task.id}`,
        );
      }
    }

    await this.prisma.task.update({
      where: { id },
      data: {
        dueDate: updatedDueDate,
        sla: {
          ...metadata,
          extensionRequest: ext,
          activityLog,
          isOverdue: action === 'APPROVE' && updatedDueDate && !isTaskDeadlinePassed(updatedDueDate) ? false : metadata.isOverdue,
          ...(action === 'APPROVE' && updatedDueDate && !isTaskDeadlinePassed(updatedDueDate) ? { overdueNotifiedAt: null } : {}),
        },
      },
    });

    return this.getById(workspaceId, id);
  }

  async reviewDecision(id: string, workspaceId: string, approved: boolean, feedback?: string, actorMembershipId?: string) {
    if (approved) {
      return this.complete(id, workspaceId, actorMembershipId);
    } else {
      return this.rejectToRework(id, workspaceId, feedback || 'Changes requested during review', actorMembershipId);
    }
  }

  /**
   * BFS/DFS cycle detection: checks if newDependencyId already has a path leading back to taskId
   */
  public async wouldCreateCycle(workspaceId: string, taskId: string, newDependencyId: string): Promise<boolean> {
    if (taskId === newDependencyId) return true;

    const visited = new Set<string>();
    const queue = [newDependencyId];

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (currentId === taskId) return true; // Cycle path found!

      if (!visited.has(currentId)) {
        visited.add(currentId);
        const currentTask = await this.prisma.task.findUnique({
          where: { id: currentId },
          select: { sla: true },
        });

        const currentMetadata = (currentTask?.sla as any) || {};
        const childDeps: string[] = currentMetadata.dependsOnTaskIds || [];
        for (const dep of childDeps) {
          if (!visited.has(dep)) {
            queue.push(dep);
          }
        }
      }
    }

    return false;
  }

  private async validateDependencyIds(workspaceId: string, ids: string[]) {
    const count = await this.prisma.task.count({
      where: { id: { in: ids }, workspaceId },
    });
    if (count !== ids.length) {
      throw new BadRequestException('One or more dependency task IDs do not exist in this workspace');
    }
  }

  private async verifyDependenciesCompleted(workspaceId: string, taskId: string, metadata: any) {
    const depIds: string[] = metadata.dependsOnTaskIds || [];
    if (depIds.length === 0) return;

    const uncompleted = await this.prisma.task.findMany({
      where: {
        id: { in: depIds },
        workspaceId,
        status: { not: TaskStatus.COMPLETED },
      },
      select: { id: true, title: true, status: true },
    });

    if (uncompleted.length > 0) {
      const titles = uncompleted.map((u) => `"${u.title}" (${u.status})`).join(', ');
      throw new BadRequestException(
        `Cannot complete work item: blocking dependencies must be COMPLETED first. Pending: ${titles}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // DURABLE WORKFLOW EXECUTION ENGINE (SAFE EVALUATOR WITH RETRIES & IDEMPOTENCY)
  // ---------------------------------------------------------------------------

  async listWorkflowRules(workspaceId: string): Promise<WorkflowRule[]> {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { settings: true } });
    const settings = (ws?.settings as any) || {};
    return settings.workflowRules || [];
  }

  async createWorkflowRule(workspaceId: string, rule: Omit<WorkflowRule, 'id' | 'createdAt'>): Promise<WorkflowRule> {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { settings: true } });
    const settings = (ws?.settings as any) || {};
    const rules: WorkflowRule[] = settings.workflowRules || [];

    const newRule: WorkflowRule = {
      ...rule,
      id: `wf_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      createdAt: new Date(),
    };

    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        settings: {
          ...settings,
          workflowRules: [newRule, ...rules],
        },
      },
    });

    return newRule;
  }

  async listWorkflowExecutions(workspaceId: string, query?: { status?: string; taskId?: string }): Promise<WorkflowExecution[]> {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { settings: true } });
    const settings = (ws?.settings as any) || {};
    let executions: WorkflowExecution[] = settings.workflowExecutions || [];

    if (query?.status) executions = executions.filter((e) => e.status === query.status);
    if (query?.taskId) executions = executions.filter((e) => e.targetTaskId === query.taskId);

    return executions;
  }

  /**
   * Safely evaluates workflow triggers and rules without arbitrary code execution
   */
  public async evaluateWorkflows(workspaceId: string, trigger: string, task: any) {
    const rules = await this.listWorkflowRules(workspaceId);
    const matchingRules = rules.filter((r) => r.isActive && r.trigger === trigger);

    for (const rule of matchingRules) {
      const isMatch = this.evalConditions(rule.conditions, task);
      if (!isMatch) continue;

      const idempotencyKey = `${rule.id}_${task.id}_${trigger}_${task.status}`;
      await this.executeWorkflowRule(workspaceId, rule, task, idempotencyKey);
    }
  }

  private evalConditions(conditions: WorkflowRule['conditions'], task: any): boolean {
    if (!conditions || conditions.length === 0) return true;

    return conditions.every((cond) => {
      const targetVal = task[cond.field] !== undefined ? task[cond.field] : task.sla?.[cond.field];

      switch (cond.operator) {
        case 'EQUALS':
          return String(targetVal) === String(cond.value);
        case 'NOT_EQUALS':
          return String(targetVal) !== String(cond.value);
        case 'CONTAINS':
          return String(targetVal).toLowerCase().includes(String(cond.value).toLowerCase());
        case 'GREATER_THAN':
          return Number(targetVal) > Number(cond.value);
        case 'IN':
          return Array.isArray(cond.value) && cond.value.includes(targetVal);
        default:
          return false;
      }
    });
  }

  private async executeWorkflowRule(
    workspaceId: string,
    rule: WorkflowRule,
    task: any,
    idempotencyKey: string,
    retryAttempt = 0,
  ): Promise<WorkflowExecution> {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { settings: true } });
    const settings = (ws?.settings as any) || {};
    const executions: WorkflowExecution[] = settings.workflowExecutions || [];

    // Idempotency check: don't re-run successfully executed rule for same event
    const existing = executions.find((e) => e.idempotencyKey === idempotencyKey && e.status === 'SUCCESS');
    if (existing) {
      return existing;
    }

    const executedActions: string[] = [];
    let executionError: string | undefined = undefined;
    let status: 'SUCCESS' | 'FAILED' = 'SUCCESS';

    try {
      for (const action of rule.actions) {
        if (action.type === 'SEND_NOTIFICATION') {
          const recipientId = action.payload.recipientMembershipId || task.assigneeMembershipId;
          if (recipientId) {
            await this.sendNotification(
              workspaceId,
              recipientId,
              action.payload.title || `Workflow Alert: ${rule.name}`,
              action.payload.message || `Automated workflow executed for "${task.title}"`,
              `/app/projects?taskId=${task.id}`,
            );
            executedActions.push(`SEND_NOTIFICATION:${recipientId}`);
          }
        } else if (action.type === 'ASSIGN_USER') {
          if (action.payload.assigneeMembershipId) {
            await this.prisma.task.update({
              where: { id: task.id },
              data: { assigneeMembershipId: action.payload.assigneeMembershipId },
            });
            executedActions.push(`ASSIGN_USER:${action.payload.assigneeMembershipId}`);
          }
        } else if (action.type === 'CREATE_APPROVAL_REQUEST') {
          await this.prisma.approvalRequest.create({
            data: {
              workspaceId,
              entityType: 'TASK',
              entityId: task.id,
              requesterMembershipId: task.assigneeMembershipId || task.sla?.creatorMembershipId || 'SYSTEM',
              comments: `Automated approval triggered by workflow "${rule.name}"`,
              status: ApprovalStatus.PENDING,
            },
          });
          executedActions.push('CREATE_APPROVAL_REQUEST');
        } else if (action.type === 'ESCALATE') {
          await this.prisma.task.update({
            where: { id: task.id },
            data: { priority: PriorityLevel.URGENT },
          });
          executedActions.push('ESCALATE:URGENT');
        }
      }
    } catch (err: any) {
      status = 'FAILED';
      executionError = err.message || 'Workflow action execution failed';
    }

    const executionRecord: WorkflowExecution = {
      id: `exec_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      idempotencyKey,
      workflowRuleId: rule.id,
      workflowRuleName: rule.name,
      targetTaskId: task.id,
      targetTaskTitle: task.title,
      status,
      retryCount: retryAttempt,
      maxRetries: 3,
      executedActions,
      error: executionError,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        settings: {
          ...settings,
          workflowExecutions: [executionRecord, ...executions.slice(0, 99)],
        },
      },
    });

    return executionRecord;
  }

  async retryWorkflowExecution(workspaceId: string, executionId: string) {
    const executions = await this.listWorkflowExecutions(workspaceId);
    const target = executions.find((e) => e.id === executionId);
    if (!target) throw new NotFoundException('Workflow execution record not found');

    const rules = await this.listWorkflowRules(workspaceId);
    const rule = rules.find((r) => r.id === target.workflowRuleId);
    if (!rule) throw new NotFoundException('Original workflow rule no longer exists');

    const task = await this.prisma.task.findUnique({ where: { id: target.targetTaskId } });
    if (!task) throw new NotFoundException('Target task no longer exists');

    return this.executeWorkflowRule(
      workspaceId,
      rule,
      task,
      `${target.idempotencyKey}_retry_${Date.now()}`,
      target.retryCount + 1,
    );
  }

  // ---------------------------------------------------------------------------
  // HELPERS & PAYLOAD ENRICHMENT
  // ---------------------------------------------------------------------------

  private enrichTaskPayload(task: any) {
    const metadata = (task.sla as any) || {};
    const comments = metadata.comments || [];
    const activityLog = metadata.activityLog || [];
    const dependsOnTaskIds = metadata.dependsOnTaskIds || [];
    const reworkCount = metadata.reworkCount || 0;

    const isOverdue = isTaskOverdue(task);

    return {
      ...task,
      creatorMembershipId: metadata.creatorMembershipId || null,
      progress: metadata.progress !== undefined ? metadata.progress : task.status === 'COMPLETED' ? 100 : task.status === 'IN_PROGRESS' ? 25 : 0,
      progressMode: metadata.progressMode || 'MANUAL',
      progressUpdates: metadata.progressUpdates || [],
      subtasks: metadata.subtasks || [],
      reviewRequired: Boolean(metadata.reviewRequired),
      extensionRequest: metadata.extensionRequest || null,
      attachments: metadata.attachments || [],
      startDate: metadata.startDate || null,
      commentsCount: comments.length,
      comments,
      activityLog,
      dependsOnTaskIds,
      reworkCount,
      isRework: !!metadata.isRework,
      isOverdue,
      isBlocked: Boolean(metadata.isBlocked),
      customFields: metadata.customFields || {},
      collaboratorIds: metadata.collaboratorIds || [],
      assigneeMembershipIds: Array.isArray(metadata.assigneeMembershipIds) && metadata.assigneeMembershipIds.length > 0
        ? metadata.assigneeMembershipIds
        : (task.assigneeMembershipId ? [task.assigneeMembershipId] : []),
    };
  }

  /**
   * Scans for tasks whose deadline has ended without completion,
   * and dispatches alert notifications to higher officials (Managers, Admins, Owners, and Direct Reports).
   */
  public async checkOverdueTasks(workspaceId?: string) {
    try {
      if (workspaceId) {
        const nowMs = Date.now();
        const lastRun = this.lastOverdueCheckByWorkspace.get(workspaceId) || 0;
        if (nowMs - lastRun < 5 * 60 * 1000) {
          return;
        }
        this.lastOverdueCheckByWorkspace.set(workspaceId, nowMs);
      }
      const now = new Date();
      const overdueQueryCutoff = new Date(now.getTime() + 48 * 60 * 60 * 1000);
      const where: any = {
        status: { notIn: [TaskStatus.COMPLETED, TaskStatus.CANCELLED, TaskStatus.IN_REVIEW] },
        dueDate: { lt: overdueQueryCutoff },
      };
      if (workspaceId) {
        where.workspaceId = workspaceId;
      }

      const candidateTasks = await this.prisma.task.findMany({
        where,
        include: {
          assignee: {
            include: {
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
          project: { select: { id: true, name: true } },
        },
      });

      const overdueTasks = candidateTasks.filter((task) => isTaskOverdue(task, now));

      for (const task of overdueTasks) {
        const metadata = (task.sla as any) || {};

        if (metadata.overdueNotifiedAt) {
          continue;
        }

        let higherOfficials: Array<{ id: string }> = [];
        if (task.assignee?.reportsToId) {
          higherOfficials = [{ id: task.assignee.reportsToId }];
        } else {
          const teamId = task.assignee?.teamId;
          higherOfficials = await this.findTaskReviewers(task.workspaceId, teamId);
          if (teamId && (!higherOfficials || higherOfficials.length === 0)) {
            higherOfficials = await this.findTaskReviewers(task.workspaceId);
          }
        }

        const assigneeName = task.assignee?.user
          ? `${task.assignee.user.firstName || ''} ${task.assignee.user.lastName || ''}`.trim()
          : 'Unassigned';

        const dueDateFormatted = task.dueDate ? new Date(task.dueDate).toLocaleString() : 'Deadline';

        const activityLog = metadata.activityLog || [];
        activityLog.push({
          action: 'DEADLINE_BREACHED',
          actorId: 'SYSTEM',
          timestamp: now,
          details: `Task missed deadline of ${dueDateFormatted}. Higher officials notified.`,
        });

        for (const official of higherOfficials) {
          if (official.id === task.assigneeMembershipId) continue;

          await this.sendNotification(
            task.workspaceId,
            official.id,
            `🚨 Deadline Missed: ${task.title}`,
            `Work item "${task.title}" assigned to ${assigneeName} missed its deadline (${dueDateFormatted}) without completion. Immediate review required.`,
            `/app/projects?taskId=${task.id}`,
          );
        }

        await this.prisma.task.update({
          where: { id: task.id },
          data: {
            sla: {
              ...metadata,
              overdueNotifiedAt: now,
              isOverdue: true,
              activityLog,
            },
          },
        });
      }
    } catch (err) {
      // Overdue scan errors do not crash caller
    }
  }

  private async canActorCompleteTask(workspaceId: string, actorMembershipId?: string): Promise<boolean> {
    if (!actorMembershipId) return true;
    const actor: any = await this.prisma.membership.findFirst({
      where: { id: actorMembershipId, workspaceId },
      include: {
        role: { include: { permissions: { include: { permission: true } } } },
      },
    });
    if (!actor) return true;
    if (actor.accessRole === 'OWNER' || actor.accessRole === 'ADMIN') {
      return true;
    }
    const baseCodes: string[] = Array.isArray(actor.role?.permissions)
      ? actor.role.permissions.map((rp: any) => rp?.permission?.code || rp?.code).filter(Boolean)
      : [];
    let wsSettings: any = null;
    if ((this.prisma as any).workspace?.findUnique) {
      const ws = await (this.prisma as any).workspace
        .findUnique({ where: { id: workspaceId }, select: { settings: true } })
        .catch(() => null);
      wsSettings = ws?.settings || null;
    }
    const effectivePerms = resolveMemberEffectivePermissions(baseCodes, actorMembershipId, wsSettings);
    if (
      satisfiesPermissionCode(effectivePerms, 'tasks:review') ||
      satisfiesPermissionCode(effectivePerms, 'tasks:complete') ||
      satisfiesPermissionCode(effectivePerms, 'tasks:manage')
    ) {
      return true;
    }
    // LEGACY_ROLE_COMMENTED_OUT: preserve historical behavior only when no custom role permissions are hydrated
    if (!actor.role?.permissions && actor.accessRole === 'MANAGER') {
      return true;
    }
    return false;
  }

  private async findTaskReviewers(workspaceId: string, teamId?: string | null) {
    const members: any[] = await this.prisma.membership.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        ...(teamId ? { teamId } : {}),
      },
      include: {
        role: { include: { permissions: { include: { permission: true } } } },
      },
    });
    const ws = (this.prisma as any).workspace?.findUnique
      ? await (this.prisma as any).workspace
          .findUnique({ where: { id: workspaceId }, select: { settings: true } })
          .catch(() => null)
      : null;
    const wsSettings = ws?.settings || null;
    return (members || []).filter((m: any) => {
      if (m.accessRole === 'OWNER' || m.accessRole === 'ADMIN') return true;
      // LEGACY_ROLE_COMMENTED_OUT: legacy MANAGER reviewer fallback
      if (m.accessRole === 'MANAGER') return true;
      const baseCodes: string[] = Array.isArray(m.role?.permissions)
        ? m.role.permissions.map((rp: any) => rp?.permission?.code || rp?.code).filter(Boolean)
        : [];
      const effectivePerms = resolveMemberEffectivePermissions(baseCodes, m.id, wsSettings);
      return (
        satisfiesPermissionCode(effectivePerms, 'tasks:review') ||
        satisfiesPermissionCode(effectivePerms, 'tasks:assign') ||
        satisfiesPermissionCode(effectivePerms, 'tasks:manage')
      );
    });
  }

  private async sendNotification(
    workspaceId: string,
    recipientMembershipId: string,
    title: string,
    message: string,
    link?: string,
    type?: string,
  ) {
    try {
      await this.prisma.notification.create({
        data: {
          workspaceId,
          recipientMembershipId,
          title,
          message,
          ...(type ? { type } : {}),
          link: link || '/app/projects',
        },
      });
    } catch {
      // Notification errors do not fail core task flow
    }
  }
}
