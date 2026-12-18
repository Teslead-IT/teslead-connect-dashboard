'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, ICellRendererParams, ModuleRegistry, AllCommunityModule } from 'ag-grid-community';
import 'ag-grid-community/styles/ag-grid.css';
import 'ag-grid-community/styles/ag-theme-alpine.css';

ModuleRegistry.registerModules([AllCommunityModule]);

import { List as ListIcon, Search, MoreVertical, ChevronDown, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Loader } from '@/components/ui/Loader';
import { useDebounce } from '@/hooks/use-debounce';
import { useMyTasks, useUpdateTask, useProjectWorkflow, taskKeys } from '@/hooks/use-tasks';
import { useStructuredPhases } from '@/hooks/use-phases';
import { useProjectMembers } from '@/hooks/use-projects';
import { issueKeys } from '@/hooks/use-issues';
import { issueService } from '@/services/issues.service';
import { taskService } from '@/services/tasks.service';
import { TaskViewModal } from '@/components/tasks/TaskViewModal';
import { ExpectedOutputModal } from '@/components/tasks/ExpectedOutputModal';
import { CreateTaskModal } from '@/components/ui/CreateTaskModal';
import { useToast } from '@/components/ui/Toast';
import { useQueryClient, useQueries } from '@tanstack/react-query';
import { cn, getTaskStatusHexColor } from '@/lib/utils';
import type { MyTask, MyTaskTag } from '@/types/task';
import type { Issue } from '@/types/issue';

function isReadyForTestingStatus(statusName?: string | null): boolean {
    const name = (statusName || '').trim().toLowerCase();
    return name.includes('ready for testing') || name === 'ready for test';
}

function buildIssueCountsByTaskId(issues: Issue[]): Map<string, { total: number; readyForTest: number }> {
    const map = new Map<string, { total: number; readyForTest: number }>();
    for (const issue of issues) {
        const linkedId = issue.taskId || issue.linkedTask?.id;
        if (!linkedId) continue;
        const current = map.get(linkedId) || { total: 0, readyForTest: 0 };
        current.total += 1;
        if (isReadyForTestingStatus(issue.status?.name)) {
            current.readyForTest += 1;
        }
        map.set(linkedId, current);
    }
    return map;
}

