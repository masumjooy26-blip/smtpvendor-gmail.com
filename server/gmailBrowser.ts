import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright-core';
import { resolveWritableDirectory } from './core/config.ts';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function computeTotpNow(rawSecret: string): { code: string; secondsRemaining: number } {
  const cleaned = rawSecret.toUpperCase().replace(/[\s\-=]+/g, '');
  if (!cleaned) {
    throw new Error('Base32 2FA secret key is empty.');
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error('Invalid Base32 2FA secret key (use A-Z and 2-7).');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bytes.length === 0) {
    throw new Error('Base32 2FA secret key is too short.');
  }
  const key = Buffer.from(bytes);
  const stepSeconds = 30;
  const epochSec = Math.floor(Date.now() / 1000);
  const counter = Math.floor(epochSec / stepSeconds);
  const secondsRemaining = stepSeconds - (epochSec % stepSeconds);

  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const code = String(binary % 1_000_000).padStart(6, '0');
  return { code, secondsRemaining };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getPlaywrightSearchRoots(): string[] {
  const uidTag = typeof process.getuid === 'function' ? String(process.getuid()) : 'app';
  return Array.from(
    new Set(
      [
        process.env.PLAYWRIGHT_BROWSERS_PATH,
        '/ms-playwright',
        path.join(process.env.HOME || '/root', '.cache/ms-playwright'),
        '/www-data-home/.cache/ms-playwright',
        path.join(os.tmpdir(), 'ms-playwright'),
        path.join(os.tmpdir(), `mit_control_center_${uidTag}`, 'ms-playwright'),
      ].filter((p): p is string => Boolean(p && p.trim()))
    )
  );
}

function findPlaywrightExecutable(): { executablePath?: string; channel?: 'chrome' | 'msedge' } {
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH && fs.existsSync(process.env.PLAYWRIGHT_EXECUTABLE_PATH)) {
    return { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH };
  }

  // Linux Cloud Run / container pre-installed or runtime-cached Chromium binary
  const msPlaywrightRoots = getPlaywrightSearchRoots();
  for (const root of msPlaywrightRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const dirs = fs.readdirSync(root).sort().reverse();
      for (const dir of dirs) {
        const fullChrome = path.join(root, dir, 'chrome-linux', 'chrome');
        if (fs.existsSync(fullChrome)) return { executablePath: fullChrome };
        const chrome64 = path.join(root, dir, 'chrome-linux64', 'chrome');
        if (fs.existsSync(chrome64)) return { executablePath: chrome64 };
        const headlessShell = path.join(root, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
        if (fs.existsSync(headlessShell)) return { executablePath: headlessShell };
        const directHeadless = path.join(root, dir, 'chrome-headless-shell');
        if (fs.existsSync(directHeadless)) return { executablePath: directHeadless };
      }
    } catch {
      // ignore
    }
  }

  const systemCandidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const candidate of systemCandidates) {
    if (fs.existsSync(candidate)) {
      return { executablePath: candidate };
    }
  }

  if (process.platform === 'win32') {
    return { channel: 'chrome' };
  }
  return {};
}

export function isPlaywrightBrowserReady(): boolean {
  const found = findPlaywrightExecutable();
  return Boolean(found.executablePath || found.channel);
}

let chromiumInstallPromise: Promise<string | null> | null = null;

export async function ensurePlaywrightChromiumInstalled(
  onStage?: (stage: string) => void
): Promise<string | null> {
  const existing = findPlaywrightExecutable();
  if (existing.executablePath) {
    return existing.executablePath;
  }
  if (process.platform === 'win32') {
    return null;
  }

  if (!chromiumInstallPromise) {
    chromiumInstallPromise = (async () => {
      const cliPath = path.resolve(process.cwd(), 'node_modules/playwright-core/cli.js');
      if (!fs.existsSync(cliPath)) {
        return null;
      }

      const preferredCache =
        process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() ||
        path.join(process.env.HOME || os.tmpdir(), '.cache/ms-playwright');
      const writableCacheDir = resolveWritableDirectory(preferredCache, 'ms-playwright');

      await new Promise<void>((resolve, reject) => {
        execFile(
          process.execPath,
          [cliPath, 'install', 'chromium-headless-shell'],
          {
            env: {
              ...process.env,
              PLAYWRIGHT_BROWSERS_PATH: writableCacheDir,
            },
            timeout: 180_000,
            maxBuffer: 10 * 1024 * 1024,
          },
          (err, _stdout, stderr) => {
            if (err) {
              reject(new Error(stderr?.trim() || err.message));
              return;
            }
            resolve();
          }
        );
      });

      process.env.PLAYWRIGHT_BROWSERS_PATH = writableCacheDir;
      const installed = findPlaywrightExecutable();
      return installed.executablePath || null;
    })().finally(() => {
      chromiumInstallPromise = null;
    });
  }

  onStage?.('Installing Headless Chrome Engine (first cloud run, ~10s)...');
  return chromiumInstallPromise;
}

export interface GmailBrowserChallengePrompt {
  challengeId: string;
  email: string;
  challengeKind: 'image_captcha' | 'interactive_challenge';
  promptText: string;
  imageBase64?: string;
  url: string;
}

export interface GmailBrowserChallengeResponse {
  action: 'submit' | 'skip' | 'refresh';
  captchaText?: string;
}

export interface GmailBrowserCheckInput {
  email: string;
  password?: string;
  totpSecret?: string;
  recoveryEmail?: string;
  newPassword?: string;
  autoSetup2fa?: boolean;
  skipPasswordPageCheck?: boolean;
  skipCaptchaImmediately?: boolean;
  signal?: AbortSignal;
  onStage?: (stage: string) => void;
  onChallengeRequired?: (
    challenge: GmailBrowserChallengePrompt
  ) => Promise<GmailBrowserChallengeResponse>;
}

export interface GmailBrowserCheckResult {
  accountHealth: 'good' | 'bad' | 'challenge' | 'unknown';
  loginVerified: boolean;
  passwordStatus: 'valid' | 'wrong' | 'changed_previously' | 'updated_now' | 'missing' | 'unknown';
  passwordChangeInfo: string;
  twoFaVerified: boolean;
  twoFaStatus:
    | 'verified_live'
    | 'setup_now'
    | 'setup_blocked'
    | 'mismatch'
    | 'missing'
    | 'invalid_key'
    | 'code_generated_only'
    | 'not_prompted'
    | 'unknown';
  twoFaCheckDetail: string;
  totpCode: string;
  totpValid: boolean;
  stageLabel: string;
  detail: string;
  updatedPassword?: string;
  updatedTotpSecret?: string;
  errors: string[];
  latencyMs: number;
}

function buildMatchingUserAgent(browser: Browser): {
  userAgent: string;
  platform: string;
  platformVersion: string;
  brands: Array<{ brand: string; version: string }>;
  fullVersionList: Array<{ brand: string; version: string }>;
} {
  const rawVer = (browser.version() || '155.0.8059.12').trim();
  const fullVersion = /^\d+\.\d+\.\d+\.\d+$/.test(rawVer) ? rawVer : '155.0.8059.12';
  const major = fullVersion.split('.')[0] || '155';

  if (process.platform === 'win32') {
    return {
      userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
      platform: 'Windows',
      platformVersion: '15.0.0',
      brands: [
        { brand: 'Google Chrome', version: major },
        { brand: 'Chromium', version: major },
        { brand: 'Not/A)Brand', version: '8' },
      ],
      fullVersionList: [
        { brand: 'Google Chrome', version: fullVersion },
        { brand: 'Chromium', version: fullVersion },
        { brand: 'Not/A)Brand', version: '8.0.0.0' },
      ],
    };
  }

  return {
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    platform: 'Linux',
    platformVersion: '6.8.0',
    brands: [
      { brand: 'Google Chrome', version: major },
      { brand: 'Chromium', version: major },
      { brand: 'Not/A)Brand', version: '8' },
    ],
    fullVersionList: [
      { brand: 'Google Chrome', version: fullVersion },
      { brand: 'Chromium', version: fullVersion },
      { brand: 'Not/A)Brand', version: '8.0.0.0' },
    ],
  };
}

