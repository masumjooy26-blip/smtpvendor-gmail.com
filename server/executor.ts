import { addHistoryLog, loadState, saveState } from './store.ts';
import { dispatchToWindowsBridge } from './system.ts';
import {
  deleteWorkspaceFiles,
  organizeWorkspaceByType,
  runWorkspacePythonBot,
} from './workspace.ts';

export async function resolveApprovalDecision(id: string, decision: 'approve' | 'reject') {
  const state = loadState();
  const item = state.approvals.find((a) => a.id === id);
  if (!item) {
    throw new Error('Approval item not found.');
  }
  if (item.status !== 'pending') {
    throw new Error('Approval item already resolved.');
  }

  item.status = decision === 'approve' ? 'approved' : 'rejected';
  item.resolvedAt = new Date().toISOString();
  saveState(state);

  if (decision === 'reject') {
    addHistoryLog({
      category: 'security',
      action: `Rejected: ${item.title}`,
      detail: 'Operator declined pending approval',
      status: 'warning',
    });
    return { approval: item, executed: false, executionResult: { status: 'rejected' } };
  }

  let executionResult: Record<string, unknown> = { status: 'approved' };

  if (item.actionType === 'file_organize') {
    executionResult = organizeWorkspaceByType();
  } else if (item.actionType === 'file_delete' || item.actionType === 'file_deduplicate') {
    const paths = Array.isArray(item.payload?.paths) ? item.payload.paths.map(String) : [];
    executionResult = deleteWorkspaceFiles(paths, item.title);
  } else if (item.actionType === 'python_bot') {
    const targetPath = String(item.payload?.path || '').trim();
    const botArgs = Array.isArray(item.payload?.args) ? item.payload.args.map(String) : [];
    const background = Boolean(item.payload?.background);
    const location = String(item.payload?.location || 'workspace');
    if (location === 'laptop') {
      const bridgeRes = await dispatchToWindowsBridge(
        { action: 'run_python_bot', path: targetPath, args: botArgs, background },
        28000
      );
      executionResult = {
        bridgeExecuted: bridgeRes.ok,
        bridgeResponse: bridgeRes.response,
        error: bridgeRes.error,
      };
      addHistoryLog({
        category: 'system',
        action: bridgeRes.ok ? `Laptop Python Bot Run: ${targetPath}` : `Python Bot Bridge Offline: ${targetPath}`,
        detail: bridgeRes.ok ? JSON.stringify(bridgeRes.response).slice(0, 140) : bridgeRes.error || '',
        status: bridgeRes.ok ? 'success' : 'warning',
      });
    } else {
      executionResult = await runWorkspacePythonBot(targetPath, botArgs);
    }
  } else if (item.actionType === 'open_laptop_file') {
    const targetPath = String(item.payload?.path || '').trim();
    const bridgeRes = await dispatchToWindowsBridge({ action: 'open_file', path: targetPath });
    executionResult = {
      bridgeExecuted: bridgeRes.ok,
      bridgeResponse: bridgeRes.response,
      error: bridgeRes.error,
    };
    addHistoryLog({
      category: 'system',
      action: bridgeRes.ok ? `Opened Laptop File: ${targetPath}` : `Open File Bridge Offline`,
      detail: bridgeRes.ok ? targetPath : bridgeRes.error || '',
      status: bridgeRes.ok ? 'success' : 'warning',
    });
  } else if (item.actionType === 'pc_command') {
    const command = String(item.payload?.command || '').trim();
    const cmdArgs = Array.isArray(item.payload?.args) ? item.payload.args.map(String) : [];
    const bridgeRes = await dispatchToWindowsBridge(
      { action: 'run_command', command, args: cmdArgs },
      22000
    );
    executionResult = {
      bridgeExecuted: bridgeRes.ok,
      bridgeResponse: bridgeRes.response,
      error: bridgeRes.error,
    };
    addHistoryLog({
      category: 'system',
      action: bridgeRes.ok ? `PC Command Ran: ${command}` : `PC Command Bridge Offline: ${command}`,
      detail: bridgeRes.ok ? JSON.stringify(bridgeRes.response).slice(0, 140) : bridgeRes.error || '',
      status: bridgeRes.ok ? 'success' : 'warning',
    });
  } else if (item.actionType === 'pc_power' || item.actionType === 'app_control') {
    const bridgePayload =
      item.actionType === 'pc_power'
        ? { action: 'power', mode: item.payload?.mode }
        : { action: item.payload?.action, app: item.payload?.app };

    const bridgeRes = await dispatchToWindowsBridge(bridgePayload);
    executionResult = {
      bridgeTarget: state.desktopTargetPath,
      approvedPayload: item.payload,
      bridgeExecuted: bridgeRes.ok,
      bridgeResponse: bridgeRes.response,
      note: bridgeRes.ok
        ? `Executed live on Windows 11 Bridge: ${JSON.stringify(bridgeRes.response)}`
        : bridgeRes.error,
    };
    addHistoryLog({
      category: 'system',
      action: bridgeRes.ok
        ? `Executed on Windows Bridge: ${item.title}`
        : `Approved (Bridge Offline): ${item.title}`,
      detail: bridgeRes.ok
        ? `Live Windows execution succeeded (${JSON.stringify(bridgeRes.response)})`
        : bridgeRes.error || `Target: ${state.desktopTargetPath}`,
      status: bridgeRes.ok ? 'success' : 'warning',
    });
  } else {
    addHistoryLog({
      category: 'security',
      action: `Approved: ${item.title}`,
      detail: item.description,
      status: 'success',
    });
  }

  return { approval: item, executed: true, executionResult };
}
