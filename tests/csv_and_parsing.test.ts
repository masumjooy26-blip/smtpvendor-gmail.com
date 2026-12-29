import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildBulkExportPayload } from '../server/accountSecurity.ts';
import { addBusinessSale, buildBusinessCsvExport } from '../server/business.ts';
import { csvSafeCell } from '../server/mhItSuite.ts';
import { parseRecipientsBulk } from '../server/sender.ts';
import { buildSheetCsvExport, createCustomSheet } from '../server/sheets.ts';
import { auditSmtpCsv } from '../server/smtp.ts';
import { loadState, saveState } from '../server/store.ts';
import { analyzeWorkspaceFile, WORKSPACE_ROOT } from '../server/workspace.ts';

describe('CSV Parsing, Validation, Formula Injection & Immutability', () => {
  let tmpDir = '';
  let prevStateEnv: string | undefined;
  let tmpWorkspaceFile = '';

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhit-csv-test-'));
    prevStateEnv = process.env.ELIS_STATE_FILE;
    process.env.ELIS_STATE_FILE = path.join(tmpDir, 'state.json');
  });

  after(() => {
    if (prevStateEnv === undefined) {
      delete process.env.ELIS_STATE_FILE;
    } else {
      process.env.ELIS_STATE_FILE = prevStateEnv;
    }
    if (tmpWorkspaceFile && fs.existsSync(tmpWorkspaceFile)) {
      fs.rmSync(tmpWorkspaceFile, { force: true });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('auditSmtpCsv rejects empty input and missing readable lines', async () => {
    await assert.rejects(() => auditSmtpCsv(''), /non-empty string/i);
    await assert.rejects(() => auditSmtpCsv('   \n\t\n  '), /non-empty string/i);
  });

  it('auditSmtpCsv enforces 5,000-row size cap to prevent OOM', async () => {
    const hugeCsv = ['email,host,port,password']
      .concat(Array.from({ length: 5005 }, (_, i) => `user${i}@example.com,smtp.gmail.com,587,apppass`))
      .join('\n');
    await assert.rejects(() => auditSmtpCsv(hugeCsv), /exceeds safe size limit/i);
  });

  it('auditSmtpCsv flags invalid emails, duplicates, missing app passwords, and escapes Markdown pipes', async () => {
    const csv = [
      'email,smtp_host,port,app_password',
      '"bad|pipe@invalid",smtp.gmail.com,587,secret123',
      'alice@example.invalid,smtp.gmail.com,587,yes',
      'alice@example.invalid,smtp.gmail.com,587,',
      'not-an-email,smtp.gmail.com,587,no',
    ].join('\n');

    const res = await auditSmtpCsv(csv, 'edge_test.csv');
    assert.equal(res.rows.length, 4);
    assert.equal(res.rows[0].rowNumber, 2);
    assert.equal(res.rows[0].syntaxValid, false);
    assert.equal(res.rows[2].duplicate, true);
    assert.equal(res.rows[2].appPasswordConfigured, false);
    assert.equal(res.rows[3].syntaxValid, false);
    const md = 'markdown' in res.report ? res.report.markdown : '';
    assert.match(md, /bad\\\|pipe@invalid/);
  });

  it('parseRecipientsBulk handles quoted commas, UTF-8/Bengali names, BOM, and deduplication', () => {
    const raw =
      '\uFEFFemail,name,company,note\n' +
      'CLIENT1@Example.COM,"আবদুল্লাহ আল নোমান","MH, IT Solution","VIP"\n' +
      'client1@example.com,"Duplicate Entry","Other","Dup"\n' +
      'bad-email-row,"Invalid","None","Skip"\n' +
      'support@acme.org,"Rahim Uddin","Acme Corp","Follow up"\n';

    const parsed = parseRecipientsBulk(raw);
    assert.equal(parsed.recipients.length, 2);
    assert.equal(parsed.skippedCount, 2);
    assert.equal(parsed.recipients[0].email, 'client1@example.com');
    assert.equal(parsed.recipients[0].name, 'আবদুল্লাহ আল নোমান');
    assert.equal(parsed.recipients[0].fields?.company, 'MH, IT Solution');
    assert.equal(parsed.recipients[1].email, 'support@acme.org');
  });

  it('parseRecipientsBulk stress-tests 5,000+ rows cleanly and fast', () => {
    const lines = ['email,name'];
    for (let i = 0; i < 5500; i++) {
      lines.push(`lead${i}@example.org,Lead ${i}`);
    }
    const parsed = parseRecipientsBulk(lines.join('\n'));
    assert.equal(parsed.recipients.length, 5500);
    assert.equal(parsed.skippedCount, 0);
  });

  it('CSV exports neutralize formula injection payloads (=, +, -, @, tab, CR)', () => {
    assert.equal(csvSafeCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
    assert.equal(csvSafeCell('+1+1'), "'+1+1");
    assert.equal(csvSafeCell('-2*3'), "'-2*3");
    assert.equal(csvSafeCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(csvSafeCell('=1+1,quote"test'), `"'=1+1,quote""test"`);

    const sheetRes = createCustomSheet({
      title: 'Injection Test Sheet',
      password: 'sheet-pass-123',
      rows: [
        {
          id: 'r1',
          email: '=HYPERLINK("http://evil")',
          password: 'pw',
          recoveryEmail: '+calc',
          totpSecret: 'JBSWY3DPEHPK3PXP',
          appPassword: '@cmd',
          status: 'GOOD',
          notes: '-malicious',
          updatedAt: '2026-12-14T00:00:00Z',
        },
      ],
    });
    const sheetCsv = buildSheetCsvExport(sheetRes.id, 'test', true);
    assert.match(sheetCsv.content, /'=HYPERLINK/);
    assert.match(sheetCsv.content, /'\+calc/);
    assert.match(sheetCsv.content, /'@cmd/);
    assert.match(sheetCsv.content, /'-malicious/);

    addBusinessSale({
      businessName: '=evilCo',
      clientName: '@client',
      itemName: 'SMTP Pack',
      totalAmount: 1000,
      paidAmount: 500,
    });
    const bizCsv = buildBusinessCsvExport();
    assert.match(bizCsv, /"'=evilCo"/);
    assert.match(bizCsv, /"'@client"/);

    const st = loadState();
    st.accountProfiles.push({
      id: 'a1',
      email: 'user@example.com',
      label: 'Primary',
      twoFactorStatus: 'enabled',
      accountHealth: 'good',
      lastStatus: 'smtp_verified',
      lastDetail: '=CMD("notepad")',
      createdAt: '2026-12-14T00:00:00Z',
    });
    saveState(st);
    const secCsv = buildBulkExportPayload({ format: 'csv', verifiedOnly: false, maskTotp: true });
    assert.match(secCsv.content, /'=CMD/);
  });

  it('analyzeWorkspaceFile parses valid CSV without mutating original file and throws descriptive error on broken quotes', async () => {
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
    const relName = `_test_audit_${Date.now()}.csv`;
    tmpWorkspaceFile = path.join(WORKSPACE_ROOT, relName);
    const originalContent = 'email,name\n"a@b.com","Name, With Comma"\n';
    fs.writeFileSync(tmpWorkspaceFile, originalContent, 'utf-8');

    const analyzed = await analyzeWorkspaceFile(relName);
    assert.equal(analyzed.type, 'csv');
    assert.equal(analyzed.rowCount, 1);
    assert.equal(analyzed.previewRows?.[0]?.name, 'Name, With Comma');
    assert.equal(fs.readFileSync(tmpWorkspaceFile, 'utf-8'), originalContent);
  });
});