async function setupStealthContext(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const uaInfo = buildMatchingUserAgent(browser);
  const context = await browser.newContext({
    userAgent: uaInfo.userAgent,
    viewport: { width: 1366, height: 768 },
    locale: 'en-US',
    timezoneId: 'America/New_York',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);

  // Abort heavy media/font downloads while preserving images, CSS, JS, and XHR for CAPTCHA & Google flows
  await page.route('**/*', (route) => {
    const rType = route.request().resourceType();
    if (rType === 'media' || rType === 'font') {
      void route.abort();
      return;
    }
    void route.continue();
  });

  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.setUserAgentOverride', {
    userAgent: uaInfo.userAgent,
    acceptLanguage: 'en-US,en;q=0.9',
    platform: uaInfo.platform,
    userAgentMetadata: {
      brands: uaInfo.brands,
      fullVersionList: uaInfo.fullVersionList,
      platform: uaInfo.platform,
      platformVersion: uaInfo.platformVersion,
      architecture: 'x86',
      model: '',
      mobile: false,
    },
  });

  await context.addInitScript(`
    try {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
      Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
      Object.defineProperty(navigator, 'platform', { get: () => ${JSON.stringify(uaInfo.platform === 'Windows' ? 'Win32' : 'Linux x86_64')} });
      Object.defineProperty(navigator, 'plugins', { get: () => [{ name: 'PDF Viewer' }] });
      window.chrome = { runtime: {}, loadTimes: function(){}, csi: function(){}, app: {} };
    } catch (e) {}
  `);

  return { context, page };
}

async function readPageText(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => document.body?.innerText || '');
  } catch {
    return '';
  }
}

function extractPasswordChangedLine(bodyText: string): string {
  const lines = bodyText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const match = lines.find((l) => /password was changed/i.test(l));
  return match || 'Your password was changed recently (old password)';
}

function formatPasswordChangedShort(bodyText: string): { stageLabel: string; message: string } {
  const fullLine = extractPasswordChangedLine(bodyText);
  const match = fullLine.match(
    /password was changed\s+([0-9]+\s+(?:minute|minutes|hour|hours|day|days|week|weeks|month|months|year|years)\s+ago|less than [^.\n\r]+ago|yesterday|today)/i
  );
  if (match?.[1]) {
    return {
      stageLabel: `${match[1].trim().toUpperCase()} PASSWORD`,
      message: fullLine,
    };
  }
  return {
    stageLabel: 'PW CHANGED (OLD)',
    message: fullLine,
  };
}

function classifyChallengeLabel(url: string, bodyText: string): string {
  const lower = bodyText.toLowerCase();
  if (lower.includes('wrong password') || lower.includes('incorrect password')) {
    return 'WRONG PASSWORD';
  }
  if (lower.includes('too many failed attempts') || lower.includes('unavailable because of too many')) {
    return 'TOO MANY ATTEMPTS';
  }
  if (lower.includes('scan') && lower.includes('qr')) return 'SCAN QR CODE';
  if (
    url.includes('/challenge/dp') ||
    lower.includes('check your phone') ||
    lower.includes('tap yes') ||
    lower.includes('youtube app')
  ) {
    return 'CHECK YOUR PHONE';
  }
  if (url.includes('/challenge/pk') || url.includes('/challenge/sk') || lower.includes('passkey')) {
    return 'PASSKEY / SECURITY KEY';
  }
  if (
    url.includes('/challenge/ipp') ||
    url.includes('/challenge/iap') ||
    lower.includes('phone verification') ||
    lower.includes('enter a phone number') ||
    lower.includes('get a verification code at') ||
    (lower.includes('phone') && (lower.includes('text') || lower.includes('call') || lower.includes('number')))
  ) {
    return 'PHONE VERIFICATION';
  }
  if (url.includes('/challenge/kpe') || lower.includes('confirm your recovery email')) {
    return 'RECOVERY PROMPT';
  }
  if (lower.includes("couldn't sign you in") || lower.includes('couldn’t sign you in')) {
    return "COULDN'T SIGN YOU IN";
  }
  if (url.includes('/challenge/')) {
    return 'GOOGLE CHALLENGE';
  }
  return 'UNVERIFIED CHECKPOINT';
}

function isSignedInGoogleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'myaccount.google.com') return true;
    if (parsed.hostname === 'mail.google.com') return true;
    if (
      parsed.hostname === 'accounts.google.com' &&
      (parsed.pathname.includes('ManageAccount') || parsed.pathname.includes('/b/0/'))
    ) {
      return true;
    }
    if (parsed.hostname === 'gds.google.com') return true;
    return false;
  } catch {
    return false;
  }
}

async function dismissPostLoginInterstitials(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const url = page.url();
    if (url.includes('myaccount.google.com')) return;
    const text = (await readPageText(page)).toLowerCase();
    if (text.includes('not now') || text.includes('skip') || text.includes('cancel')) {
      const btn = page
        .locator('button:has-text("Not now"), button:has-text("Skip"), button:has-text("Done"), button:has-text("Cancel")')
        .first();
      if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click().catch(() => {});
        await sleep(600);
        continue;
      }
    }
    break;
  }
}

async function extractGoogleErrorBanner(page: Page): Promise<string> {
  const errText = await page
    .locator('[aria-live="assertive"]:visible, [role="alert"]:visible, [jsname="B34EJ"]:visible')
    .first()
    .innerText()
    .catch(() => '');
  return errText.replace(/\s+/g, ' ').trim();
}

async function detectVisibleCaptcha(page: Page): Promise<{
  detected: boolean;
  kind: 'image_captcha' | 'interactive_challenge';
  hasTextInput: boolean;
  promptText: string;
  imageBase64?: string;
  imageSrc?: string;
}> {
  const captchaImg = page
    .locator(
      '#captchaimg:visible, img[alt*="CAPTCHA" i]:visible, img[src*="Captcha" i]:visible, img[src*="/captcha" i]:visible'
    )
    .first();
  const imgCount = await captchaImg.count().catch(() => 0);
  const caInputCount = await page
    .locator(
      'input#ca:visible, input[name="ca"]:visible, input[aria-label*="text you hear or see" i]:visible, input[aria-label*="type the text" i]:visible'
    )
    .count()
    .catch(() => 0);
  const recaptchaFrameCount = await page
    .locator('iframe[src*="recaptcha" i]:visible, div.g-recaptcha:visible')
    .count()
    .catch(() => 0);
  const bodyText = await readPageText(page);
  const lower = bodyText.toLowerCase();

  const hasTextCaptcha =
    imgCount > 0 ||
    caInputCount > 0 ||
    lower.includes('type the text you hear or see') ||
    (lower.includes('captcha') && (lower.includes('enter the text') || lower.includes('type the characters')));

  if (!hasTextCaptcha && recaptchaFrameCount === 0) {
    return { detected: false, kind: 'image_captcha', hasTextInput: false, promptText: '' };
  }

  let imageSrc = '';
  let imageBase64: string | undefined;
  try {
    if (imgCount > 0) {
      // Wait briefly for the CAPTCHA image to actually finish downloading so screenshot is never blank
      await captchaImg
        .evaluate(
          (el) =>
            new Promise<void>((resolve) => {
              const img = el as HTMLImageElement;
              if (img.complete && img.naturalWidth > 0) {
                resolve();
                return;
              }
              const timer = setTimeout(resolve, 2500);
              img.addEventListener(
                'load',
                () => {
                  clearTimeout(timer);
                  resolve();
                },
                { once: true }
              );
              img.addEventListener(
                'error',
                () => {
                  clearTimeout(timer);
                  resolve();
                },
                { once: true }
              );
            })
        )
        .catch(() => {});
      imageSrc = await captchaImg.getAttribute('src').catch(() => '') || '';
      const buf = await captchaImg.screenshot({ type: 'png', timeout: 4000 });
      imageBase64 = `data:image/png;base64,${buf.toString('base64')}`;
    } else if (recaptchaFrameCount > 0) {
      const buf = await page.screenshot({ type: 'png', timeout: 4000 });
      imageBase64 = `data:image/png;base64,${buf.toString('base64')}`;
    } else {
      const buf = await page.screenshot({ type: 'png', timeout: 4000 });
      imageBase64 = `data:image/png;base64,${buf.toString('base64')}`;
    }
  } catch {
    imageBase64 = undefined;
  }

  const assertive = await extractGoogleErrorBanner(page);
  const heading = await page
    .locator('h1:visible, [role="heading"]:visible')
    .first()
    .innerText()
    .catch(() => '');
  const fallbackPrompt =
    recaptchaFrameCount > 0 && imgCount === 0
      ? 'Google reCAPTCHA verification required (click Refresh or Skip if image text is not available)'
      : 'Type the text you see in the CAPTCHA image';
  const promptText = [heading, assertive, fallbackPrompt]
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' — ');

  return {
    detected: true,
    kind:
      (recaptchaFrameCount > 0 && imgCount === 0) || caInputCount === 0
        ? 'interactive_challenge'
        : 'image_captcha',
    hasTextInput: caInputCount > 0,
    promptText,
    imageBase64,
    imageSrc,
  };
}