// Priority labels (1=highest, 5=lowest)
const PRIORITY_LABELS: Record<number, { label: string; color: string }> = {
    1: { label: 'Urgent', color: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60' },
    2: { label: 'High', color: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60' },
    3: { label: 'Medium', color: 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60' },
    4: { label: 'Low', color: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700' },
    5: { label: 'Lowest', color: 'bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-400 border-gray-200 dark:border-slate-700' },
};

function StatusDropdown({
    taskId,
    projectId,
    currentStatus,
    taskTitle,
    currentExpectedOutput,
}: {
    taskId: string;
    projectId: string;
    currentStatus: any;
    taskTitle?: string;
    currentExpectedOutput?: string | null;
}) {
    const { data: workflow = [] } = useProjectWorkflow(projectId);
    const updateTaskMutation = useUpdateTask(projectId);
    const toast = useToast();

    // Local state for immediate feedback
    const [localStatusId, setLocalStatusId] = useState(currentStatus.id);
    const [pendingStatusId, setPendingStatusId] = useState<string | null>(null);
    const [isOutputModalOpen, setIsOutputModalOpen] = useState(false);

    // Sync local state with prop when it changes from server
    useEffect(() => {
        setLocalStatusId(currentStatus.id);
    }, [currentStatus.id]);

    const allStatuses = useMemo(() =>
        workflow.flatMap((stage: any) => (stage.statuses || []).map((st: any) => ({ ...st, stageName: stage.name })))
        , [workflow]);

    const selectedStatus = useMemo(() => {
        if (localStatusId === currentStatus.id) return currentStatus;
        return allStatuses.find(s => s.id === localStatusId) || currentStatus;
    }, [localStatusId, currentStatus, allStatuses]);

    const performStatusUpdate = async (newStatusId: string, expectedOutput?: string) => {
        setLocalStatusId(newStatusId);
        const tid = toast.loading('Updating status...');
        try {
            const data: any = { statusId: newStatusId };
            if (expectedOutput !== undefined) {
                data.expectedOutput = expectedOutput;
            }
            await updateTaskMutation.mutateAsync({ taskId, data });
            toast.success('Status updated', undefined, { id: tid });
        } catch (error) {
            setLocalStatusId(currentStatus.id);
            toast.error('Failed to update status', undefined, { id: tid });
        }
    };

    const handleStatusChange = async (newStatusId: string) => {
        if (newStatusId === localStatusId) return;

        const targetStatus = allStatuses.find((s: any) => s.id === newStatusId);
        const name = (targetStatus?.name || '').toLowerCase();

        if (name.includes('ready for testing') || name === 'ready for testing') {
            setPendingStatusId(newStatusId);
            setIsOutputModalOpen(true);
            return;
        }

        await performStatusUpdate(newStatusId);
    };

    const color = getTaskStatusHexColor(selectedStatus?.name, selectedStatus?.color);

    return (
        <div className="h-full w-full flex items-center relative group" onClick={(e) => e.stopPropagation()}>
            <select
                value={localStatusId}
                onChange={(e) => handleStatusChange(e.target.value)}
                className={cn(
                    "w-full h-full px-2 py-0 text-[10px] font-bold tracking-wide uppercase text-center border-0 appearance-none cursor-pointer outline-none transition-all",
                    "hover:brightness-95 focus:ring-inset focus:ring-1 focus:ring-gray-200"
                )}
                style={{
                    backgroundColor: `${color}20`,
                    color: color,
                    textAlignLast: 'center'
                }}
            >
                {allStatuses.length > 0 ? (
                    allStatuses.map((st: any) => (
                        <option key={st.id} value={st.id} className="text-gray-900 bg-white font-medium uppercase text-left">
                            {st.name}
                        </option>
                    ))
                ) : (
                    <option value={currentStatus.id} className="uppercase text-left">{currentStatus.name}</option>
                )}
            </select>
            <div className="absolute right-3 pointer-events-none opacity-80">
                <ChevronDown className="w-3 h-3" style={{ color }} />
            </div>

            {isOutputModalOpen && pendingStatusId && (() => {
                const targetSt = allStatuses.find((s: any) => s.id === pendingStatusId);
                return (
                    <ExpectedOutputModal
                        isOpen={isOutputModalOpen}
                        onClose={() => {
                            setIsOutputModalOpen(false);
                            setPendingStatusId(null);
                        }}
                        onConfirm={async (expOutput) => {
                            await performStatusUpdate(pendingStatusId, expOutput);
                            setIsOutputModalOpen(false);
                            setPendingStatusId(null);
                        }}
                        taskTitle={taskTitle}
                        initialValue={currentExpectedOutput || ''}
                        statusName={targetSt?.name || 'Ready for testing'}
                        statusColor={targetSt?.color || color}
                    />
                );
            })()}
        </div>
    );
}

function TaskModalWrapper({
    isOpen,
    onClose,
    projectId,
    taskId,
    onTaskUpdated,
    onTaskDeleted,
}: {
    isOpen: boolean;
    onClose: () => void;
    projectId: string;
    taskId: string;
    onTaskUpdated: () => void;
    onTaskDeleted: () => void;
}) {
    const { data: phases = [] } = useStructuredPhases(projectId);
    const { data: workflow = [] } = useProjectWorkflow(projectId);
    const { data: members = [] } = useProjectMembers(projectId);

    return (
        <TaskViewModal
            isOpen={isOpen}
            onClose={onClose}
            projectId={projectId}
            phases={phases}
            selectedTaskId={taskId}
            workflow={workflow}
            members={members}
            onUpdateTask={async (tId, data) => {
                await taskService.updateTask(tId, data);
            }}
            onDeleteTask={async (tId) => {
                await taskService.deleteTask(tId);
            }}
            onTaskUpdated={onTaskUpdated}
            onTaskDeleted={onTaskDeleted}
        />
    );
}

export default function TasksPage() {
    const router = useRouter();
    const toast = useToast();
    const searchParams = useSearchParams();

    const pageParam = parseInt(searchParams.get('page') || '1');
    const limitParam = parseInt(searchParams.get('limit') || '20');
    const urlSearch = searchParams.get('q') || searchParams.get('search') || '';

    const [page, setPage] = useState(pageParam);
    const [limit, setLimit] = useState(limitParam);
    const [searchQuery, setSearchQuery] = useState(urlSearch);
    const debouncedSearch = useDebounce(searchQuery, 300);

    const queryClient = useQueryClient();
    const [isCreateTaskModalOpen, setIsCreateTaskModalOpen] = useState(false);
    const [taskModalState, setTaskModalState] = useState<{
        isOpen: boolean;
        taskId: string | null;
        projectId: string | null;
    }>({
        isOpen: false,
        taskId: null,
        projectId: null,
    });

    // Sync state if URL query params change externally
    useEffect(() => {
        setPage(pageParam);
    }, [pageParam]);

    useEffect(() => {
        setLimit(limitParam);
    }, [limitParam]);

    useEffect(() => {
        setSearchQuery(urlSearch);
    }, [urlSearch]);

    // Push debounced search query to URL params & reset page to 1
    useEffect(() => {
        if (debouncedSearch !== urlSearch) {
            const params = new URLSearchParams(searchParams.toString());
            params.set('page', '1');
            setPage(1);
            if (debouncedSearch) {
                params.set('q', debouncedSearch);
            } else {
                params.delete('q');
                params.delete('search');
            }
            router.push(`/projects/tasks?${params.toString()}`);
        }
    }, [debouncedSearch, urlSearch, searchParams, router]);

    const { data: tasksData, isLoading, error, refetch } = useMyTasks({ page, limit, search: debouncedSearch });
    const tasks = tasksData?.data || [];
    const meta = tasksData?.meta;

    const uniqueProjectIds = useMemo(
        () => [...new Set(tasks.map((t) => t.projectId).filter(Boolean))],
        [tasks]
    );

    const projectIssueQueries = useQueries({
        queries: uniqueProjectIds.map((projectId) => ({
            queryKey: issueKeys.all(projectId),
            queryFn: () => issueService.getProjectIssues(projectId),
            enabled: !!projectId,
        })),
    });

    const issueCountsByTaskId = useMemo(() => {
        const allIssues = projectIssueQueries.flatMap((q) => q.data || []);
        return buildIssueCountsByTaskId(allIssues);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- depend on resolved issue payloads, not query object identity
    }, [projectIssueQueries.map((q) => q.dataUpdatedAt).join(',')]);

    const tasksWithIssueCounts = useMemo(
        () =>
            tasks.map((task) => {
                const counts = issueCountsByTaskId.get(task.id);
                return {
                    ...task,
                    totalIssues: counts?.total ?? 0,
                    readyForTestIssues: counts?.readyForTest ?? 0,
                };
            }),
        [tasks, issueCountsByTaskId]
    );

    const hasNextPage = meta ? meta.page < meta.totalPages : false;

    const handlePageChange = (newPage: number) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('page', newPage.toString());
        if (limit !== 20) params.set('limit', limit.toString());
        if (debouncedSearch) params.set('q', debouncedSearch);
        setPage(newPage);
        router.push(`/projects/tasks?${params.toString()}`);
    };

    const handleLimitChange = (newLimit: number) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('page', '1');
        params.set('limit', newLimit.toString());
        if (debouncedSearch) params.set('q', debouncedSearch);
        setLimit(newLimit);
        setPage(1);
        router.push(`/projects/tasks?${params.toString()}`);
    };

    // Cell Renderers
    const TaskNameRenderer = (props: ICellRendererParams) => {
        const { title, projectName, projectColor, projectId, id, status } = props.data as MyTask;
        const initial = title?.charAt(0) || 'T';
        const fullTooltip = `${title}${projectName ? ` - ${projectName}` : ''}${status?.name ? ` - ${status.name}` : ''}`;

        const handleTaskClick = (e: React.MouseEvent) => {
            e.stopPropagation();
            setTaskModalState({
                isOpen: true,
                taskId: id,
                projectId: projectId,
            });
        };

        const handleProjectClick = (e: React.MouseEvent) => {
            e.stopPropagation();
            router.push(`/projects/${projectId}`);
        };

        return (
            <div
                className="flex items-center gap-3 group cursor-pointer w-full overflow-hidden"
                onClick={handleTaskClick}
                title={fullTooltip}
            >
                <div
                    className="w-8 h-8 rounded-md shadow-sm flex items-center justify-center text-white font-bold text-xs flex-shrink-0 transition-transform group-hover:scale-105"
                    style={{
                        backgroundColor: projectColor || 'var(--primary)',
                        background: projectColor ? `linear-gradient(135deg, ${projectColor}, ${projectColor}dd)` : 'var(--primary)',
                    }}
                >
                    {initial}
                </div>
                <div className="min-w-0 flex flex-col justify-center flex-1">
                    <div className="flex items-center gap-1.5 w-full">
                        <span
                            className="font-semibold text-gray-900 group-hover:text-blue-600 transition-colors truncate text-xs block"
                            title={fullTooltip}
                        >
                            {title}
                        </span>
                        <span
                            onClick={handleProjectClick}
                            className="flex-shrink-0 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-tight border bg-gray-50 text-gray-500 border-gray-100 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-200 transition-colors cursor-pointer"
                            title={`Go to project: ${projectName}`}
                        >
                            {projectName}
                        </span>
                    </div>
                </div>
            </div>
        );
    };

    const ProjectRenderer = (props: ICellRendererParams) => {
        const { projectName, projectColor, projectId } = props.data as MyTask;
        const initial = projectName?.charAt(0) || 'P';

        return (
            <div
                className="flex items-center gap-2 cursor-pointer group"
                onClick={(e) => {
                    e.stopPropagation();
                    router.push(`/projects/${projectId}`);
                }}
            >
                <div
                    className="w-7 h-7 rounded-md flex items-center justify-center text-white font-bold text-[10px] flex-shrink-0 transition-transform group-hover:scale-105"
                    style={{
                        backgroundColor: projectColor || '#091590',
                        background: projectColor ? `linear-gradient(135deg, ${projectColor}, ${projectColor}dd)` : undefined,
                    }}
                >
                    {initial}
                </div>
                <span className="font-medium text-gray-700 group-hover:text-blue-600 truncate text-xs transition-colors">
                    {projectName}
                </span>
            </div>
        );
    };

    const TagsRenderer = (props: ICellRendererParams) => {
        const tags = (props.value || []) as MyTaskTag[];

        if (tags.length === 0) {
            return <div className="h-full flex items-center text-[10px] text-gray-400 italic">No tags</div>;
        }

        return (
            <div className="h-full flex items-center gap-1 flex-wrap content-center">
                {tags.slice(0, 2).map((tag) => (
                    <span
                        key={tag.id}
                        className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border border-transparent shadow-sm"
                        style={{
                            backgroundColor: tag.color + '15',
                            color: tag.color,
                            borderColor: tag.color + '30',
                        }}
                    >
                        {tag.name}
                    </span>
                ))}
                {tags.length > 2 && (
                    <span className="text-[10px] items-center flex justify-center w-5 h-5 rounded-full bg-gray-100 text-gray-500 font-medium">
                        +{tags.length - 2}
                    </span>
                )}
            </div>
        );
    };

    const StatusRenderer = (props: ICellRendererParams) => {
        const { id: taskId, status, projectId, title, expectedOutput } = props.data as MyTask;
        if (!status) return null;
        return (
            <StatusDropdown
                taskId={taskId}
                projectId={projectId}
                currentStatus={status}
                taskTitle={title}
                currentExpectedOutput={expectedOutput}
            />
        );
    };

    const ExpectedOutputRenderer = (props: ICellRendererParams) => {
        const value = props.value as string | undefined | null;
        if (!value) return <div className="h-full flex items-center text-gray-400 italic text-[11px]">-</div>;

        return (
            <div className="h-full flex items-center truncate text-xs text-gray-700 font-medium" title={value}>
                {value}
            </div>
        );
    };

    const IssueCountRenderer = (props: ICellRendererParams) => {
        const count = (props.value as number | undefined) ?? 0;
        const isReady = props.colDef?.field === 'readyForTestIssues';
        const accentClass = isReady
            ? 'bg-amber-50 text-amber-700 border-amber-100'
            : 'bg-rose-50 text-rose-700 border-rose-100';
        const title = isReady
            ? `${count} issue${count === 1 ? '' : 's'} ready for testing`
            : `${count} total issue${count === 1 ? '' : 's'} linked to this task`;

        return (
            <div className="h-full flex items-center" title={title}>
                <span
                    className={cn(
                        'inline-flex items-center justify-center min-w-[1.5rem] h-6 px-2 rounded-md text-[11px] font-bold tabular-nums border',
                        count > 0 ? accentClass : 'bg-gray-50 text-gray-400 border-gray-100'
                    )}
                >
                    {count}
                </span>
            </div>
        );
    };

    const PriorityRenderer = (props: ICellRendererParams) => {
        const priority = props.value ?? 3;
        const config = PRIORITY_LABELS[priority] || PRIORITY_LABELS[3];

        return (
            <div className="h-full w-full flex items-center">
                <span className={`flex items-center justify-center w-full h-full px-2 text-[10px] font-bold tracking-wide border-0 ${config.color}`}>
                    {config.label}
                </span>
            </div>
        );
    };

    const AssigneesRenderer = (props: ICellRendererParams) => {
        const assignees = props.data?.assignees || [];

        if (assignees.length === 0) {
            return <div className="h-full flex items-center text-[10px] text-gray-400 italic">Unassigned</div>;
        }

        return (
            <div className="h-full flex items-center gap-1">
                {assignees.slice(0, 3).map((a: any) => (
                    <div
                        key={a.id}
                        className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold text-white flex-shrink-0 bg-[#091590] overflow-hidden"
                        title={a.name}
                    >
                        {a.avatarUrl ? (
                            <img src={a.avatarUrl} alt={a.name} className="w-full h-full object-cover" />
                        ) : (
                            a.name?.charAt(0) || '?'
                        )}
                    </div>
                ))}
                {assignees.length > 3 && (
                    <span className="text-[10px] text-gray-500 font-medium">+{assignees.length - 3}</span>
                )}
            </div>
        );
    };

    const TestersRenderer = (props: ICellRendererParams) => {
        const testers = props.data?.testers || [];

        if (testers.length === 0) {
            return <div className="h-full flex items-center text-[10px] text-gray-400 italic">No testers</div>;
        }

        return (
            <div className="h-full flex items-center gap-1">
                {testers.slice(0, 3).map((t: any) => (
                    <div
                        key={t.id}
                        className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold text-white flex-shrink-0 bg-indigo-600 overflow-hidden"
                        title={t.name}
                    >
                        {t.avatarUrl ? (
                            <img src={t.avatarUrl} alt={t.name} className="w-full h-full object-cover" />
                        ) : (
                            t.name?.charAt(0) || '?'
                        )}
                    </div>
                ))}
                {testers.length > 3 && (
                    <span className="text-[10px] text-gray-500 font-medium">+{testers.length - 3}</span>
                )}
            </div>
        );
    };

    const DateRenderer = (props: ICellRendererParams) => {
        const date = props.value;
        if (!date) return <div className="h-full flex items-center text-gray-300">-</div>;

        const targetDate = new Date(date);
        const formatted = targetDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        targetDate.setHours(0, 0, 0, 0);
        const diffDays = Math.ceil((targetDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        const isPast = diffDays < 0;
        const isNearDue = diffDays >= 0 && diffDays <= 5;

        return (
            <div className="h-full flex items-center gap-2">
                <span
                    className={`text-[11px] font-medium ${props.colDef?.field === 'dueDate' && (isPast || isNearDue) ? 'text-red-500 font-bold' : 'text-gray-600'}`}
                >
                    {formatted}
                    {props.colDef?.field === 'dueDate' && isNearDue && (
                        <span className="text-[10px] ml-1 opacity-90">({diffDays} days)</span>
                    )}
                </span>
            </div>
        );
    };

    const DateTimeRenderer = (props: ICellRendererParams) => {
        const date = props.value;
        if (!date) return <div className="h-full flex items-center text-gray-300">-</div>;

        const targetDate = new Date(date);
        if (Number.isNaN(targetDate.getTime())) {
            return <div className="h-full flex items-center text-gray-300">-</div>;
        }

        const formatted = targetDate.toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });

        return (
            <div className="h-full flex items-center">
                <span className="text-[11px] font-medium text-gray-600" title={formatted}>
                    {formatted}
                </span>
            </div>
        );
    };

    const columnDefs: ColDef[] = useMemo(
        () => [
            {
                headerName: 'S.No',
                valueGetter: 'node.rowIndex + 1',
                width: 70,
                pinned: 'left',
                cellClass: 'text-gray-500 font-medium text-[11px] flex items-center justify-center',
                suppressMenu: true,
            },
            {
                field: 'title',
                headerName: 'TASK',
                flex: 2,
                minWidth: 260,
                pinned: 'left',
                cellRenderer: TaskNameRenderer,
                cellStyle: { cursor: 'pointer' },
            },
            {
                field: 'projectName',
                headerName: 'PROJECT NAME',
                width: 160,
                cellRenderer: ProjectRenderer,
                cellStyle: { cursor: 'pointer' },
                onCellClicked: (params) => {
                    if (params.data?.projectId) {
                        router.push(`/projects/${params.data.projectId}`);
                    }
                },
            },
            {
                field: 'tags',
                headerName: 'TAGS',
                flex: 1,
                minWidth: 140,
                cellRenderer: TagsRenderer,
                sortable: false,
            },
            {
                field: 'status',
                headerName: 'STATUS',
                width: 140,
                valueGetter: (params) => params.data?.status?.name,
                cellRenderer: StatusRenderer,
            },
            {
                field: 'expectedOutput',
                headerName: 'EXPECTED OUTPUT',
                flex: 1.5,
                minWidth: 180,
                cellRenderer: ExpectedOutputRenderer,
            },
            {
                field: 'totalIssues',
                headerName: 'TOTAL ISSUES',
                width: 120,
                cellRenderer: IssueCountRenderer,
                sortable: true,
            },
            {
                field: 'readyForTestIssues',
                headerName: 'ISSUES IN READY FOR TEST',
                width: 190,
                cellRenderer: IssueCountRenderer,
                sortable: true,
            },
            {
                field: 'priority',
                headerName: 'PRIORITY',
                width: 110,
                cellRenderer: PriorityRenderer,
            },
            {
                field: 'assignees',
                headerName: 'ASSIGNEES',
                width: 120,
                cellRenderer: AssigneesRenderer,
                sortable: false,
            },
            {
                field: 'testers',
                headerName: 'TESTED BY',
                width: 120,
                cellRenderer: TestersRenderer,
                sortable: false,
            },
            {
                field: 'startDateTime',
                headerName: 'START',
                width: 160,
                cellRenderer: DateTimeRenderer,
            },
            {
                field: 'dueDate',
                headerName: 'DUE',
                width: 120,
                cellRenderer: DateRenderer,
            },
            {
                field: 'completedAt',
                headerName: 'COMPLETED AT',
                width: 130,
                cellRenderer: DateRenderer,
            },
            {
                field: 'createdAt',
                headerName: 'CREATED',
                width: 120,
                cellRenderer: DateRenderer,
            },
        ],
        [router]
    );

    const defaultColDef = useMemo(
        () => ({
            sortable: true,
            filter: true,
            resizable: true,
            headerClass: 'bg-gray-50 text-[11px] font-semibold text-gray-500 uppercase tracking-wider',
        }),
        []
    );

    const handleRetry = () => refetch();

    return (
        <div className="h-full flex flex-col bg-white dark:bg-slate-950">
            <div className="border-b border-gray-100 dark:border-slate-800 py-3 px-6 flex-shrink-0">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center justify-between w-full sm:w-auto gap-3 min-w-[140px]">
                        <div className="flex items-center gap-3">
                            <button
                                onClick={() => router.push('/projects')}
                                className="p-1 -ml-1 rounded hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-100 transition-colors"
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                </svg>
                            </button>
                            <h1 className="text-xl font-bold text-gray-900 dark:text-slate-100 tracking-tight">Tasks(Assigned to me)</h1>
                            <span className="bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 px-2 py-0.5 rounded-full text-[10px] font-semibold border border-gray-200 dark:border-slate-700">
                                {meta?.total ?? tasks.length}
                            </span>
                        </div>
                    </div>

                    <div className="flex items-center gap-3 w-full sm:w-auto sm:flex-1 justify-between sm:justify-end">
                        <div className="relative flex-1 sm:flex-initial sm:max-w-xs w-full lg:max-w-sm group transition-all">
                            <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                <Search className="w-3.5 h-3.5 text-gray-400 dark:text-slate-500 group-focus-within:text-[var(--primary)] transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder="Search..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="block w-full pl-8 pr-3 py-1.5 border border-gray-200 dark:border-slate-700 rounded-md leading-5 bg-gray-50 dark:bg-slate-900 text-gray-900 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-[var(--primary)] focus:border-[var(--primary)] transition-all text-xs"
                            />
                        </div>

                        <button
                            type="button"
                            onClick={() => setIsCreateTaskModalOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 rounded-md shadow-xs transition-colors shrink-0 cursor-pointer"
                        >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Task</span>
                        </button>
                    </div>
                </div>
            </div>

            <div className="flex-1 overflow-hidden p-0 bg-white dark:bg-slate-950">
                {isLoading ? (
                    <div className="flex flex-col items-center justify-center h-full space-y-4">
                        <Loader />
                    </div>
                ) : error ? (
                    <div className="flex flex-col items-center justify-center h-full max-w-md mx-auto text-center space-y-4">
                        <div className="w-12 h-12 bg-red-50 dark:bg-red-950/40 rounded-full flex items-center justify-center mb-2">
                            <MoreVertical className="w-6 h-6 text-red-500" />
                        </div>
                        <h3 className="text-md font-semibold text-gray-900 dark:text-slate-100">Error loading tasks</h3>
                        <p className="text-xs text-gray-500 dark:text-slate-400">{(error as Error)?.message || 'Unknown error'}</p>
                        <Button variant="primary" size="sm" onClick={handleRetry} className="mt-2">
                            Retry
                        </Button>
                    </div>
                ) : (
                    <div className="h-full flex flex-col">
                        <div className="flex-1 overflow-hidden ag-theme-alpine custom-ag-grid border-0 w-full pl-0">
                            <style jsx global>{`
                                .custom-ag-grid .ag-root-wrapper {
                                    border: 1px solid #e2e8f0 !important;
                                    border-radius: 8px !important;
                                    background-color: white;
                                    box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1);
                                }
                                .custom-ag-grid .ag-header {
                                    background-color: #f1f5f9 !important;
                                    border-bottom: 1px solid #cbd5e1 !important;
                                    min-height: 30px !important;
                                }
                                .custom-ag-grid .ag-header-row {
                                    height: 30px !important;
                                }
                                .custom-ag-grid .ag-header-cell {
                                    padding-left: 4px;
                                    padding-right: 4px;
                                }
                                .custom-ag-grid .ag-header-cell-label {
                                    font-weight: 700;
                                    color: #334155 !important;
                                    font-size: 11px;
                                    letter-spacing: 0.05em;
                                    text-transform: uppercase;
                                }
                                .custom-ag-grid .ag-row {
                                    border-bottom: 1px solid #f1f5f9;
                                    background-color: #ffffff;
                                }
                                .custom-ag-grid .ag-cell {
                                    padding-left: 8px;
                                    padding-right: 8px;
                                    display: flex;
                                    align-items: center;
                                    color: #0f172a;
                                    font-size: 12px;
                                    font-weight: 500;
                                }
                                .custom-ag-grid .ag-cell[col-id='status'],
                                .custom-ag-grid .ag-cell[col-id='priority'] {
                                    padding: 0 !important;
                                }
                                .custom-ag-grid .ag-row:hover {
                                    background-color: #f8fafc !important;
                                }
                                .custom-ag-grid .ag-row-selected {
                                    background-color: #eff6ff !important;
                                }
                                .custom-ag-grid .ag-paging-panel {
                                    z-index: 0 !important;
                                    border-top: 1px solid #cbd5e1 !important;
                                }

                                /* Dark mode overrides */
                                .dark .custom-ag-grid .ag-root-wrapper {
                                    border: 1px solid #334155 !important;
                                    background-color: #0f172a !important;
                                    box-shadow: none !important;
                                }
                                .dark .custom-ag-grid .ag-header {
                                    background-color: #1e293b !important;
                                    border-bottom: 1px solid #334155 !important;
                                }
                                .dark .custom-ag-grid .ag-header-cell-label {
                                    color: #94a3b8 !important;
                                }
                                .dark .custom-ag-grid .ag-row {
                                    border-bottom: 1px solid #1e293b !important;
                                    background-color: #0f172a !important;
                                }
                                .dark .custom-ag-grid .ag-cell {
                                    color: #f8fafc !important;
                                }
                                .dark .custom-ag-grid .ag-row:hover {
                                    background-color: #1e293b !important;
                                }
                                .dark .custom-ag-grid .ag-row-selected {
                                    background-color: #1e293b !important;
                                }
                                .dark .custom-ag-grid .ag-paging-panel {
                                    background-color: #0f172a !important;
                                    border-top: 1px solid #334155 !important;
                                    color: #94a3b8 !important;
                                }
                            `}</style>
                            <AgGridReact
                                theme="legacy"
                                rowData={tasksWithIssueCounts}
                                columnDefs={columnDefs}
                                defaultColDef={defaultColDef}
                                getRowId={(params) => params.data.id}
                                rowHeight={32}
                                headerHeight={30}
                                pagination={true}
                                paginationPageSize={limit}
                                suppressPaginationPanel={true}
                                animateRows={true}
                                suppressLoadingOverlay={true}
                            />
                        </div>

                        {/* Custom Pagination Controls */}
                        <div className="flex items-center justify-between border-t border-gray-200 px-4 py-3 sm:px-6 bg-white shrink-0">
                            <div className="flex flex-1 justify-between sm:hidden">
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => handlePageChange(Math.max(1, page - 1))}
                                    disabled={page === 1}
                                >
                                    Previous
                                </Button>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => handlePageChange(page + 1)}
                                    disabled={!hasNextPage}
                                >
                                    Next
                                </Button>
                            </div>
                            <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
                                <div>
                                    <p className="text-xs text-gray-700">
                                        Showing{' '}
                                        <span className="font-medium">
                                            {tasks.length > 0 ? (page - 1) * limit + 1 : 0}
                                        </span>{' '}
                                        to{' '}
                                        <span className="font-medium">
                                            {Math.min(page * limit, meta?.total || 0)}
                                        </span>{' '}
                                        of <span className="font-medium">{meta?.total || 0}</span> results
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <select
                                        className="text-xs border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500 mr-4"
                                        value={limit}
                                        onChange={(e) => handleLimitChange(Number(e.target.value))}
                                    >
                                        <option value={20}>20 / page</option>
                                        <option value={50}>50 / page</option>
                                        <option value={100}>100 / page</option>
                                    </select>
                                    <nav className="isolate inline-flex -space-x-px rounded-md shadow-sm" aria-label="Pagination">
                                        <button
                                            onClick={() => handlePageChange(1)}
                                            disabled={page === 1}
                                            className="relative inline-flex items-center rounded-l-md px-2 py-2 text-gray-400 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            <span className="sr-only">First</span>
                                            <span aria-hidden="true">&laquo;</span>
                                        </button>
                                        <button
                                            onClick={() => handlePageChange(Math.max(1, page - 1))}
                                            disabled={page === 1}
                                            className="relative inline-flex items-center px-2 py-2 text-gray-400 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            <span className="sr-only">Previous</span>
                                            <span aria-hidden="true">&lsaquo;</span>
                                        </button>
                                        <button className="relative inline-flex items-center px-4 py-2 text-xs font-semibold text-gray-900 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-20 focus:outline-offset-0">
                                            {page}
                                        </button>
                                        <button
                                            onClick={() => handlePageChange(page + 1)}
                                            disabled={!hasNextPage}
                                            className="relative inline-flex items-center px-2 py-2 text-gray-400 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            <span className="sr-only">Next</span>
                                            <span aria-hidden="true">&rsaquo;</span>
                                        </button>
                                        <button
                                            onClick={() => handlePageChange(meta?.totalPages || 1)}
                                            disabled={!meta?.totalPages || page === meta?.totalPages}
                                            className="relative inline-flex items-center rounded-r-md px-2 py-2 text-gray-400 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            <span className="sr-only">Last</span>
                                            <span aria-hidden="true">&raquo;</span>
                                        </button>
                                    </nav>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
            {taskModalState.isOpen && taskModalState.projectId && taskModalState.taskId && (
                <TaskModalWrapper
                    isOpen={taskModalState.isOpen}
                    onClose={() => setTaskModalState({ isOpen: false, taskId: null, projectId: null })}
                    projectId={taskModalState.projectId}
                    taskId={taskModalState.taskId}
                    onTaskUpdated={() => refetch()}
                    onTaskDeleted={() => {
                        setTaskModalState({ isOpen: false, taskId: null, projectId: null });
                        refetch();
                    }}
                />
            )}
            {isCreateTaskModalOpen && (
                <CreateTaskModal
                    isOpen={isCreateTaskModalOpen}
                    onClose={() => setIsCreateTaskModalOpen(false)}
                    onSubmit={async (payload, targetProjectId) => {
                        if (!targetProjectId) return;
                        const tid = toast.loading('Creating task...');
                        try {
                            await taskService.createTask(targetProjectId, payload);
                            toast.success('Task created successfully', undefined, { id: tid });
                            queryClient.invalidateQueries({ queryKey: taskKeys.all(targetProjectId) });
                            queryClient.invalidateQueries({ queryKey: ['tasks', 'my-tasks'] });
                            refetch();
                            setIsCreateTaskModalOpen(false);
                        } catch (error: any) {
                            const msg = error?.response?.data?.message || error?.message || 'Failed to create task';
                            toast.error('Failed to create task', Array.isArray(msg) ? msg.join(', ') : msg, { id: tid });
                            throw error;
                        }
                    }}
                />
            )}
        </div>
    );
}
