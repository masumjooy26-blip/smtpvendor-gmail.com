import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  getDataVaultAccounts,
  registerAccountsFromRawText,
} from '../server/dataVault.ts';
import { reliabilityEngine } from '../server/reliabilityEngine.ts';
import { loadState, saveState } from '../server/store.ts';

describe('Persistence, Crash Recovery (.bak & Checkpoints) & Reliability Engine', () => {
  let tmpDir = '';
  let prevStateEnv: string | undefined;
  let prevVaultEnv: string | undefined;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhit-rel-test-'));
    prevStateEnv = process.env.ELIS_STATE_FILE;
    prevVaultEnv = process.env.MH_VAULT_FILE;
    process.env.ELIS_STATE_FILE = path.join(tmpDir, 'state.json');
    process.env.MH_VAULT_FILE = path.join(tmpDir, 'mh_data_vault.json');
  });

  after(() => {
    if (prevStateEnv === undefined) {
      delete process.env.ELIS_STATE_FILE;
    } else {
      process.env.ELIS_STATE_FILE = prevStateEnv;
    }
    if (prevVaultEnv === undefined) {
      delete process.env.MH_VAULT_FILE;
    } else {
      process.env.MH_VAULT_FILE = prevVaultEnv;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('BUG-001 Regression: loadState() recovers from state.json.bak if primary state.json is corrupted', () => {
    const s1 = loadState();
    s1.aiMemoryNotes = ['Note-One'];
    saveState(s1);

    const s2 = loadState();
    s2.aiMemoryNotes = ['Note-One', 'Note-Two-Backup'];
    saveState(s2);

    // Corrupt primary state.json to simulate sudden power loss / truncated write
    fs.writeFileSync(process.env.ELIS_STATE_FILE!, '{"corrupted": [true', 'utf-8');
    const recovered = loadState();
    assert.ok(recovered.aiMemoryNotes?.includes('Note-One'));

    // Save a clean version and verify it recovers exact previous snapshot
    const s3 = loadState();
    s3.aiMemoryNotes = ['Recovered-Exact-Snapshot'];
    saveState(s3);
    saveState({ ...s3, aiMemoryNotes: ['Recovered-Exact-Snapshot', 'Extra'] });
    fs.writeFileSync(process.env.ELIS_STATE_FILE!, 'CORRUPT_DATA', 'utf-8');
    const finalRecovered = loadState();
    assert.ok(finalRecovered.aiMemoryNotes?.includes('Recovered-Exact-Snapshot'));
  });

  it('BUG-001 Regression: dataVault recovers registered accounts from .bak if vault JSON corrupts', () => {
    registerAccountsFromRawText('vault1@example.com|pass1234\nvault2@example.com|pass5678');
    registerAccountsFromRawText('vault3@example.com|pass9999');

    fs.writeFileSync(process.env.MH_VAULT_FILE!, '{truncated-json', 'utf-8');
    const accounts = getDataVaultAccounts();
    assert.ok(accounts.some((a) => a.email === 'vault1@example.com'));
    assert.ok(accounts.some((a) => a.email === 'vault2@example.com'));
  });

  it('reliabilityEngine classifies permanent vs transient errors accurately', () => {
    const permAuth = reliabilityEngine.classifyError('535 5.7.8 Authentication failed: Invalid login');
    assert.equal(permAuth.isPermanent, true);
    assert.equal(permAuth.isTransient, false);

    const permSsrf = reliabilityEngine.classifyError('SMTP host "127.0.0.1" is blocked for security');
    assert.equal(permSsrf.isPermanent, true);

    const transTimeout = reliabilityEngine.classifyError('Connection timed out (ETIMEDOUT)');
    assert.equal(transTimeout.isPermanent, false);
    assert.equal(transTimeout.isTransient, true);

    const retryDecision = reliabilityEngine.handleTaskFailure({
      kind: 'smtp',
      taskId: 'test_transient_task_1',
      rawLine: 'smtp.example.org|user|***',
      error: 'Connection reset by peer (ECONNRESET)',
    });
    assert.equal(retryDecision.shouldRetry, true);
    assert.ok(retryDecision.retryDelayMs > 0);
  });

  it('reliabilityEngine saves SHA-256 checkpoint + backup and self-heals on corruption', () => {
    const saved = reliabilityEngine.createCheckpointAtomic({
      jobId: 'job_test_audit',
      kind: 'general',
      state: 'RUNNING',
      total: 100,
      done: 50,
      ok: 45,
      fail: 5,
      pending: 50,
      currentTask: 'task_50',
      completedIds: ['0', '1', '2'],
      payload: { checkpointMarker: 'audit-50' },
    });
    assert.equal(saved.backupSaved, true);
    assert.equal(fs.existsSync(saved.checkpointPath), true);

    const verified = reliabilityEngine.readAndVerifyCheckpoint<{ checkpointMarker: string }>('general');
    assert.equal(verified.valid, true);
    assert.equal(verified.restoredFromBackup, false);
    assert.equal(verified.data?.checkpointMarker, 'audit-50');

    // Corrupt latest checkpoint file to trigger self-healing restore from backup
    fs.writeFileSync(saved.checkpointPath, '{"tampered": true}', 'utf-8');
    const healed = reliabilityEngine.readAndVerifyCheckpoint<{ checkpointMarker: string }>('general');
    assert.equal(healed.valid, true);
    assert.equal(healed.restoredFromBackup, true);
    assert.equal(healed.data?.checkpointMarker, 'audit-50');
  });
});