async function waitForCaptchaOutcome(
  page: Page,
  prevCaptchaSrc: string,
  prevUrl: string,
  signal?: AbortSignal,
  maxWaitMs = 8000
): Promise<'cleared' | 'new_captcha'> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Aborted by operator');
    const url = page.url();
    if (isSignedInGoogleUrl(url)) return 'cleared';

    const pwVis = await page.locator('input[name="Passwd"]:visible').count().catch(() => 0);
    if (pwVis > 0) return 'cleared';

    const totpVis = await page
      .locator('input[name="totpPin"]:visible, input#totpPin:visible, input[type="tel"][aria-label*="code" i]:visible')
      .count()
      .catch(() => 0);
    if (totpVis > 0 || url.includes('/challenge/totp')) return 'cleared';

    const captchaImg = page
      .locator('#captchaimg:visible, img[alt*="CAPTCHA" i]:visible, img[src*="Captcha" i]:visible')
      .first();
    const imgCount = await captchaImg.count().catch(() => 0);
    const bodyText = await readPageText(page);
    const lower = bodyText.toLowerCase();

    if (
      url !== prevUrl &&
      imgCount === 0 &&
      !lower.includes('type the text you hear or see') &&
      !lower.includes('captcha')
    ) {
      return 'cleared';
    }

    if (imgCount > 0) {
      const nextSrc = (await captchaImg.getAttribute('src').catch(() => '')) || '';
      const errBanner = await extractGoogleErrorBanner(page);
      if ((prevCaptchaSrc && nextSrc && nextSrc !== prevCaptchaSrc) || /wrong|incorrect|try again|match/i.test(errBanner)) {
        return 'new_captcha';
      }
    } else if (
      lower.includes('wrong password') ||
      lower.includes('couldn\'t find') ||
      lower.includes('couldn’t find') ||
      lower.includes('disabled') ||
      lower.includes('2-step verification') ||
      lower.includes('confirm your recovery email')
    ) {
      return 'cleared';
    }

    await sleep(220);
  }
  const finalCheck = await detectVisibleCaptcha(page);
  return finalCheck.detected ? 'new_captcha' : 'cleared';
}

