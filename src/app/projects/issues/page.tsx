'use client';

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, ICellRendererParams, ModuleRegistry, AllCommunityModule } from 'ag-grid-community';
import 'ag-grid-community/styles/ag-grid.css';
import 'ag-grid-community/styles/ag-theme-alpine.css';

ModuleRegistry.registerModules([AllCommunityModule]);

import { Bug, Search, ChevronDown, Plus, List as ListIcon, LayoutGrid, FileSpreadsheet } from 'lucide-react';
import { Loader } from '@/components/ui/Loader';
import { useDebounce } from '@/hooks/use-debounce';
import { useQueryClient } from '@tanstack/react-query';
import { issueService } from '@/services/issues.service';
import { useMyIssues, useUpdateIssue, useCreateIssue, issueKeys } from '@/hooks/use-issues';
import { useProjectWorkflow, useProjectTasks } from '@/hooks/use-tasks';
import { useProjectMembers, useProjects } from '@/hooks/use-projects';
import { useStructuredPhases } from '@/hooks/use-phases';
import { IssueViewModal } from '@/components/issues/IssueViewModal';
import { CreateIssueModal } from '@/components/issues/CreateIssueModal';
import { useToast } from '@/components/ui/Toast';
import { cn, formatDate } from '@/lib/utils';
import { exportIssuesToExcel } from '@/utils/issues-excel-export';
import type { Issue } from '@/types/issue';

const PRIORITY_LABELS: Record<number, string> = {
    1: 'P1-LOWEST',
    2: 'P2-LOW',
    3: 'MEDIUM',
    4: 'HIGH',
    5: 'CRITICAL',
};

function IssueStatusDropdownWrapper({ issue, onInteraction }: { issue: Issue; onInteraction?: () => void }) {
    const { data: workflow = [] } = useProjectWorkflow(issue.projectId);
    const updateIssueMutation = useUpdateIssue(issue.projectId);
    const toast = useToast();
    const [localStatusId, setLocalStatusId] = useState(issue.status?.id || '');

    useEffect(() => {
        setLocalStatusId(issue.status?.id || '');
    }, [issue.status?.id]);

    const allStatuses = useMemo(() =>
        workflow.flatMap((stage: any) => (stage.statuses || []).map((st: any) => ({ ...st, stageName: stage.name }))),
        [workflow]
    );

    const selectedStatus = useMemo(() => {
        if (localStatusId === issue.status?.id) return issue.status;
        return allStatuses.find(s => s.id === localStatusId) || issue.status;
    }, [localStatusId, issue.status, allStatuses]);

    const handleStatusChange = async (newStatusId: string) => {
        if (newStatusId === localStatusId) return;
        onInteraction?.();
        setLocalStatusId(newStatusId);
        try {
            await updateIssueMutation.mutateAsync({ issueId: issue.id, data: { statusId: newStatusId } });
            toast.success('Status updated');
        } catch (error) {
            setLocalStatusId(issue.status?.id || '');
            toast.error('Failed to update status');
        }
    };

    const color = selectedStatus?.color || '#ef4444';

    return (
        <div
            className="h-full w-full flex items-center relative"
            onClick={(e) => {
                e.stopPropagation();
                onInteraction?.();
            }}
            onMouseDown={(e) => {
                e.stopPropagation();
                onInteraction?.();
            }}
        >
            <select
                value={localStatusId}
                onChange={(e) => {
                    onInteraction?.();
                    handleStatusChange(e.target.value);
                }}
                onClick={(e) => {
                    e.stopPropagation();
                    onInteraction?.();
                }}
                onMouseDown={(e) => {
                    e.stopPropagation();
                    onInteraction?.();
                }}
                onFocus={() => {
                    onInteraction?.();
                }}
                className="w-full h-full px-2 text-[10px] font-bold tracking-wide uppercase text-center border-0 appearance-none cursor-pointer outline-none transition-all hover:brightness-95"
                style={{
                    backgroundColor: `${color}20`,
                    color: color,
                    textAlignLast: 'center',
                }}
            >
                {allStatuses.length > 0 ? (
                    allStatuses.map((st: any) => (
                        <option key={st.id} value={st.id} className="text-gray-900 bg-white font-medium uppercase text-left">
                            {st.name}
                        </option>
                    ))
                ) : (
                    <option value={issue.status?.id} className="uppercase text-left">{issue.status?.name}</option>
                )}
            </select>
            <div className="absolute right-2 pointer-events-none opacity-80">
                <ChevronDown className="w-3 h-3" style={{ color }} />
            </div>
        </div>
    );
}

