import React, { useCallback, useMemo, useState } from 'react';
import {
  useApp,
  useHostFonts,
  useHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/react';
import { z } from 'zod';
import {
  Bell,
  Building2,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  KanbanSquare,
  MessageSquarePlus,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DepartmentConfig,
  DepartmentId,
  InboxItem,
  ShowcaseItem,
  StudioState,
  StudioTask,
  TaskPriority,
  TaskStatus,
} from '../shared/types';

type TabKey = 'office' | 'inbox' | 'board' | 'showcases';
type DeptDocTab = 'identity' | 'memory' | 'retrospectives' | 'boundaries';

const STATUS_LABELS: Record<string, string> = {
  idle: 'Livre',
  working: 'Trabalhando',
  waiting_director: 'Esperando Diretor',
  reviewing: 'Em Revisão',
};

const KANBAN_COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'in_progress', label: 'Em Andamento' },
  { key: 'review', label: 'Revisão QA' },
  { key: 'done', label: 'Concluído' },
];

function toFileUri(repoRoot: string, relativePath: string): string {
  const cleanRoot = repoRoot.replace(/\\/g, '/').replace(/\/$/, '');
  const cleanRel = relativePath.replace(/\\/g, '/').replace(/^\//, '');
  const prefix = cleanRoot.startsWith('/') ? 'file://' : 'file:///';
  return `${prefix}${cleanRoot}/${cleanRel}`;
}

export default function App() {
  const [studio, setStudio] = useState<StudioState | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('office');
  const [selectedDeptId, setSelectedDeptId] = useState<DepartmentId>('tech-lead');
  const [deptDocTab, setDeptDocTab] = useState<DeptDocTab>('memory');
  const [directiveText, setDirectiveText] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Department doc editor
  const [editingDoc, setEditingDoc] = useState<'identity' | 'memory' | null>(null);
  const [docDraft, setDocDraft] = useState('');

  // Inbox reply drafts
  const [inboxDrafts, setInboxDrafts] = useState<Record<string, string>>({});
  const [notifyOnResolve, setNotifyOnResolve] = useState(true);

  // Showcase feedback drafts
  const [showcaseDrafts, setShowcaseDrafts] = useState<Record<string, string>>({});

  // Kanban filters & new task form
  const [boardDeptFilter, setBoardDeptFilter] = useState<DepartmentId | 'all'>('all');
  const [showNewTask, setShowNewTask] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDept, setNewTaskDept] = useState<DepartmentId>('tech-lead');
  const [newTaskMilestone, setNewTaskMilestone] = useState('Milestone 1');
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>('medium');
  const [newTaskDesc, setNewTaskDesc] = useState('');

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3400);
  }, []);

  const applyToolResult = useCallback((raw: unknown) => {
    const result = raw as { structuredContent?: Record<string, unknown> } | undefined;
    const sc = result?.structuredContent;
    if (!sc || !sc.orgChart) return;
    setStudio(sc as unknown as StudioState);
    if (typeof sc.initialTab === 'string') {
      setActiveTab(sc.initialTab as TabKey);
    }
    if (typeof sc.initialDepartmentId === 'string') {
      setSelectedDeptId(sc.initialDepartmentId as DepartmentId);
    }
  }, []);

  const { app, isConnected, error } = useApp({
    appInfo: { name: 'FepoRag Studio', version: '0.1.0' },
    capabilities: {},
    onAppCreated: (instance) => {
      instance.ontoolresult = (result) => {
        applyToolResult(result);
      };
    },
  });

  useHostStyleVariables(app, app?.getHostContext());
  useHostFonts(app, app?.getHostContext());

  const hostCaps = app?.getHostCapabilities() as Record<string, unknown> | undefined;
  const canMessage = Boolean(hostCaps?.message);
  const canUpdateContext = Boolean(hostCaps?.updateModelContext);

  const callTool = useCallback(
    async (name: string, args: Record<string, unknown> = {}, successMsg?: string) => {
      if (!app) return null;
      setBusy(true);
      try {
        const res = await app.callServerTool({ name, arguments: args });
        applyToolResult(res);
        if (successMsg) flash(successMsg);
        return res;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        flash(`Erro: ${msg}`);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [app, applyToolResult, flash],
  );

  const openWorkspaceFile = useCallback(
    async (relativePath: string) => {
      if (!app || !studio) return;
      const uri = toFileUri(studio.repoRoot, relativePath);
      try {
        const res = await app.request(
          {
            method: 'com.google.antigravity/toggle-aux-pane',
            params: { tabType: 'fileView', uri },
          } as unknown as Parameters<typeof app.request>[0],
          z.object({ isError: z.boolean().optional() }).passthrough(),
        );
        if (res?.isError) {
          flash(`Abra pelo explorador: ${relativePath}`);
        }
      } catch {
        flash(`Arquivo no repo: ${relativePath}`);
      }
    },
    [app, studio, flash],
  );

  const openPreviewUrl = useCallback(
    async (url: string) => {
      if (!app) return;
      try {
        const res = await app.request(
          {
            method: 'com.google.antigravity/toggle-aux-pane',
            params: { tabType: 'browserView', uri: url },
          } as unknown as Parameters<typeof app.request>[0],
          z.object({ isError: z.boolean().optional() }).passthrough(),
        );
        if (res?.isError) {
          await app.openLink({ url });
        }
      } catch {
        await app.openLink({ url });
      }
    },
    [app],
  );

  const sendToDepartment = useCallback(
    async (dept: DepartmentConfig, promptBody: string, target: 'current' | 'new' = 'current') => {
      if (!app || !canMessage) {
        flash('Abra o painel lateral em uma conversa do FepoRag para enviar mensagens ao vivo.');
        return;
      }
      const formatted = [
        `[FepoRag Studio → @${dept.id} | ${dept.agentName} (${dept.title})]`,
        `Assuma o cargo "${dept.id}". Primeiro leia studio/departments/${dept.id}/IDENTITY.md e studio/departments/${dept.id}/MEMORY.md e respeite suas pastas de propriedade (${dept.ownedPaths.join(', ')}).`,
        '',
        `Diretiva do Diretor (Felipe):`,
        promptBody.trim(),
        '',
        `Ao concluir, atualize seu MEMORY.md/RETROSPECTIVES.md via studio_log_learning e use studio_post_inbox se precisar de decisão ou aprovação de regra.`,
      ].join('\n');

      try {
        if (target === 'new') {
          await app.sendMessage({
            role: 'user',
            content: [{ type: 'text', text: formatted }],
            _meta: { 'com.google.antigravity/message': { target: 'new' } },
          } as Parameters<typeof app.sendMessage>[0]);
          flash(`Nova conversa iniciada com ${dept.agentName} (${dept.title})!`);
        } else {
          await app.sendMessage({
            role: 'user',
            content: [{ type: 'text', text: formatted }],
          });
          flash(`Diretiva enviada para ${dept.agentName} no chat!`);
        }
      } catch (e) {
        flash(`Não foi possível enviar mensagem: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [app, canMessage, flash],
  );

  const attachDeptContext = useCallback(
    async (dept: DepartmentConfig) => {
      if (!app || !studio || !canUpdateContext) return;
      const docs = studio.departmentDocs[dept.id];
      const text = [
        `# Contexto de Departamento Ativo: ${dept.agentName} (${dept.id} — ${dept.title})`,
        `Pastas permitidas: ${dept.ownedPaths.join(', ')}`,
        '',
        docs.identity,
        '',
        docs.memory,
      ].join('\n');
      try {
        await app.updateModelContext({
          content: [
            {
              type: 'text',
              text,
              _meta: { 'com.google.antigravity/ui': { label: `${dept.emoji} ${dept.agentName} (${dept.id})` } },
            } as { type: 'text'; text: string },
          ],
        });
        flash(`Contexto de ${dept.agentName} anexado à sua próxima mensagem!`);
      } catch (e) {
        flash(`Falha ao anexar contexto: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [app, studio, canUpdateContext, flash],
  );

  const deptById = useMemo(() => {
    const map = new Map<DepartmentId, DepartmentConfig>();
    studio?.orgChart.departments.forEach((d) => map.set(d.id, d));
    return map;
  }, [studio]);

  const selectedDept = deptById.get(selectedDeptId) ?? studio?.orgChart.departments[0];
  const openInboxCount = studio?.inbox.filter((i) => i.status === 'open').length ?? 0;
  const pendingShowcaseCount = studio?.showcases.filter((s) => s.status === 'pending_review').length ?? 0;

  if (error) {
    return (
      <div className="studio-main">
        <div className="empty-state">Erro ao conectar com o FepoRag Studio: {error.message}</div>
      </div>
    );
  }

  if (!isConnected || !studio) {
    return (
      <div className="studio-main">
        <div className="empty-state">
          <div style={{ fontSize: 22, marginBottom: 8 }}>🏛️</div>
          <div>Carregando escritório do FepoRag Studio...</div>
          {isConnected && (
            <button
              className="btn btn-primary"
              style={{ marginTop: 12 }}
              onClick={() => callTool('studio_get_state')}
            >
              Carregar Estado
            </button>
          )}
        </div>
      </div>
    );
  }

  const handleResolveInbox = async (
    item: InboxItem,
    decision: 'answered' | 'approved' | 'rejected',
    forcedReply?: string,
  ) => {
    const reply = (forcedReply ?? inboxDrafts[item.id] ?? '').trim() || (decision === 'approved' ? 'Aprovado pelo Diretor.' : decision === 'rejected' ? 'Rejeitado pelo Diretor.' : 'Respondido.');
    const res = await callTool(
      'director_resolve_inbox',
      { id: item.id, decision, reply },
      item.type === 'self-improvement' && decision === 'approved'
        ? `Auto-melhoria aprovada e aplicada em IDENTITY.md de ${item.departmentId}!`
        : `Item ${item.id} resolvido!`,
    );
    if (res && notifyOnResolve && canMessage) {
      const dept = deptById.get(item.departmentId);
      if (dept) {
        await sendToDepartment(
          dept,
          `Decisão do Diretor sobre ${item.id} ("${item.title}"):\nStatus: ${decision.toUpperCase()}\nResposta: ${reply}\n\nProssiga com o plano correspondente.`,
          'current',
        );
      }
    }
  };

  const handleReviewShowcase = async (
    item: ShowcaseItem,
    status: 'approved' | 'changes_requested',
  ) => {
    const feedback = (showcaseDrafts[item.id] ?? '').trim();
    await callTool(
      'director_review_showcase',
      { id: item.id, status, feedback: feedback || undefined },
      status === 'approved' ? `Showcase ${item.id} aprovado!` : `Ajustes solicitados em ${item.id}.`,
    );
    if (status === 'changes_requested' && canMessage && feedback) {
      const dept = deptById.get(item.departmentId);
      if (dept) {
        await sendToDepartment(
          dept,
          `Feedback do Diretor sobre o Showcase ${item.id} ("${item.title}"):\n${feedback}\n\nAjuste a entrega e republique o Showcase quando estiver pronto.`,
          'current',
        );
      }
    }
  };

  const handleMoveTask = async (task: StudioTask, nextStatus: TaskStatus) => {
    await callTool('studio_upsert_task', {
      id: task.id,
      title: task.title,
      departmentId: task.departmentId,
      milestone: task.milestone,
      status: nextStatus,
      priority: task.priority,
      description: task.description,
      acceptanceCriteria: task.acceptanceCriteria,
    });
  };

  const handleDispatchTask = async (task: StudioTask) => {
    const dept = deptById.get(task.departmentId);
    if (!dept) return;
    await handleMoveTask(task, 'in_progress');
    await callTool('director_set_department_status', { departmentId: dept.id, status: 'working' });
    const criteria = task.acceptanceCriteria.length
      ? `\nCritérios de aceitação:\n${task.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`
      : '';
    await sendToDepartment(
      dept,
      `Execute a tarefa ${task.id} (${task.milestone}): "${task.title}".\n\nDescrição: ${task.description}${criteria}\n\nAo finalizar, mova ${task.id} para "review" via studio_upsert_task e publique um Showcase se houver entrega visível.`,
      'current',
    );
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    await callTool(
      'studio_upsert_task',
      {
        title: newTaskTitle.trim(),
        departmentId: newTaskDept,
        milestone: newTaskMilestone.trim() || 'Milestone 1',
        priority: newTaskPriority,
        status: 'backlog',
        description: newTaskDesc.trim(),
      },
      'Tarefa adicionada ao Kanban!',
    );
    setNewTaskTitle('');
    setNewTaskDesc('');
    setShowNewTask(false);
  };

  const selectedDocs = selectedDept ? studio.departmentDocs[selectedDept.id] : null;
  const openInbox = studio.inbox.filter((i) => i.status === 'open');
  const resolvedInbox = studio.inbox.filter((i) => i.status !== 'open');
  const filteredTasks =
    boardDeptFilter === 'all'
      ? studio.tasks
      : studio.tasks.filter((t) => t.departmentId === boardDeptFilter);

  return (
    <div className="studio-shell">
      <header className="studio-header">
        <div className="brand">
          <div className="brand-crest">🏰</div>
          <div>
            <div className="brand-title">{studio.orgChart.studioName}</div>
            <div className="brand-sub">
              Diretor: <strong>{studio.orgChart.director}</strong> · {studio.orgChart.currentMilestone}
            </div>
          </div>
        </div>
        <div className="header-actions">
          <button
            className="btn btn-sm"
            onClick={() => openWorkspaceFile('studio/company-charter.md')}
            title="Abrir Constituição do Estúdio"
          >
            <FileText size={13} /> Carta
          </button>
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => callTool('studio_get_state', {}, 'Estado sincronizado do repositório.')}
          >
            <RefreshCw size={13} /> Atualizar
          </button>
        </div>
      </header>

      <nav className="tabs-bar">
        <button
          className={`tab-btn ${activeTab === 'office' ? 'active' : ''}`}
          onClick={() => setActiveTab('office')}
        >
          <Building2 size={14} /> Escritório
          <span className="badge">{studio.orgChart.departments.length}</span>
        </button>
        <button
          className={`tab-btn ${activeTab === 'inbox' ? 'active' : ''}`}
          onClick={() => setActiveTab('inbox')}
        >
          <Bell size={14} /> Inbox do Diretor
          <span className={`badge ${openInboxCount > 0 ? 'alert' : ''}`}>{openInboxCount}</span>
        </button>
        <button
          className={`tab-btn ${activeTab === 'board' ? 'active' : ''}`}
          onClick={() => setActiveTab('board')}
        >
          <KanbanSquare size={14} /> Kanban
          <span className="badge">{studio.tasks.length}</span>
        </button>
        <button
          className={`tab-btn ${activeTab === 'showcases' ? 'active' : ''}`}
          onClick={() => setActiveTab('showcases')}
        >
          <Sparkles size={14} /> Showcases
          <span className={`badge ${pendingShowcaseCount > 0 ? 'alert' : ''}`}>
            {pendingShowcaseCount}
          </span>
        </button>
      </nav>

      <main className="studio-main">
        {activeTab === 'office' && selectedDept && selectedDocs && (
          <div className="office-grid">
            <aside className="dept-list">
              {studio.orgChart.departments.map((dept) => {
                const taskCount = studio.tasks.filter(
                  (t) => t.departmentId === dept.id && t.status !== 'done',
                ).length;
                return (
                  <button
                    key={dept.id}
                    className={`dept-card ${dept.id === selectedDept.id ? 'selected' : ''}`}
                    onClick={() => {
                      setSelectedDeptId(dept.id);
                      setEditingDoc(null);
                    }}
                  >
                    <div
                      className="dept-avatar"
                      style={{
                        background: `${dept.color}24`,
                        border: `1px solid ${dept.color}66`,
                      }}
                    >
                      {dept.emoji}
                    </div>
                    <div className="dept-meta">
                      <div className="dept-name-row">
                        <span className="dept-name">{dept.agentName}</span>
                        <span className={`status-pill ${dept.status}`}>
                          {STATUS_LABELS[dept.status] ?? dept.status}
                        </span>
                      </div>
                      <div className="dept-role">{dept.title}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 3 }}>
                        @{dept.id} · {taskCount} tarefa(s) ativa(s)
                      </div>
                    </div>
                  </button>
                );
              })}
            </aside>

            <section>
              <div className="panel">
                <div className="panel-header">
                  <div className="row">
                    <div
                      className="dept-avatar"
                      style={{
                        background: `${selectedDept.color}26`,
                        border: `1px solid ${selectedDept.color}77`,
                      }}
                    >
                      {selectedDept.emoji}
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>
                        {selectedDept.agentName} — {selectedDept.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-2)' }}>
                        Departamento: <code>@{selectedDept.id}</code>
                      </div>
                    </div>
                  </div>
                  <select
                    className="select"
                    style={{ width: 'auto' }}
                    value={selectedDept.status}
                    onChange={(e) =>
                      callTool('director_set_department_status', {
                        departmentId: selectedDept.id,
                        status: e.target.value,
                      })
                    }
                  >
                    <option value="idle">Status: Livre</option>
                    <option value="working">Status: Trabalhando</option>
                    <option value="waiting_director">Status: Esperando Diretor</option>
                    <option value="reviewing">Status: Em Revisão</option>
                  </select>
                </div>

                <p className="mission-text">{selectedDept.mission}</p>

                <div className="directive-box">
                  <div className="row-between">
                    <strong style={{ fontSize: 12 }}>
                      Conversar com {selectedDept.agentName} ({selectedDept.title})
                    </strong>
                    {canUpdateContext && (
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => attachDeptContext(selectedDept)}
                      >
                        Anexar memória ao chat
                      </button>
                    )}
                  </div>
                  <textarea
                    className="textarea"
                    placeholder={`Ex.: "${selectedDept.agentName}, revise o plano da Milestone 1 na sua área e me diga se há alguma dúvida antes de começarmos..."`}
                    value={directiveText}
                    onChange={(e) => setDirectiveText(e.target.value)}
                  />
                  {canMessage ? (
                    <div className="row">
                      <button
                        className="btn btn-primary"
                        disabled={!directiveText.trim() || busy}
                        onClick={async () => {
                          await sendToDepartment(selectedDept, directiveText, 'current');
                          setDirectiveText('');
                        }}
                      >
                        <Send size={13} /> Enviar nesta conversa
                      </button>
                      <button
                        className="btn"
                        disabled={!directiveText.trim() || busy}
                        onClick={async () => {
                          await sendToDepartment(selectedDept, directiveText, 'new');
                          setDirectiveText('');
                        }}
                      >
                        <MessageSquarePlus size={13} /> Nova conversa dedicada
                      </button>
                    </div>
                  ) : (
                    <div className="hint-banner">
                      Você está na visão global da barra lateral. Para conversar ao vivo com{' '}
                      <strong>{selectedDept.agentName}</strong>, abra o <strong>FepoRag Studio</strong>{' '}
                      no painel lateral (<code>+</code>) dentro de uma conversa do projeto.
                    </div>
                  )}
                </div>
              </div>

              <div className="panel">
                <div className="row-between" style={{ marginBottom: 10 }}>
                  <div className="subtabs" style={{ marginBottom: 0 }}>
                    <button
                      className={`subtab ${deptDocTab === 'memory' ? 'active' : ''}`}
                      onClick={() => {
                        setDeptDocTab('memory');
                        setEditingDoc(null);
                      }}
                    >
                      Memória (MEMORY.md)
                    </button>
                    <button
                      className={`subtab ${deptDocTab === 'identity' ? 'active' : ''}`}
                      onClick={() => {
                        setDeptDocTab('identity');
                        setEditingDoc(null);
                      }}
                    >
                      Cargo & Regras (IDENTITY.md)
                    </button>
                    <button
                      className={`subtab ${deptDocTab === 'retrospectives' ? 'active' : ''}`}
                      onClick={() => {
                        setDeptDocTab('retrospectives');
                        setEditingDoc(null);
                      }}
                    >
                      Auto-Melhoria
                    </button>
                    <button
                      className={`subtab ${deptDocTab === 'boundaries' ? 'active' : ''}`}
                      onClick={() => {
                        setDeptDocTab('boundaries');
                        setEditingDoc(null);
                      }}
                    >
                      Semáforo & Pastas
                    </button>
                  </div>

                  {(deptDocTab === 'memory' || deptDocTab === 'identity') && !editingDoc && (
                    <div className="row">
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          setEditingDoc(deptDocTab);
                          setDocDraft(
                            deptDocTab === 'memory' ? selectedDocs.memory : selectedDocs.identity,
                          );
                        }}
                      >
                        Editar como Diretor
                      </button>
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() =>
                          openWorkspaceFile(
                            `studio/departments/${selectedDept.id}/${
                              deptDocTab === 'memory' ? 'MEMORY.md' : 'IDENTITY.md'
                            }`,
                          )
                        }
                      >
                        <ExternalLink size={12} /> Abrir arquivo
                      </button>
                    </div>
                  )}
                </div>

                {editingDoc ? (
                  <div className="card-stack">
                    <textarea
                      className="textarea code"
                      value={docDraft}
                      onChange={(e) => setDocDraft(e.target.value)}
                    />
                    <div className="row">
                      <button
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={async () => {
                          await callTool(
                            'director_save_department_doc',
                            {
                              departmentId: selectedDept.id,
                              doc: editingDoc,
                              content: docDraft,
                            },
                            `${editingDoc === 'memory' ? 'MEMORY.md' : 'IDENTITY.md'} salvo!`,
                          );
                          setEditingDoc(null);
                        }}
                      >
                        <Save size={13} /> Salvar no repositório
                      </button>
                      <button className="btn" onClick={() => setEditingDoc(null)}>
                        <X size={13} /> Cancelar
                      </button>
                    </div>
                  </div>
                ) : deptDocTab === 'boundaries' ? (
                  <div className="card-stack">
                    <div>
                      <div style={{ fontWeight: 700, marginBottom: 6, color: 'var(--success)' }}>
                        🟢 Autonomia Livre (pode editar e testar)
                      </div>
                      <div className="chip-list">
                        {selectedDept.ownedPaths.map((p) => (
                          <span key={p} className="chip green">
                            {p}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, marginBottom: 6, color: 'var(--danger)' }}>
                        🔴 Fronteira Protegida (proibido editar sem handoff/Diretor)
                      </div>
                      <div className="chip-list">
                        {selectedDept.restrictedPaths.map((p) => (
                          <span key={p} className="chip red">
                            {p}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <pre className="doc-pre">
                    {deptDocTab === 'memory'
                      ? selectedDocs.memory
                      : deptDocTab === 'identity'
                        ? selectedDocs.identity
                        : selectedDocs.retrospectives}
                  </pre>
                )}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'inbox' && (
          <div className="card-stack">
            <div className="row-between">
              <div>
                <strong style={{ fontSize: 14 }}>Caixa de Entrada do Diretor</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-2)' }}>
                  Perguntas dos departamentos, aprovações de Sprint e propostas de auto-melhoria do{' '}
                  <code>IDENTITY.md</code>.
                </div>
              </div>
              {canMessage && (
                <label className="row" style={{ fontSize: 11.5, color: 'var(--text-2)' }}>
                  <input
                    type="checkbox"
                    checked={notifyOnResolve}
                    onChange={(e) => setNotifyOnResolve(e.target.checked)}
                  />
                  Avisar o agente no chat ao responder
                </label>
              )}
            </div>

            {openInbox.length === 0 ? (
              <div className="empty-state">
                Nenhuma pendência aberta na sua mesa, Diretor. Todos os departamentos estão desbloqueados!
              </div>
            ) : (
              openInbox.map((item) => {
                const dept = deptById.get(item.departmentId);
                return (
                  <div key={item.id} className="panel">
                    <div className="row-between" style={{ marginBottom: 8 }}>
                      <div className="row">
                        <span className="status-pill waiting_director">
                          {item.type === 'self-improvement'
                            ? '🧬 Auto-Melhoria IDENTITY'
                            : item.type === 'approval'
                              ? '🟡 Aprovação'
                              : '❓ Pergunta'}
                        </span>
                        <span className="chip">
                          {dept?.emoji} {dept?.agentName ?? item.departmentId}
                        </span>
                        <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{item.id}</span>
                      </div>
                    </div>

                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>{item.title}</div>
                    <p className="mission-text">{item.summary}</p>

                    {item.proposedIdentityRule && (
                      <div className="proposal-box" style={{ marginBottom: 10 }}>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>
                          Proposta de nova regra permanente para <code>IDENTITY.md</code>:
                        </div>
                        <div>+ {item.proposedIdentityRule}</div>
                      </div>
                    )}

                    {item.options && item.options.length > 0 && (
                      <div className="row" style={{ marginBottom: 10 }}>
                        {item.options.map((opt) => (
                          <button
                            key={opt}
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() =>
                              handleResolveInbox(
                                item,
                                item.type === 'question' ? 'answered' : 'approved',
                                opt,
                              )
                            }
                          >
                            <Check size={12} /> {opt}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="card-stack" style={{ gap: 8 }}>
                      <textarea
                        className="textarea"
                        style={{ minHeight: 54 }}
                        placeholder="Escreva uma resposta ou observação do Diretor..."
                        value={inboxDrafts[item.id] ?? ''}
                        onChange={(e) =>
                          setInboxDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                      />
                      <div className="row">
                        {item.type === 'question' ? (
                          <button
                            className="btn btn-primary"
                            disabled={busy || !(inboxDrafts[item.id] ?? '').trim()}
                            onClick={() => handleResolveInbox(item, 'answered')}
                          >
                            <Send size={13} /> Responder
                          </button>
                        ) : (
                          <>
                            <button
                              className="btn btn-success"
                              disabled={busy}
                              onClick={() => handleResolveInbox(item, 'approved')}
                            >
                              <CheckCircle2 size={13} />{' '}
                              {item.type === 'self-improvement'
                                ? 'Aprovar e aplicar em IDENTITY.md'
                                : 'Aprovar'}
                            </button>
                            <button
                              className="btn btn-danger"
                              disabled={busy}
                              onClick={() => handleResolveInbox(item, 'rejected')}
                            >
                              <ShieldAlert size={13} /> Rejeitar
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {resolvedInbox.length > 0 && (
              <div className="panel" style={{ opacity: 0.82 }}>
                <strong style={{ fontSize: 12.5, display: 'block', marginBottom: 8 }}>
                  Histórico Resolvido ({resolvedInbox.length})
                </strong>
                <div className="card-stack" style={{ gap: 8 }}>
                  {resolvedInbox.map((item) => {
                    const dept = deptById.get(item.departmentId);
                    return (
                      <div
                        key={item.id}
                        style={{
                          padding: 9,
                          borderRadius: 8,
                          background: 'var(--bg-1)',
                          border: '1px solid var(--border-2)',
                        }}
                      >
                        <div className="row-between">
                          <strong>
                            {item.id} · {item.title}
                          </strong>
                          <span className="status-pill">{item.status}</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-2)', marginTop: 4 }}>
                          {dept?.emoji} {dept?.agentName}: {item.directorReply}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'board' && (
          <div className="card-stack">
            <div className="row-between">
              <div className="row">
                <strong style={{ fontSize: 14 }}>Quadro Kanban de Sprints</strong>
                <select
                  className="select"
                  style={{ width: 'auto' }}
                  value={boardDeptFilter}
                  onChange={(e) => setBoardDeptFilter(e.target.value as DepartmentId | 'all')}
                >
                  <option value="all">Todos os departamentos</option>
                  {studio.orgChart.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.emoji} {d.agentName} ({d.id})
                    </option>
                  ))}
                </select>
              </div>
              <button className="btn btn-primary btn-sm" onClick={() => setShowNewTask((v) => !v)}>
                <Plus size={13} /> Nova Tarefa
              </button>
            </div>

            {showNewTask && (
              <form className="panel card-stack" onSubmit={handleCreateTask}>
                <strong style={{ fontSize: 13 }}>Criar Cartão de Tarefa</strong>
                <input
                  className="input"
                  placeholder="Título objetivo da tarefa..."
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  required
                />
                <div className="row">
                  <select
                    className="select"
                    style={{ flex: 1 }}
                    value={newTaskDept}
                    onChange={(e) => setNewTaskDept(e.target.value as DepartmentId)}
                  >
                    {studio.orgChart.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.emoji} {d.agentName} — {d.title}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    style={{ width: 140 }}
                    value={newTaskMilestone}
                    onChange={(e) => setNewTaskMilestone(e.target.value)}
                    placeholder="Milestone"
                  />
                  <select
                    className="select"
                    style={{ width: 120 }}
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
                  >
                    <option value="high">Alta</option>
                    <option value="medium">Média</option>
                    <option value="low">Baixa</option>
                  </select>
                </div>
                <textarea
                  className="textarea"
                  placeholder="Descrição e contexto da tarefa..."
                  value={newTaskDesc}
                  onChange={(e) => setNewTaskDesc(e.target.value)}
                />
                <div className="row">
                  <button className="btn btn-primary" type="submit" disabled={busy}>
                    Criar no Backlog
                  </button>
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setShowNewTask(false)}
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            <div className="kanban-grid">
              {KANBAN_COLUMNS.map((col) => {
                const colTasks = filteredTasks.filter((t) => t.status === col.key);
                return (
                  <div key={col.key} className="kanban-col">
                    <div className="kanban-col-title">
                      <span>{col.label}</span>
                      <span className="badge">{colTasks.length}</span>
                    </div>
                    {colTasks.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: 'var(--text-3)', padding: '8px 2px' }}>
                        Sem tarefas aqui.
                      </div>
                    ) : (
                      colTasks.map((task) => {
                        const dept = deptById.get(task.departmentId);
                        return (
                          <div key={task.id} className="task-card">
                            <div className="row-between">
                              <span className="chip">
                                {dept?.emoji} {dept?.agentName ?? task.departmentId}
                              </span>
                              <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>
                                {task.id} · {task.milestone}
                              </span>
                            </div>
                            <div className="task-title">{task.title}</div>
                            {task.description && <p className="task-desc">{task.description}</p>}
                            <div className="row-between" style={{ marginTop: 2 }}>
                              <select
                                className="select"
                                style={{ width: 'auto', padding: '3px 6px', fontSize: 11 }}
                                value={task.status}
                                onChange={(e) =>
                                  handleMoveTask(task, e.target.value as TaskStatus)
                                }
                              >
                                {KANBAN_COLUMNS.map((c) => (
                                  <option key={c.key} value={c.key}>
                                    {c.label}
                                  </option>
                                ))}
                              </select>
                              <div className="row" style={{ gap: 4 }}>
                                {canMessage && task.status !== 'done' && (
                                  <button
                                    className="btn btn-sm btn-primary"
                                    disabled={busy}
                                    onClick={() => handleDispatchTask(task)}
                                    title={`Despachar para ${dept?.agentName}`}
                                  >
                                    <Play size={11} /> Rodar
                                  </button>
                                )}
                                <button
                                  className="btn btn-sm btn-ghost"
                                  disabled={busy}
                                  onClick={() =>
                                    callTool(
                                      'studio_delete_task',
                                      { taskId: task.id },
                                      `Tarefa ${task.id} removida.`,
                                    )
                                  }
                                  title="Remover tarefa"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'showcases' && (
          <div className="card-stack">
            <div>
              <strong style={{ fontSize: 14 }}>Vitrine de Showcases & Protótipos</strong>
              <div style={{ fontSize: 11.5, color: 'var(--text-2)' }}>
                Entregas, protótipos jogáveis e documentos que os departamentos submeteram para sua revisão.
              </div>
            </div>

            {studio.showcases.length === 0 ? (
              <div className="empty-state">Nenhum Showcase publicado ainda.</div>
            ) : (
              studio.showcases.map((item) => {
                const dept = deptById.get(item.departmentId);
                return (
                  <div key={item.id} className="panel">
                    <div className="row-between" style={{ marginBottom: 8 }}>
                      <div className="row">
                        <span className="chip">
                          {dept?.emoji} {dept?.agentName ?? item.departmentId}
                        </span>
                        <span className="chip">{item.milestone}</span>
                        <span
                          className={`status-pill ${
                            item.status === 'pending_review'
                              ? 'waiting_director'
                              : item.status === 'approved'
                                ? 'working'
                                : 'reviewing'
                          }`}
                        >
                          {item.status === 'pending_review'
                            ? 'Aguardando Diretor'
                            : item.status === 'approved'
                              ? 'Aprovado'
                              : 'Ajustes Solicitados'}
                        </span>
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{item.id}</span>
                    </div>

                    <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 6 }}>{item.title}</div>
                    <p className="mission-text">{item.summary}</p>

                    {item.previewFiles.length > 0 && (
                      <div style={{ marginBottom: 10 }}>
                        <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 5 }}>
                          Arquivos da entrega (clique para abrir):
                        </div>
                        <div className="chip-list">
                          {item.previewFiles.map((file) => (
                            <button
                              key={file}
                              className="chip clickable"
                              onClick={() => openWorkspaceFile(file)}
                            >
                              <FileText size={11} /> {file}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {item.previewUrl && (
                      <div style={{ marginBottom: 10 }}>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => openPreviewUrl(item.previewUrl!)}
                        >
                          <ExternalLink size={12} /> Abrir Preview Jogável ({item.previewUrl})
                        </button>
                      </div>
                    )}

                    {item.directorFeedback && (
                      <div className="hint-banner" style={{ marginBottom: 10 }}>
                        <strong>Feedback registrado:</strong> {item.directorFeedback}
                      </div>
                    )}

                    <div className="card-stack" style={{ gap: 8 }}>
                      <input
                        className="input"
                        placeholder="Feedback do Diretor (opcional ao aprovar, recomendado ao pedir ajustes)..."
                        value={showcaseDrafts[item.id] ?? ''}
                        onChange={(e) =>
                          setShowcaseDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                      />
                      <div className="row">
                        <button
                          className="btn btn-success btn-sm"
                          disabled={busy}
                          onClick={() => handleReviewShowcase(item, 'approved')}
                        >
                          <CheckCircle2 size={13} /> Aprovar Showcase
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          disabled={busy}
                          onClick={() => handleReviewShowcase(item, 'changes_requested')}
                        >
                          Pedir Ajustes
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