async function attemptInteractiveCaptchaResolution(
  page: Page,
  input: GmailBrowserCheckInput,
  submitButtonSelector: string
): Promise<'resolved' | 'skipped' | 'failed' | 'not_supported' | 'interactive_blocked'> {
  if (input.skipCaptchaImmediately || !input.onChallengeRequired) {
    return 'not_supported';
  }

  let extraNote = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (input.signal?.aborted) throw new Error('Aborted by operator');
    const captchaInfo = await detectVisibleCaptcha(page);
    if (!captchaInfo.detected) {
      return 'resolved';
    }
    // Non-text challenges (e.g. "Verify it's you" / reCAPTCHA frame with no text input box) cannot be answered via text prompt — report immediately instead of blocking the queue.
    if (captchaInfo.kind === 'interactive_challenge' || !captchaInfo.hasTextInput) {
      return 'interactive_blocked';
    }

    const promptText = extraNote
      ? `${extraNote} — ${captchaInfo.promptText}`
      : captchaInfo.promptText;
    input.onStage?.(`Waiting for CAPTCHA Input (Attempt ${attempt}/3)`);
    const response = await input.onChallengeRequired({
      challengeId: `cap_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      email: input.email,
      challengeKind: captchaInfo.kind,
      promptText,
      imageBase64: captchaInfo.imageBase64,
      url: page.url(),
    });

    if (input.signal?.aborted) throw new Error('Aborted by operator');

    if (response.action === 'refresh') {
      extraNote = 'Refreshed CAPTCHA image';
      const refreshBtn = page
        .locator('button[aria-label*="new" i]:visible, button:has-text("Try another"):visible, button[jsname*="captcha" i]:visible')
        .first();
      if ((await refreshBtn.count()) > 0) {
        await refreshBtn.click().catch(() => {});
        await sleep(800);
      } else {
        await sleep(300);
      }
      attempt = Math.max(0, attempt - 1);
      continue;
    }

    const answer = String(response.captchaText || '').trim();
    if (response.action === 'skip' || !answer) {
      return 'skipped';
    }

    input.onStage?.('Submitting CAPTCHA Verification');
    const caInput = page
      .locator(
        'input#ca:visible, input[name="ca"]:visible, input[aria-label*="text you hear or see" i]:visible, input[aria-label*="type the text" i]:visible, input[type="text"]:visible'
      )
      .first();
    if ((await caInput.count()) === 0) {
      return 'failed';
    }

    const prevUrl = page.url();
    const prevSrc = captchaInfo.imageSrc || '';

    await caInput.click();
    await caInput.fill('');
    await page.keyboard.type(answer, { delay: 12 });
    const nextBtn = page.locator(submitButtonSelector).first();
    if ((await nextBtn.count()) > 0 && (await nextBtn.isVisible().catch(() => false))) {
      await nextBtn.click().catch(async () => {
        await caInput.press('Enter').catch(() => {});
      });
    } else {
      await caInput.press('Enter').catch(() => {});
    }

    const outcome = await waitForCaptchaOutcome(page, prevSrc, prevUrl, input.signal, 8500);
    if (outcome === 'cleared') {
      return 'resolved';
    }
    extraNote = 'Previous CAPTCHA did not match — please type the new characters';
  }

  return 'failed';
}

function extractValidBase32Candidate(rawText: string): string | null {
  const candidates = rawText.match(/[A-Za-z2-7]{4}(?:[\s-]+[A-Za-z2-7]{4}){3,7}|[A-Za-z2-7]{16,32}/g) || [];
  for (const cand of candidates) {
    const cleaned = cand.toUpperCase().replace(/[\s\-=]+/g, '');
    if (cleaned.length >= 16 && cleaned.length <= 64 && /^[A-Z2-7]+$/.test(cleaned)) {
      try {
        computeTotpNow(cleaned);
        return cleaned;
      } catch {
        // continue
      }
    }
  }
  return null;
}

export async function launchGmailBrowser(options?: {
  onStage?: (stage: string) => void;
}): Promise<Browser> {
  let loc = findPlaywrightExecutable();
  if (!loc.executablePath && !loc.channel) {
    await ensurePlaywrightChromiumInstalled(options?.onStage);
    loc = findPlaywrightExecutable();
  }

  const args = [
    '--no-sandbox',
    '--disable-blink-features=AutomationControlled',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
  ];

  try {
    return await chromium.launch({
      ...loc,
      headless: true,
      args,
    });
  } catch (err) {
    if (loc.channel === 'chrome') {
      try {
        return await chromium.launch({
          channel: 'msedge',
          headless: true,
          args,
        });
      } catch (edgeErr) {
        const msg = edgeErr instanceof Error ? edgeErr.message : String(edgeErr);
        throw new Error(`Browser launch failed (Chrome/Edge missing or unreadable): ${msg}`);
      }
    }

    const msg = err instanceof Error ? err.message : String(err);
    if (
      process.platform !== 'win32' &&
      (/Executable doesn't exist/i.test(msg) || /ENOENT/i.test(msg) || !loc.executablePath)
    ) {
      try {
        const downloadedPath = await ensurePlaywrightChromiumInstalled(options?.onStage);
        if (downloadedPath) {
          return await chromium.launch({
            executablePath: downloadedPath,
            headless: true,
            args,
          });
        }
      } catch (installErr) {
        const installMsg = installErr instanceof Error ? installErr.message : String(installErr);
        throw new Error(
          `Headless Chromium launch & auto-install failed — ${installMsg}`
        );
      }
    }

    throw new Error(
      `Headless Chromium launch failed — verify Chrome/Playwright Chromium binary is installed (${msg})`
    );
  }
}

export async function checkGmailAccountWithBrowser(
  browser: Browser,
  input: GmailBrowserCheckInput
): Promise<GmailBrowserCheckResult> {
  const start = Date.now();
  const errors: string[] = [];
  let totpCode = '';
  let totpValid = !input.totpSecret?.trim();

  if (input.totpSecret?.trim()) {
    try {
      totpCode = computeTotpNow(input.totpSecret).code;
      totpValid = true;
    } catch (err) {
      totpValid = false;
      errors.push(err instanceof Error ? err.message : 'Invalid Base32 2FA secret');
    }
  }

  let context: BrowserContext | null = null;
  try {
    if (input.signal?.aborted) {
      throw new Error('Aborted by operator');
    }

    input.onStage?.('Opening Google Sign-In');
    const setup = await setupStealthContext(browser);
    context = setup.context;
    const { page } = setup;

    await page
      .goto(
        'https://accounts.google.com/ServiceLogin?hl=en&continue=https%3A%2F%2Fmyaccount.google.com%2F',
        { waitUntil: 'domcontentloaded', timeout: 15000 }
      )
      .catch(() => {});
    await page.waitForSelector('#identifierId', { timeout: 12000 });

    if (input.signal?.aborted) throw new Error('Aborted by operator');

    // Step 1: Enter email and check if account exists / disabled / rejected
    input.onStage?.('Checking Gmail Address');
    const idInput = page.locator('#identifierId').first();
    await idInput.click();
    await page.keyboard.type(input.email.trim(), { delay: 10 });
    await page.click('#identifierNext');

    let emailStepDone = false;
    for (let step = 0; step < 36; step++) {
      if (input.signal?.aborted) throw new Error('Aborted by operator');
      await sleep(step === 0 ? 300 : 220);
      const url = page.url();
      const text = await readPageText(page);
      const lower = text.toLowerCase();

      if (url.includes('/v3/signin/rejected') || lower.includes('this browser or app may not be secure')) {
        return {
          accountHealth: 'challenge',
          loginVerified: false,
          passwordStatus: 'unknown',
          passwordChangeInfo: 'Not tested (Browser rejected)',
          twoFaVerified: false,
          twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
          twoFaCheckDetail: 'Could not reach password step (Google BotGuard rejected browser)',
          totpCode,
          totpValid,
          stageLabel: 'BROWSER REJECTED',
          detail: 'Google rejected browser fingerprint at email step — run locally via Windows Bridge or retry',
          errors: ['browser_rejected'],
          latencyMs: Date.now() - start,
        };
      }

      if (url.includes('/disabled') || lower.includes('your account has been disabled') || lower.includes('has been suspended')) {
        return {
          accountHealth: 'bad',
          loginVerified: false,
          passwordStatus: 'unknown',
          passwordChangeInfo: 'Account Disabled',
          twoFaVerified: false,
          twoFaStatus: 'unknown',
          twoFaCheckDetail: 'Account Disabled by Google',
          totpCode,
          totpValid,
          stageLabel: 'DISABLED (BAD)',
          detail: 'BAD: Google Account is disabled / suspended',
          errors: ['account_disabled'],
          latencyMs: Date.now() - start,
        };
      }

      if (lower.includes("couldn't find") || lower.includes('couldn’t find')) {
        return {
          accountHealth: 'bad',
          loginVerified: false,
          passwordStatus: 'unknown',
          passwordChangeInfo: 'Account Deleted / Not Found',
          twoFaVerified: false,
          twoFaStatus: 'unknown',
          twoFaCheckDetail: 'Account Not Found',
          totpCode,
          totpValid,
          stageLabel: 'NOT FOUND (BAD)',
          detail: "BAD: Couldn't find this Google Account (deleted or typo)",
          errors: ['account_not_found'],
          latencyMs: Date.now() - start,
        };
      }

      if (lower.includes("couldn't sign you in") || lower.includes('couldn’t sign you in')) {
        return {
          accountHealth: 'bad',
          loginVerified: false,
          passwordStatus: 'unknown',
          passwordChangeInfo: "Couldn't sign you in",
          twoFaVerified: false,
          twoFaStatus: 'unknown',
          twoFaCheckDetail: "Couldn't sign you in",
          totpCode,
          totpValid,
          stageLabel: "COULDN'T SIGN YOU IN",
          detail: "Google blocked login: Couldn't sign you in",
          errors: ['could_not_sign_in'],
          latencyMs: Date.now() - start,
        };
      }

      const captchaCheck = await detectVisibleCaptcha(page);
      if (captchaCheck.detected) {
        const solved = await attemptInteractiveCaptchaResolution(
          page,
          input,
          '#identifierNext, button:has-text("Next")'
        );
        if (solved === 'resolved') {
          step = -1;
          continue;
        }
        return {
          accountHealth: 'challenge',
          loginVerified: false,
          passwordStatus: 'unknown',
          passwordChangeInfo:
            solved === 'skipped'
              ? 'CAPTCHA skipped by operator'
              : solved === 'failed'
              ? 'Submitted CAPTCHA was rejected by Google'
              : solved === 'interactive_blocked'
              ? "Google 'Verify it’s you' challenge — reported immediately"
              : 'Blocked by CAPTCHA — reported immediately',
          twoFaVerified: false,
          twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
          twoFaCheckDetail:
            solved === 'failed'
              ? 'Google rejected the entered CAPTCHA text'
              : solved === 'interactive_blocked'
              ? "Google asked 'Verify it’s you' (no text CAPTCHA input)"
              : 'CAPTCHA verification required before password step',
          totpCode,
          totpValid,
          stageLabel:
            solved === 'skipped'
              ? 'CAPTCHA SKIPPED'
              : solved === 'failed'
              ? 'CAPTCHA FAILED'
              : solved === 'interactive_blocked'
              ? 'VERIFY REQUIRED'
              : 'CAPTCHA',
          detail:
            solved === 'failed'
              ? 'Real error: Google rejected the CAPTCHA text (try again with a clearer read)'
              : solved === 'interactive_blocked'
              ? `${captchaCheck.promptText || "Google asked 'Verify it’s you'"} · Moved on immediately`
              : `${captchaCheck.promptText || 'Google requested CAPTCHA verification before password'} · Moved on immediately`,
          errors: [
            solved === 'skipped'
              ? 'captcha_skipped'
              : solved === 'interactive_blocked'
              ? 'verify_required'
              : 'captcha_required',
          ],
          latencyMs: Date.now() - start,
        };
      }

      const pwVisible = await page
        .locator('input[name="Passwd"]:visible')
        .count()
        .catch(() => 0);
      if (pwVisible > 0) {
        emailStepDone = true;
        break;
      }
    }

    if (!emailStepDone) {
      const assertiveEmailErr = await extractGoogleErrorBanner(page);
      const bodySnippet = (await readPageText(page)).replace(/\s+/g, ' ').trim().slice(0, 140);
      return {
        accountHealth: 'challenge',
        loginVerified: false,
        passwordStatus: 'unknown',
        passwordChangeInfo: assertiveEmailErr || 'Timed out waiting for password screen',
        twoFaVerified: false,
        twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
        twoFaCheckDetail: 'Password screen did not load',
        totpCode,
        totpValid,
        stageLabel: 'Login Timeout',
        detail: `Timed out reaching password prompt (${assertiveEmailErr || bodySnippet || page.url().split('?')[0]})`,
        errors: ['password_prompt_timeout'],
        latencyMs: Date.now() - start,
      };
    }

    // Step 2: Check Password
    const cleanPw = String(input.password || '').trim();
    if (!cleanPw) {
      return {
        accountHealth: 'unknown',
        loginVerified: false,
        passwordStatus: 'missing',
        passwordChangeInfo: 'No password loaded in CSV/Session',
        twoFaVerified: false,
        twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'missing',
        twoFaCheckDetail: totpCode ? `Local TOTP ready (${totpCode})` : 'No password or 2FA provided',
        totpCode,
        totpValid,
        stageLabel: 'Email Exists (No PW)',
        detail: 'Account exists on Google, but login password is missing',
        errors: ['missing_password'],
        latencyMs: Date.now() - start,
      };
    }

    input.onStage?.('Verifying Password');
    const pwLocator = page.locator('input[name="Passwd"]:visible').first();
    await pwLocator.click();
    await page.keyboard.type(cleanPw, { delay: 10 });

    const pwNextBtn = page.locator('#passwordNext, button:has-text("Next")').first();
    await pwNextBtn.click();

    let postPwState:
      | 'wrong_pw'
      | 'pw_changed'
      | 'disabled'
      | 'totp_prompt'
      | 'other_challenge'
      | 'recovery_prompt'
      | 'signed_in'
      | 'captcha'
      | 'unknown' = 'unknown';
    let pwChangedMessage = '';

    for (let step = 0; step < 40; step++) {
      if (input.signal?.aborted) throw new Error('Aborted by operator');
      await sleep(step === 0 ? 350 : 220);
      const url = page.url();
      const text = await readPageText(page);
      const lower = text.toLowerCase();

      if (isSignedInGoogleUrl(url)) {
        postPwState = 'signed_in';
        break;
      }

      if (url.includes('/disabled') || lower.includes('your account has been disabled') || lower.includes('account has been suspended')) {
        postPwState = 'disabled';
        break;
      }

      const assertiveText = await page
        .locator('[aria-live="assertive"]:visible, [jsname="B34EJ"]:visible')
        .first()
        .innerText()
        .catch(() => '');
      const errLower = assertiveText.toLowerCase();

      if (lower.includes('your password was changed') || errLower.includes('password was changed')) {
        postPwState = 'pw_changed';
        pwChangedMessage = assertiveText || text;
        break;
      }

      if (
        lower.includes('wrong password') ||
        lower.includes('incorrect password') ||
        errLower.includes('wrong password') ||
        errLower.includes('incorrect password') ||
        errLower.includes('try again or click forgot password')
      ) {
        postPwState = 'wrong_pw';
        break;
      }

      const totpVisible = await page
        .locator('input[name="totpPin"]:visible, input#totpPin:visible, input[type="tel"][aria-label*="code" i]:visible')
        .count()
        .catch(() => 0);
      if (totpVisible > 0 || url.includes('/challenge/totp')) {
        postPwState = 'totp_prompt';
        break;
      }

      if (
        url.includes('/challenge/kpe') ||
        lower.includes('confirm your recovery email')
      ) {
        postPwState = 'recovery_prompt';
        break;
      }

      if (
        url.includes('/challenge/dp') ||
        url.includes('/challenge/pk') ||
        url.includes('/challenge/sk') ||
        url.includes('/challenge/selection') ||
        url.includes('/challenge/ipp') ||
        url.includes('/challenge/iap') ||
        url.includes('/challenge/bc') ||
        url.includes('/challenge/az') ||
        lower.includes('2-step verification') ||
        lower.includes('check your') ||
        lower.includes('phone number') ||
        lower.includes('scan') && lower.includes('qr') ||
        lower.includes("couldn't sign you in") ||
        lower.includes('couldn’t sign you in') ||
        lower.includes('try another way')
      ) {
        postPwState = 'other_challenge';
        break;
      }

      const postPwCaptcha = await detectVisibleCaptcha(page);
      if (postPwCaptcha.detected || (lower.includes('verify it') && lower.includes('captcha'))) {
        postPwState = 'captcha';
        break;
      }
    }

    if (postPwState === 'captcha') {
      const solved = await attemptInteractiveCaptchaResolution(
        page,
        input,
        '#passwordNext, #identifierNext, button:has-text("Next")'
      );
      if (solved === 'resolved') {
        postPwState = 'unknown';
        // Poll cleanly until Google transitions past CAPTCHA into TOTP, signed-in, wrong_pw, or recovery
        for (let rStep = 0; rStep < 25; rStep++) {
          if (input.signal?.aborted) throw new Error('Aborted by operator');
          const afterUrl = page.url();
          const afterText = await readPageText(page);
          const afterLower = afterText.toLowerCase();
          if (isSignedInGoogleUrl(afterUrl)) {
            postPwState = 'signed_in';
            break;
          }
          const totpVisAfter = await page
            .locator('input[name="totpPin"]:visible, input#totpPin:visible, input[type="tel"][aria-label*="code" i]:visible')
            .count()
            .catch(() => 0);
          if (totpVisAfter > 0 || afterUrl.includes('/challenge/totp')) {
            postPwState = 'totp_prompt';
            break;
          }
          if (afterUrl.includes('/challenge/kpe') || afterLower.includes('confirm your recovery email')) {
            postPwState = 'recovery_prompt';
            break;
          }
          if (afterLower.includes('wrong password') || afterLower.includes('incorrect password')) {
            postPwState = 'wrong_pw';
            break;
          }
          if (
            afterUrl.includes('/challenge/dp') ||
            afterUrl.includes('/challenge/pk') ||
            afterUrl.includes('/challenge/sk') ||
            afterUrl.includes('/challenge/selection') ||
            afterUrl.includes('/challenge/ipp') ||
            afterUrl.includes('/challenge/iap') ||
            afterLower.includes('try another way')
          ) {
            postPwState = 'other_challenge';
            break;
          }
          await sleep(240);
        }
        if (postPwState === 'unknown') {
          postPwState = 'other_challenge';
        }
      } else {
        return {
          accountHealth: 'challenge',
          loginVerified: false,
          passwordStatus: 'unknown',
          passwordChangeInfo:
            solved === 'interactive_blocked'
              ? "Google 'Verify it’s you' after password — reported immediately"
              : 'CAPTCHA required after password step',
          twoFaVerified: false,
          twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
          twoFaCheckDetail:
            solved === 'failed'
              ? 'Google rejected the entered CAPTCHA text'
              : solved === 'interactive_blocked'
              ? "Google asked 'Verify it’s you' (no text CAPTCHA input)"
              : 'CAPTCHA verification required',
          totpCode,
          totpValid,
          stageLabel:
            solved === 'skipped'
              ? 'CAPTCHA SKIPPED'
              : solved === 'failed'
              ? 'CAPTCHA FAILED'
              : solved === 'interactive_blocked'
              ? 'VERIFY REQUIRED'
              : 'CAPTCHA',
          detail:
            solved === 'interactive_blocked'
              ? "Google asked 'Verify it’s you' after password step · Moved on immediately"
              : 'Google requested CAPTCHA verification after password step · Moved on immediately',
          errors: [
            solved === 'skipped'
              ? 'captcha_skipped'
              : solved === 'interactive_blocked'
              ? 'verify_required'
              : 'captcha_required',
          ],
          latencyMs: Date.now() - start,
        };
      }
    }

    if (postPwState === 'pw_changed') {
      const parsedPw = formatPasswordChangedShort(pwChangedMessage);
      return {
        accountHealth: 'bad',
        loginVerified: false,
        passwordStatus: 'changed_previously',
        passwordChangeInfo: parsedPw.message,
        twoFaVerified: false,
        twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
        twoFaCheckDetail: 'Login stopped at Password Changed warning',
        totpCode,
        totpValid,
        stageLabel: parsedPw.stageLabel,
        detail: parsedPw.message,
        errors: ['password_changed_previously'],
        latencyMs: Date.now() - start,
      };
    }

    if (postPwState === 'wrong_pw') {
      return {
        accountHealth: 'bad',
        loginVerified: false,
        passwordStatus: 'wrong',
        passwordChangeInfo: 'Wrong password (rejected by Google)',
        twoFaVerified: false,
        twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
        twoFaCheckDetail: 'Could not reach 2FA check because password was wrong',
        totpCode,
        totpValid,
        stageLabel: 'WRONG PASSWORD',
        detail: 'BAD: Wrong password — rejected by Google Sign-In',
        errors: ['wrong_password'],
        latencyMs: Date.now() - start,
      };
    }

    if (postPwState === 'disabled') {
      return {
        accountHealth: 'bad',
        loginVerified: false,
        passwordStatus: 'valid',
        passwordChangeInfo: 'Password valid, account disabled',
        twoFaVerified: false,
        twoFaStatus: 'unknown',
        twoFaCheckDetail: 'Account disabled after password check',
        totpCode,
        totpValid,
        stageLabel: 'DISABLED (BAD)',
        detail: 'BAD: Password matched, but Google disabled/suspended this account',
        errors: ['account_disabled'],
        latencyMs: Date.now() - start,
      };
    }

    // If Google landed on another challenge screen (e.g. Prompt/Passkey), try switching to Authenticator 2FA or Recovery Email!
    if (postPwState === 'other_challenge') {
      input.onStage?.('Switching 2FA Method');
      if (!page.url().includes('/challenge/selection')) {
        const tryAnother = page.locator('button:has-text("Try another way"), a:has-text("Try another way")').first();
        if ((await tryAnother.count()) > 0 && (await tryAnother.isVisible().catch(() => false))) {
          await tryAnother.click().catch(() => {});
          await page.waitForURL(/challenge\/selection|challenge\/totp/, { timeout: 4500 }).catch(() => sleep(600));
        }
      }

      const authOption = page
        .locator(
          '[data-challengetype="6"], li:has-text("Google Authenticator"), li:has-text("Authenticator app"), div[role="link"]:has-text("Authenticator")'
        )
        .first();
      if ((await authOption.count()) > 0) {
        await authOption.click().catch(() => {});
        await page
          .locator('input[name="totpPin"]:visible, input#totpPin:visible, input[type="tel"]:visible')
          .first()
          .waitFor({ state: 'visible', timeout: 4500 })
          .catch(() => sleep(500));
        const totpVis = await page
          .locator('input[name="totpPin"]:visible, input#totpPin:visible, input[type="tel"]:visible')
          .count()
          .catch(() => 0);
        if (totpVis > 0 || page.url().includes('/challenge/totp')) {
          postPwState = 'totp_prompt';
        }
      } else if (input.recoveryEmail?.trim()) {
        const recOption = page
          .locator('[data-challengetype="12"], li:has-text("Confirm your recovery email"), div[role="link"]:has-text("recovery email")')
          .first();
        if ((await recOption.count()) > 0) {
          await recOption.click().catch(() => {});
          await sleep(800);
          postPwState = 'recovery_prompt';
        }
      }
    }

    // Handle Recovery Email prompt if encountered & recoveryEmail was provided
    if (postPwState === 'recovery_prompt') {
      if (input.recoveryEmail?.trim()) {
        input.onStage?.('Verifying Recovery Email');
        const recInput = page
          .locator('input#knowledge-preregistered-email-response:visible, input[type="email"]:visible')
          .first();
        if ((await recInput.count()) > 0) {
          await recInput.click();
          await page.keyboard.type(input.recoveryEmail.trim(), { delay: 20 });
          await sleep(400);
          await page.locator('button:has-text("Next")').first().click();
          await sleep(3500);
          if (isSignedInGoogleUrl(page.url())) {
            postPwState = 'signed_in';
          } else {
            const recErr = await extractGoogleErrorBanner(page);
            if (recErr) {
              return {
                accountHealth: 'bad',
                loginVerified: false,
                passwordStatus: 'valid',
                passwordChangeInfo: 'Password valid, recovery email rejected',
                twoFaVerified: false,
                twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
                twoFaCheckDetail: `Recovery email rejected: ${recErr}`,
                totpCode,
                totpValid,
                stageLabel: 'RECOVERY EMAIL WRONG',
                detail: `Password OK, but Recovery Email rejected by Google: ${recErr}`,
                errors: ['recovery_email_rejected'],
                latencyMs: Date.now() - start,
              };
            }
          }
        }
      } else {
        return {
          accountHealth: 'challenge',
          loginVerified: false,
          passwordStatus: 'valid',
          passwordChangeInfo: 'Password valid — Google asked for Recovery Email confirmation',
          twoFaVerified: false,
          twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
          twoFaCheckDetail: 'Recovery email required by Google',
          totpCode,
          totpValid,
          stageLabel: 'Recovery Prompt',
          detail: 'Password OK — Google requested Recovery Email confirmation (none provided)',
          errors: ['recovery_email_prompt'],
          latencyMs: Date.now() - start,
        };
      }
    }

    // Step 3: Submit 2FA TOTP Code if on TOTP prompt
    let twoFaLiveAccepted = false;
    if (postPwState === 'totp_prompt') {
      if (!input.totpSecret?.trim()) {
        return {
          accountHealth: 'challenge',
          loginVerified: false,
          passwordStatus: 'valid',
          passwordChangeInfo: 'Password valid (2FA prompted)',
          twoFaVerified: false,
          twoFaStatus: 'missing',
          twoFaCheckDetail: 'Google requires 2FA code, but no 2FA secret key was provided',
          totpCode: '',
          totpValid: false,
          stageLabel: '2FA Key Missing',
          detail: 'Password OK! Account has 2FA enabled, but no 2FA Secret Key in CSV/session',
          errors: ['missing_totp_secret'],
          latencyMs: Date.now() - start,
        };
      }

      if (!totpValid) {
        return {
          accountHealth: 'challenge',
          loginVerified: false,
          passwordStatus: 'valid',
          passwordChangeInfo: 'Password valid (2FA prompted)',
          twoFaVerified: false,
          twoFaStatus: 'invalid_key',
          twoFaCheckDetail: '2FA Secret Key is not valid Base32',
          totpCode: '',
          totpValid: false,
          stageLabel: 'Bad 2FA Key',
          detail: 'Password OK, but 2FA Secret Key format is invalid',
          errors: ['invalid_totp_secret'],
          latencyMs: Date.now() - start,
        };
      }

      input.onStage?.('Submitting Live 2FA Code');
      // Avoid submitting at the final 3 seconds of a 30s window
      let fresh = computeTotpNow(input.totpSecret);
      if (fresh.secondsRemaining <= 3) {
        await sleep((fresh.secondsRemaining + 1) * 1000);
        fresh = computeTotpNow(input.totpSecret);
      }
      totpCode = fresh.code;

      const totpInput = page
        .locator('input[name="totpPin"]:visible, input#totpPin:visible, input[type="tel"]:visible')
        .first();
      await totpInput.click();
      await page.keyboard.type(totpCode, { delay: 12 });
      await page.locator('#totpNext, button:has-text("Next")').first().click();

      for (let step = 0; step < 36; step++) {
        if (input.signal?.aborted) throw new Error('Aborted by operator');
        await sleep(step === 0 ? 350 : 220);
        const url = page.url();
        const text = await readPageText(page);
        const lower = text.toLowerCase();
        const assertiveTotpErr = await page
          .locator('[aria-live="assertive"]:visible, [jsname="B34EJ"]:visible')
          .first()
          .innerText()
          .catch(() => '');
        const errLower = assertiveTotpErr.toLowerCase();

        if (
          lower.includes('wrong code') ||
          lower.includes('invalid code') ||
          lower.includes('check the code') ||
          lower.includes('wrong number of digits') ||
          errLower.includes('wrong') ||
          errLower.includes('invalid') ||
          errLower.includes('try again')
        ) {
          return {
            accountHealth: 'bad',
            loginVerified: false,
            passwordStatus: 'valid',
            passwordChangeInfo: 'Password valid',
            twoFaVerified: false,
            twoFaStatus: 'mismatch',
            twoFaCheckDetail: `2FA code ${totpCode} REJECTED by Google`,
            totpCode,
            totpValid: false,
            stageLabel: 'PW OK · WRONG 2FA',
            detail: `Password OK, but 2FA code ${totpCode} REJECTED by Google (${assertiveTotpErr.trim() || 'Wrong code'})`,
            errors: ['totp_rejected_by_google'],
            latencyMs: Date.now() - start,
          };
        }

        if (isSignedInGoogleUrl(url)) {
          twoFaLiveAccepted = true;
          postPwState = 'signed_in';
          break;
        }

        if (url.includes('/challenge/kpe') && input.recoveryEmail?.trim()) {
          const recInput = page.locator('input#knowledge-preregistered-email-response:visible, input[type="email"]:visible').first();
          if ((await recInput.count()) > 0) {
            await recInput.click();
            await page.keyboard.type(input.recoveryEmail.trim(), { delay: 20 });
            await page.locator('button:has-text("Next")').first().click();
          }
        }
      }
    }

    if (postPwState !== 'signed_in' && !isSignedInGoogleUrl(page.url())) {
      const rawBody = await readPageText(page);
      const currentText = rawBody.replace(/\s+/g, ' ').trim().slice(0, 140);
      const challengeLabel = classifyChallengeLabel(page.url(), rawBody);
      return {
        accountHealth: challengeLabel === "COULDN'T SIGN YOU IN" ? 'bad' : 'challenge',
        loginVerified: false,
        passwordStatus: 'valid',
        passwordChangeInfo: 'Password valid',
        twoFaVerified: twoFaLiveAccepted,
        twoFaStatus: twoFaLiveAccepted
          ? 'verified_live'
          : totpValid && totpCode
          ? 'code_generated_only'
          : 'unknown',
        twoFaCheckDetail: twoFaLiveAccepted
          ? `2FA Accepted (${totpCode}), extra Google checkpoint`
          : challengeLabel,
        totpCode,
        totpValid,
        stageLabel: challengeLabel,
        detail: `${challengeLabel}: ${currentText || page.url().split('?')[0]}`,
        errors: ['additional_google_challenge'],
        latencyMs: Date.now() - start,
      };
    }

    // Step 4: Signed in! Dismiss passkey/recovery interstitials and verify Password Change Page & 2FA state
    await dismissPostLoginInterstitials(page);

    input.onStage?.('Checking Password & Account Health');
    let passwordStatus: GmailBrowserCheckResult['passwordStatus'] = 'valid';
    let passwordChangeInfo = 'Login OK · Password Valid';
    let updatedPassword: string | undefined;
    let updatedTotpSecret: string | undefined;
    let activePassword = cleanPw;
    let activeTotpSecret = input.totpSecret?.trim() || '';
    let twoFaStatus: GmailBrowserCheckResult['twoFaStatus'] = twoFaLiveAccepted
      ? 'verified_live'
      : totpValid && totpCode
      ? 'code_generated_only'
      : 'not_prompted';
    let twoFaCheckDetail = twoFaLiveAccepted
      ? `2FA Live Accepted by Google (Code: ${totpCode})`
      : totpValid && totpCode
      ? `Google did not ask 2FA at login (TOTP ready=${totpCode})`
      : 'Logged in without 2FA key';

    const handleGoogleReauthIfNeeded = async () => {
      if (!page.url().includes('accounts.google.com')) return;
      const reAuthInput = page.locator('input[name="Passwd"]:visible').first();
      if ((await reAuthInput.count()) > 0) {
        await reAuthInput.click();
        await page.keyboard.type(activePassword, { delay: 18 });
        await sleep(300);
        await page.locator('#passwordNext, button:has-text("Next")').first().click();
        await sleep(2500);
      }
      if (page.url().includes('/challenge/totp') && activeTotpSecret) {
        const reTotp = page.locator('input[name="totpPin"]:visible, input#totpPin:visible, input[type="tel"]:visible').first();
        if ((await reTotp.count()) > 0) {
          let freshCode = computeTotpNow(activeTotpSecret);
          if (freshCode.secondsRemaining <= 3) {
            await sleep((freshCode.secondsRemaining + 1) * 1000);
            freshCode = computeTotpNow(activeTotpSecret);
          }
          await reTotp.click();
          await page.keyboard.type(freshCode.code, { delay: 25 });
          await sleep(400);
          await page.locator('#totpNext, button:has-text("Next")').first().click();
          await sleep(2500);
        }
      }
      const cap = await detectVisibleCaptcha(page);
      if (cap.detected) {
        await attemptInteractiveCaptchaResolution(page, input, '#passwordNext, #identifierNext, button:has-text("Next")');
      }
    };

    const shouldInspectPasswordPage = Boolean(
      (input.newPassword && input.newPassword.trim().length >= 8) ||
        !input.skipPasswordPageCheck
    );

    if (shouldInspectPasswordPage) {
    try {
      await page.goto('https://myaccount.google.com/signinoptions/password?hl=en', {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      });
      await sleep(900);
      await handleGoogleReauthIfNeeded();

      const pwPageText = await readPageText(page);
      const pwPageLower = pwPageText.toLowerCase();
      const lastChangedMatch = pwPageText.match(/Last changed[^\n\r]*/i);
      if (lastChangedMatch) {
        passwordChangeInfo = `Login OK · ${lastChangedMatch[0].trim()}`;
      } else if (pwPageLower.includes('new password') || pwPageLower.includes('change password')) {
        passwordChangeInfo = 'Login OK · Password Change Form Unlocked';
      } else if (page.url().includes('accounts.google.com/v3/signin/challenge/')) {
        const reauthChallenge = classifyChallengeLabel(page.url(), pwPageText);
        passwordChangeInfo = `Login OK · Re-auth needed for PW page (${reauthChallenge})`;
        if (input.newPassword?.trim()) {
          errors.push(`password_change_reauth:${reauthChallenge}`);
        }
      }

      // If caller asked to actually CHANGE password inside the live authenticated session:
      if (input.newPassword && input.newPassword.trim().length >= 8) {
        const nextPw = input.newPassword.trim();
        const pwFields = page.locator('input[type="password"]:visible');
        const fieldCount = await pwFields.count();
        if (fieldCount >= 2) {
          input.onStage?.('Changing Gmail Password');
          if (fieldCount >= 3) {
            await pwFields.nth(0).click();
            await page.keyboard.type(activePassword, { delay: 18 });
            await pwFields.nth(1).click();
            await page.keyboard.type(nextPw, { delay: 18 });
            await pwFields.nth(2).click();
            await page.keyboard.type(nextPw, { delay: 18 });
          } else {
            await pwFields.nth(0).click();
            await page.keyboard.type(nextPw, { delay: 18 });
            await pwFields.nth(1).click();
            await page.keyboard.type(nextPw, { delay: 18 });
          }
          await sleep(400);
          const submitChangeBtn = page
            .locator('button:has-text("Change password"), button[type="submit"]')
            .first();
          if ((await submitChangeBtn.count()) > 0) {
            await submitChangeBtn.click();
            await sleep(4000);
            const afterText = await readPageText(page);
            const afterLower = afterText.toLowerCase();
            const afterUrl = page.url();
            const changeErrBanner = await extractGoogleErrorBanner(page);

            const explicitSuccess =
              afterLower.includes('password changed') ||
              afterLower.includes('your password was changed') ||
              afterLower.includes('changed successfully') ||
              afterLower.includes('last changed just now');
            const redirectedSafelyToAccount =
              afterUrl.startsWith('https://myaccount.google.com/') &&
              !afterUrl.includes('signinoptions/password') &&
              !afterUrl.includes('accounts.google.com') &&
              !afterLower.includes('error') &&
              !changeErrBanner;

            if (explicitSuccess || redirectedSafelyToAccount) {
              passwordStatus = 'updated_now';
              passwordChangeInfo = `Password Changed Successfully Now! (Prev: ${cleanPw})`;
              updatedPassword = nextPw;
              activePassword = nextPw;
            } else if (afterUrl.includes('accounts.google.com/v3/signin/challenge/')) {
              const ch = classifyChallengeLabel(afterUrl, afterText);
              errors.push('password_change_challenge');
              passwordChangeInfo = `Password change stopped at Google challenge: ${ch}`;
            } else if (changeErrBanner) {
              errors.push('password_change_rejected');
              passwordChangeInfo = `Google rejected password change: ${changeErrBanner}`;
            } else {
              errors.push('password_change_unconfirmed');
              passwordChangeInfo = `Password change not confirmed on Google (${afterUrl.split('?')[0]})`;
            }
          } else {
            errors.push('password_change_button_missing');
            passwordChangeInfo = 'Change password submit button was not found on page';
          }
        } else {
          errors.push('password_change_inputs_not_found');
          passwordChangeInfo = page.url().includes('/challenge/')
            ? `Blocked before password form (${classifyChallengeLabel(page.url(), pwPageText)})`
            : 'Logged in, but change-password input fields were not visible';
        }
      }
    } catch (pwErr) {
      const msg = pwErr instanceof Error ? pwErr.message : String(pwErr);
      errors.push(`password_page_error: ${msg}`);
      passwordChangeInfo = `Login OK, password page error: ${msg}`;
    }
    }

    // Step 5: Optional Authenticator 2FA Setup / Verification when requested
    if (input.autoSetup2fa && !activeTotpSecret) {
      input.onStage?.('Configuring Authenticator 2FA');
      try {
        await page.goto('https://myaccount.google.com/two-step-verification/authenticator?hl=en', {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        await sleep(2200);
        await handleGoogleReauthIfNeeded();

        const setupBtn = page
          .locator(
            'button:has-text("Set up authenticator"), button:has-text("Add authenticator"), button:has-text("Turn on 2-Step Verification"), button:has-text("Get started")'
          )
          .first();
        if ((await setupBtn.count()) > 0) {
          await setupBtn.click().catch(() => {});
          await sleep(2200);
        }

        const cantScanBtn = page
          .locator('button:has-text("Can\'t scan it"), button:has-text("Enter a setup key"), a:has-text("Can\'t scan it")')
          .first();
        if ((await cantScanBtn.count()) > 0) {
          await cantScanBtn.click().catch(() => {});
          await sleep(1500);
        }

        const authPageText = await readPageText(page);
        const extractedKey = extractValidBase32Candidate(authPageText);
        if (extractedKey) {
          const nextBtn = page.locator('button:has-text("Next")').first();
          if ((await nextBtn.count()) > 0) {
            await nextBtn.click().catch(() => {});
            await sleep(1500);
          }

          const codeInput = page
            .locator('input[aria-label*="code" i]:visible, input[type="tel"]:visible, input[type="text"]:visible')
            .first();
          if ((await codeInput.count()) > 0) {
            let setupCode = computeTotpNow(extractedKey);
            if (setupCode.secondsRemaining <= 3) {
              await sleep((setupCode.secondsRemaining + 1) * 1000);
              setupCode = computeTotpNow(extractedKey);
            }
            await codeInput.click();
            await page.keyboard.type(setupCode.code, { delay: 25 });
            await sleep(300);
            await page
              .locator('button:has-text("Verify"), button:has-text("Done"), button:has-text("Save")')
              .first()
              .click()
              .catch(() => {});
            await sleep(2500);

            const afterSetupText = await readPageText(page);
            const afterSetupLower = afterSetupText.toLowerCase();
            const setupErr = await extractGoogleErrorBanner(page);
            if (
              !setupErr &&
              (afterSetupLower.includes('authenticator app added') ||
                afterSetupLower.includes('verified') ||
                afterSetupLower.includes('done') ||
                afterSetupLower.includes('change authenticator'))
            ) {
              activeTotpSecret = extractedKey;
              updatedTotpSecret = extractedKey;
              totpCode = setupCode.code;
              totpValid = true;
              twoFaLiveAccepted = true;
              twoFaStatus = 'setup_now';
              twoFaCheckDetail = `Authenticator 2FA Enrolled Live on Google (Code: ${setupCode.code})`;
            } else {
              twoFaStatus = 'setup_blocked';
              twoFaCheckDetail = `2FA setup verification error: ${setupErr || 'Google did not confirm Authenticator enrollment'}`;
              errors.push('two_fa_setup_unconfirmed');
            }
          } else {
            twoFaStatus = 'setup_blocked';
            twoFaCheckDetail = 'Google showed 2FA key, but code verification input was unavailable';
            errors.push('two_fa_code_input_missing');
          }
        } else {
          const blocker =
            (await extractGoogleErrorBanner(page)) ||
            classifyChallengeLabel(page.url(), authPageText);
          twoFaStatus = 'setup_blocked';
          twoFaCheckDetail = `2FA Setup Blocked by Google (${blocker}: ${authPageText.replace(/\s+/g, ' ').trim().slice(0, 100)})`;
          errors.push('two_fa_setup_blocked');
        }
      } catch (twoFaErr) {
        const msg = twoFaErr instanceof Error ? twoFaErr.message : String(twoFaErr);
        twoFaStatus = 'setup_blocked';
        twoFaCheckDetail = `2FA setup error: ${msg}`;
        errors.push('two_fa_setup_error');
      }
    }

    const pwChangeFailed = Boolean(
      input.newPassword && input.newPassword.trim().length >= 8 && passwordStatus !== 'updated_now'
    );
    const twoFaSetupFailed = twoFaStatus === 'setup_blocked';

    const realStageLabel =
      passwordStatus === 'updated_now' && twoFaStatus === 'setup_now'
        ? 'GOOD · PW + 2FA UPDATED'
        : passwordStatus === 'updated_now' && twoFaLiveAccepted
        ? 'GOOD · PW UPDATED + 2FA OK'
        : passwordStatus === 'updated_now' && twoFaSetupFailed
        ? 'PW UPDATED · 2FA BLOCKED'
        : passwordStatus === 'updated_now'
        ? 'GOOD · PW CHANGED'
        : pwChangeFailed
        ? 'PW OK · PW CHANGE BLOCKED'
        : twoFaStatus === 'setup_now'
        ? 'GOOD · 2FA ADDED'
        : twoFaSetupFailed
        ? 'PW OK · 2FA SETUP BLOCKED'
        : twoFaLiveAccepted
        ? 'GOOD (PW + 2FA OK)'
        : activeTotpSecret
        ? 'PW OK (2FA NOT ASKED)'
        : 'PW OK (NO 2FA)';

    return {
      accountHealth: pwChangeFailed || twoFaSetupFailed ? 'challenge' : 'good',
      loginVerified: true,
      passwordStatus,
      passwordChangeInfo,
      twoFaVerified: twoFaLiveAccepted,
      twoFaStatus,
      twoFaCheckDetail,
      totpCode,
      totpValid,
      stageLabel: realStageLabel,
      detail: `[LIVE GOOGLE] ${passwordChangeInfo} · ${twoFaCheckDetail} · ${Math.round((Date.now() - start) / 100) / 10}s`,
      updatedPassword,
      updatedTotpSecret,
      errors,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Browser verification error';
    return {
      accountHealth: 'unknown',
      loginVerified: false,
      passwordStatus: 'unknown',
      passwordChangeInfo: 'Check interrupted',
      twoFaVerified: false,
      twoFaStatus: totpValid && totpCode ? 'code_generated_only' : 'unknown',
      twoFaCheckDetail: msg,
      totpCode,
      totpValid,
      stageLabel: 'Check Error',
      detail: msg,
      errors: [msg],
      latencyMs: Date.now() - start,
    };
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
  }
}