export default function MyIssuesPage() {
    const router = useRouter();
    const searchParams = useSearchParams();

    const pageParam = parseInt(searchParams.get('page') || '1');
    const limitParam = parseInt(searchParams.get('limit') || '20');
    const urlSearch = searchParams.get('q') || searchParams.get('search') || '';

    const [page, setPage] = useState(pageParam);
    const [limit, setLimit] = useState(limitParam);
    const [searchQuery, setSearchQuery] = useState(urlSearch);
    const debouncedSearch = useDebounce(searchQuery, 300);
    const [isExporting, setIsExporting] = useState(false);
    const gridRef = useRef<AgGridReact<Issue>>(null);

    const queryClient = useQueryClient();
    const [selectedIssue, setSelectedIssue] = useState<Issue | null>(null);
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [selectedProjectId, setSelectedProjectId] = useState<string>('');
    const lastStatusInteractionRef = React.useRef<number>(0);

    const markStatusInteraction = React.useCallback(() => {
        lastStatusInteractionRef.current = Date.now();
    }, []);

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
            router.push(`/projects/issues?${params.toString()}`);
        }
    }, [debouncedSearch, urlSearch, searchParams, router]);

    const { data: projectsData } = useProjects({ limit: 100 });
    const projects = useMemo(() => projectsData?.data || [], [projectsData]);

    const activeProjectId = useMemo(() => {
        if (selectedProjectId) return selectedProjectId;
        return projects[0]?.id || '';
    }, [selectedProjectId, projects]);

    const activeProject = useMemo(() => {
        return projects.find((p: any) => p.id === activeProjectId) || projects[0];
    }, [projects, activeProjectId]);

    const { data: createWorkflow = [] } = useProjectWorkflow(activeProjectId);
    const { data: createMembers = [] } = useProjectMembers(activeProjectId);
    const { data: createPhases = [] } = useStructuredPhases(activeProjectId);
    const { data: createTasks = [] } = useProjectTasks(activeProjectId);

    const createIssueMutation = useCreateIssue(activeProjectId);

    const { data, isLoading } = useMyIssues({
        page,
        limit,
        search: debouncedSearch,
    });

    const issues = data?.data || [];
    const meta = data?.meta;

    const handlePageChange = (newPage: number) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('page', newPage.toString());
        if (limit !== 20) params.set('limit', limit.toString());
        if (debouncedSearch) params.set('q', debouncedSearch);
        setPage(newPage);
        router.push(`/projects/issues?${params.toString()}`);
    };

    const handleLimitChange = (newLimit: number) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('page', '1');
        params.set('limit', newLimit.toString());
        if (debouncedSearch) params.set('q', debouncedSearch);
        setLimit(newLimit);
        setPage(1);
        router.push(`/projects/issues?${params.toString()}`);
    };

    const { data: workflow = [] } = useProjectWorkflow(selectedIssue?.projectId || '');
    const { data: members = [] } = useProjectMembers(selectedIssue?.projectId || '');

    // Cell Renderers aligned with Projects Table UI
    const IssueTitleRenderer = (props: ICellRendererParams<Issue>) => {
        const issue = props.data;
        if (!issue) return null;
        const title = issue.title || '';
        const initial = title.charAt(0).toUpperCase() || 'I';
        const projectColor = issue.projectColor || '#3b82f6';

        return (
            <div className="flex items-center gap-3 group cursor-pointer w-full overflow-hidden">
                <div
                    className="w-6 h-6 rounded-md shadow-xs flex items-center justify-center text-white font-bold text-xs flex-shrink-0 transition-transform group-hover:scale-105"
                    style={{
                        backgroundColor: projectColor,
                        background: `linear-gradient(135deg, ${projectColor}, ${projectColor}dd)`
                    }}
                >
                    {initial}
                </div>
                <div className="min-w-0 flex flex-col justify-center flex-1">
                    <span className="font-semibold text-gray-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate text-xs block" title={title}>
                        {title}
                    </span>
                </div>
            </div>
        );
    };

    const AccessRenderer = (props: ICellRendererParams<Issue>) => {
        const sev = props.data?.severity || 'MEDIUM';
        return (
            <div className="h-full w-full flex items-center">
                <span className="flex items-center justify-center w-full h-full px-2 text-[10px] font-bold tracking-wide uppercase bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-300 border-l border-r border-slate-100 dark:border-slate-700">
                    {sev}
                </span>
            </div>
        );
    };

    const RoleRenderer = (props: ICellRendererParams<Issue>) => {
        const prioLabel = PRIORITY_LABELS[props.data?.priority || 3] || 'MEDIUM';
        return (
            <div className="h-full w-full flex items-center">
                <span className="flex items-center justify-center w-full h-full px-2 text-[10px] font-bold tracking-wide uppercase bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-300 border-l border-r border-purple-100 dark:border-purple-800/40">
                    {prioLabel}
                </span>
            </div>
        );
    };

    const handleExportExcel = useCallback(async () => {
        setIsExporting(true);
        try {
            const api = gridRef.current?.api;
            const rows: Issue[] = [];
            if (api) {
                api.forEachNodeAfterFilterAndSort((node) => {
                    if (node.data) rows.push(node.data);
                });
            } else {
                rows.push(...issues);
            }
            await exportIssuesToExcel(rows, 'issues');
        } finally {
            setIsExporting(false);
        }
    }, [issues]);

    const AssigneesRenderer = (props: ICellRendererParams<Issue>) => {
        const assignees = props.data?.assignees || [];

        if (assignees.length === 0) {
            return <div className="h-full flex items-center text-[10px] text-gray-400 italic">Unassigned</div>;
        }

        return (
            <div className="h-full flex items-center gap-1">
                {assignees.slice(0, 3).map((a: any) => (
                    <div
                        key={a.id || a.userId || a.email}
                        className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold text-white flex-shrink-0 bg-[#091590] overflow-hidden shadow-xs"
                        title={a.name || a.email}
                    >
                        {a.avatarUrl ? (
                            <img src={a.avatarUrl} alt={a.name || a.email} className="w-full h-full object-cover" />
                        ) : (
                            (a.name || a.email || '?').charAt(0).toUpperCase()
                        )}
                    </div>
                ))}
                {assignees.length > 3 && (
                    <span className="text-[10px] text-gray-500 font-medium">+{assignees.length - 3}</span>
                )}
            </div>
        );
    };

    const TestersRenderer = (props: ICellRendererParams<Issue>) => {
        const testers = props.data?.testers || [];

        if (testers.length === 0) {
            return <div className="h-full flex items-center text-[10px] text-gray-400 italic">No testers</div>;
        }

        return (
            <div className="h-full flex items-center gap-1">
                {testers.slice(0, 3).map((t: any) => (
                    <div
                        key={t.id || t.userId || t.email}
                        className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold text-white flex-shrink-0 bg-indigo-600 overflow-hidden shadow-xs"
                        title={t.name || t.email}
                    >
                        {t.avatarUrl ? (
                            <img src={t.avatarUrl} alt={t.name || t.email} className="w-full h-full object-cover" />
                        ) : (
                            (t.name || t.email || '?').charAt(0).toUpperCase()
                        )}
                    </div>
                ))}
                {testers.length > 3 && (
                    <span className="text-[10px] text-gray-500 font-medium">+{testers.length - 3}</span>
                )}
            </div>
        );
    };

    const TagsRenderer = (props: ICellRendererParams<Issue>) => {
        const type = props.data?.type || 'BUG';
        return (
            <div className="h-full flex items-center">
                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-300 border-emerald-100 dark:border-emerald-800/40 shadow-2xs uppercase">
                    {type}
                </span>
            </div>
        );
    };

    const PhaseRenderer = (props: ICellRendererParams<Issue>) => {
        const phaseName = props.data?.phaseName;
        if (!phaseName) return <div className="h-full flex items-center text-gray-300 dark:text-slate-600 text-xs">-</div>;

        return (
            <div className="h-full flex items-center">
                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium border bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-300 border-blue-100 dark:border-blue-800/40 uppercase tracking-tight">
                    {phaseName}
                </span>
            </div>
        );
    };

    const ProjectRenderer = (props: ICellRendererParams<Issue>) => {
        const issue = props.data;
        if (!issue) return null;
        const pName = issue.projectName || 'Project';
        const pColor = issue.projectColor || '#091590';
        const initial = pName.charAt(0).toUpperCase() || 'P';

        return (
            <div className="h-full flex items-center gap-2">
                <div
                    className="w-5 h-5 rounded flex items-center justify-center text-white font-bold text-[9px] flex-shrink-0"
                    style={{
                        backgroundColor: pColor,
                        background: `linear-gradient(135deg, ${pColor}, ${pColor}dd)`
                    }}
                >
                    {initial}
                </div>
                <span className="font-semibold text-gray-800 dark:text-slate-200 text-[11px] truncate" title={pName}>
                    {pName}
                </span>
            </div>
        );
    };

    const DateRenderer = (props: ICellRendererParams) => {
        const date = props.value;
        if (!date) return <div className="h-full flex items-center text-gray-300 dark:text-slate-600 text-xs">-</div>;

        const formatted = new Date(date).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric'
        });

        return (
            <div className="h-full flex items-center gap-2">
                <span className="text-[11px] font-medium text-gray-600 dark:text-slate-400">
                    {formatted}
                </span>
            </div>
        );
    };

    const columnDefs: ColDef[] = useMemo(() => [
        {
            headerName: 'S.No',
            colId: 'sno',
            // Server pagination: only current page in grid → offset by page
            valueGetter: (params) => {
                const rowIndex = params.node?.rowIndex;
                if (rowIndex == null) return '';
                return (page - 1) * limit + rowIndex + 1;
            },
            width: 70,
            pinned: 'left',
            cellClass: 'text-gray-500 font-medium text-[11px] flex items-center justify-center',
            suppressMenu: true,
            sortable: false,
            filter: false,
        },
        {
            field: 'issueId',
            headerName: 'ISSUE ID',
            width: 120,
            pinned: 'left',
            cellClass: 'text-gray-400 font-mono text-[10px]',
            filter: 'agTextColumnFilter',
        },
        {
            field: 'projectName',
            headerName: 'PROJECT',
            width: 140,
            cellRenderer: ProjectRenderer,
            filter: 'agTextColumnFilter',
        },
        {
            field: 'title',
            headerName: 'ISSUE',
            flex: 2,
            minWidth: 240,
            cellRenderer: IssueTitleRenderer,
            filter: 'agTextColumnFilter',
        },
        {
            field: 'type',
            headerName: 'TYPE',
            width: 120,
            cellRenderer: TagsRenderer,
            sortable: false,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) => p.data?.type || '',
        },
        {
            field: 'phaseName',
            headerName: 'PHASE',
            width: 140,
            cellRenderer: PhaseRenderer,
            filter: 'agTextColumnFilter',
        },
        {
            field: 'severity',
            headerName: 'SEVERITY',
            width: 110,
            cellRenderer: AccessRenderer,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) => p.data?.severity || '',
        },
        {
            field: 'status',
            headerName: 'STATUS',
            width: 140,
            cellRenderer: (params: ICellRendererParams<Issue>) => {
                if (!params.data || !params.data.status) return null;
                return <IssueStatusDropdownWrapper issue={params.data} onInteraction={markStatusInteraction} />;
            },
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) => p.data?.status?.name || '',
        },
        {
            field: 'priority',
            headerName: 'PRIORITY',
            width: 100,
            cellRenderer: RoleRenderer,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) => PRIORITY_LABELS[p.data?.priority || 3] || '',
        },
        {
            field: 'assignees',
            headerName: 'ASSIGNEES',
            width: 130,
            cellRenderer: AssigneesRenderer,
            sortable: false,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) =>
                (p.data?.assignees || []).map((a: any) => a.name || a.email || '').join(' '),
        },
        {
            field: 'testers',
            headerName: 'TESTED BY',
            width: 130,
            cellRenderer: TestersRenderer,
            sortable: false,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) =>
                (p.data?.testers || []).map((t: any) => t.name || t.email || '').join(' '),
        },
        {
            field: 'createdAt',
            headerName: 'CREATED',
            width: 120,
            cellRenderer: DateRenderer,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) => {
                const v = p.data?.createdAt;
                if (!v) return '';
                return new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            },
        },
        {
            field: 'dueDate',
            headerName: 'DUE',
            width: 120,
            cellRenderer: DateRenderer,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) => {
                const v = p.data?.dueDate;
                if (!v) return '';
                return new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            },
        },
        {
            field: 'completedAt',
            headerName: 'COMPLETED AT',
            width: 130,
            cellRenderer: DateRenderer,
            filter: 'agTextColumnFilter',
            filterValueGetter: (p) => {
                const v = p.data?.completedAt;
                if (!v) return '';
                return new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            },
        },
    ], [markStatusInteraction, page, limit]);

    const defaultColDef = useMemo(() => ({
        sortable: true,
        filter: true,
        resizable: true,
        headerClass: 'bg-gray-50 text-[11px] font-semibold text-gray-500 uppercase tracking-wider',
    }), []);

    useEffect(() => {
        if (gridRef.current?.api) {
            gridRef.current.api.refreshCells({ force: true, columns: ['sno'] });
        }
    }, [issues, page, limit]);

    return (
        <div className="h-full flex flex-col bg-white dark:bg-slate-950">
            {/* Header Toolbar */}
            <div className="border-b border-gray-100 dark:border-slate-800 py-3 px-6 flex-shrink-0">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center justify-between w-full sm:w-auto gap-3 min-w-[140px]">
                        <div className="flex items-center gap-3">
                            <h1 className="text-lg font-bold text-gray-900 dark:text-slate-100 tracking-tight">Issues</h1>
                            <span className="bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 px-2 py-0.5 rounded-full text-[10px] font-semibold border border-gray-200 dark:border-slate-700">
                                {meta?.total || issues.length}
                            </span>
                        </div>
                    </div>

                    <div className="flex items-center gap-3 w-full sm:w-auto sm:flex-1 justify-between sm:justify-end">
                        <div className="relative flex-1 sm:flex-initial sm:max-w-xs w-full lg:max-w-sm group transition-all">
                            <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                <Search className="w-3.5 h-3.5 text-gray-400 dark:text-slate-500 group-focus-within:text-blue-600 transition-colors" />
                            </div>
                            <input
                                type="text"
                                placeholder="Search..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="block w-full pl-8 pr-3 py-1.5 border border-gray-200 dark:border-slate-700 rounded-md leading-5 bg-gray-50 dark:bg-slate-900 text-gray-900 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-blue-600 focus:border-blue-600 transition-all text-xs"
                            />
                        </div>

                        <button
                            type="button"
                            onClick={handleExportExcel}
                            disabled={isExporting || issues.length === 0}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-slate-800 rounded-md shadow-xs transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                            title="Export issues to Excel"
                        >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>{isExporting ? 'Exporting...' : 'Export Excel'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                setIsCreateModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 rounded-md shadow-xs transition-colors shrink-0 cursor-pointer"
                        >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Issue</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* Table Area */}
            <div className="flex-1 overflow-hidden bg-white dark:bg-slate-950 flex flex-col justify-between">
                {isLoading ? (
                    <div className="flex flex-col items-center justify-center h-full space-y-4">
                        <Loader />
                    </div>
                ) : (
                    <div className="h-full flex flex-col justify-between">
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
                                .custom-ag-grid .ag-cell[col-id="status"],
                                .custom-ag-grid .ag-cell[col-id="severity"],
                                .custom-ag-grid .ag-cell[col-id="priority"] {
                                    padding: 0 !important;
                                }
                                .custom-ag-grid .ag-row:hover {
                                    background-color: #f8fafc !important;
                                }
                                .custom-ag-grid .ag-row-selected {
                                    background-color: #eff6ff !important;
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
                            `}</style>
                            <AgGridReact
                                ref={gridRef}
                                theme="legacy"
                                rowData={issues}
                                columnDefs={columnDefs}
                                defaultColDef={defaultColDef}
                                rowHeight={32}
                                headerHeight={30}
                                pagination={true}
                                paginationPageSize={limit}
                                suppressPaginationPanel={true}
                                animateRows={true}
                                onRowClicked={(event) => {
                                    if (Date.now() - lastStatusInteractionRef.current < 1000) return;
                                    if ((event as any).colDef?.field === 'status' || (event as any).column?.getColId?.() === 'status') return;
                                    if ((event.event?.target as HTMLElement)?.closest?.('select') || (event.event?.target as HTMLElement)?.closest?.('[col-id="status"]')) return;
                                    if (event.data) {
                                        setSelectedIssue(event.data);
                                    }
                                }}
                            />
                        </div>

                        {/* Custom Footer Pagination Controls */}
                        <div className="flex items-center justify-between border-t border-gray-200 dark:border-slate-800 px-4 py-2 bg-white dark:bg-slate-900 shrink-0 mt-2">
                            <div className="flex items-center">
                                <p className="text-xs text-gray-700 dark:text-slate-300">
                                    Showing <span className="font-medium text-gray-900 dark:text-slate-100">{issues.length > 0 ? (page - 1) * limit + 1 : 0}</span> to <span className="font-medium text-gray-900 dark:text-slate-100">{Math.min(page * limit, meta?.total || issues.length)}</span> of <span className="font-medium text-gray-900 dark:text-slate-100">{meta?.total || issues.length}</span> results
                                </p>
                            </div>
                            <div className="flex items-center gap-3">
                                <select
                                    className="text-xs border-gray-300 dark:border-slate-700 rounded-md focus:ring-blue-500 focus:border-blue-500 px-2 py-1 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border"
                                    value={limit}
                                    onChange={(e) => handleLimitChange(Number(e.target.value))}
                                >
                                    <option value={20}>20 / page</option>
                                    <option value={50}>50 / page</option>
                                    <option value={100}>100 / page</option>
                                </select>
                                <nav className="isolate inline-flex -space-x-px rounded-md shadow-2xs" aria-label="Pagination">
                                    <button
                                        onClick={() => handlePageChange(1)}
                                        disabled={page === 1}
                                        className="relative inline-flex items-center rounded-l-md px-2 py-1 text-xs text-gray-500 dark:text-slate-400 border border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        &laquo;
                                    </button>
                                    <button
                                        onClick={() => handlePageChange(Math.max(1, page - 1))}
                                        disabled={page === 1}
                                        className="relative inline-flex items-center px-2 py-1 text-xs text-gray-500 dark:text-slate-400 border border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        &lsaquo;
                                    </button>
                                    <button className="relative inline-flex items-center px-3 py-1 text-xs font-bold text-gray-900 dark:text-slate-100 border border-gray-300 dark:border-slate-700 bg-gray-50 dark:bg-slate-800">
                                        {page}
                                    </button>
                                    <button
                                        onClick={() => handlePageChange(page + 1)}
                                        disabled={page >= (meta?.totalPages || 1)}
                                        className="relative inline-flex items-center px-2 py-1 text-xs text-gray-500 dark:text-slate-400 border border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        &rsaquo;
                                    </button>
                                    <button
                                        onClick={() => handlePageChange(meta?.totalPages || page + 1)}
                                        disabled={page >= (meta?.totalPages || 1)}
                                        className="relative inline-flex items-center rounded-r-md px-2 py-1 text-xs text-gray-500 dark:text-slate-400 border border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        &raquo;
                                    </button>
                                </nav>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Create Issue Modal */}
            <CreateIssueModal
                isOpen={isCreateModalOpen}
                onClose={() => setIsCreateModalOpen(false)}
                onSubmit={async (payload, targetProjectId) => {
                    const pId = targetProjectId || selectedProjectId;
                    if (!pId) return;
                    await issueService.createIssue(pId, payload);
                    queryClient.invalidateQueries({ queryKey: issueKeys.all(pId) });
                    queryClient.invalidateQueries({ queryKey: ['issues', 'my-issues'] });
                }}
                workflow={selectedProjectId ? createWorkflow : undefined}
                tasks={selectedProjectId ? createTasks : undefined}
                members={selectedProjectId ? createMembers : undefined}
                phases={selectedProjectId ? createPhases : undefined}
                projectId={selectedProjectId}
                projectName={selectedProjectId ? activeProject?.name : undefined}
                projectColor={selectedProjectId ? activeProject?.color : undefined}
            />

            {/* View/Edit Issue Drawer Modal */}
            {selectedIssue && (
                <IssueViewModal
                    issueId={selectedIssue.id}
                    projectId={selectedIssue.projectId}
                    isOpen={!!selectedIssue}
                    onClose={() => setSelectedIssue(null)}
                    onUpdate={() => {
                        gridRef.current?.api?.refreshCells({ force: true });
                    }}
                    workflow={workflow}
                    members={members}
                />
            )}
        </div>
    );
}

