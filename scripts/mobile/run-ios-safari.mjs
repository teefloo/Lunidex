import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { get as httpsGet } from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { appiumBin, chooseDevice, getDeviceRecords, getPrivateIpv4Address, mobileArtifactsDir, nextBin, projectRoot, run, withAppiumEnvironment } from './constants.mjs';

const appiumPort = Number(process.env.APPIUM_PORT ?? 4723);
const appPort = Number(process.env.MOBILE_WEB_PORT ?? 3100);
const appiumBase = `http://127.0.0.1:${appiumPort}`;
const artifacts = mobileArtifactsDir;
const startedProcesses = [];
let sessionId;
let appBaseUrl;
let partialArtifacts = {};

mkdirSync(artifacts, { recursive: true });

function logLine(filePath, text) {
  appendFileSync(filePath, `${text}\n`);
}

function parsePort(value, name) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${name} must be a valid TCP port.`);
  return port;
}

async function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(700);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

async function waitForHttp(url, label, child, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'server did not respond';
  while (Date.now() < deadline) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) {
      throw new Error(`${label} exited early with code ${child.exitCode}.`);
    }
    try {
      const status = await requestStatus(url, Math.min(timeoutMs, 2500));
      if (status < 500) return status;
      lastError = `HTTP ${status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${label}: ${lastError}.`);
}

async function requestStatus(value, timeoutMs) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !process.env.MOBILE_HTTPS_CA) {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    return response.status;
  }
  return new Promise((resolve, reject) => {
    const request = httpsGet(url, { ca: readFileSync(path.resolve(process.env.MOBILE_HTTPS_CA)), timeout: timeoutMs }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.once('timeout', () => request.destroy(new Error('HTTPS preflight request timed out.')));
    request.once('error', reject);
  });
}

function isolatedMobileServerEnvironment() {
  const disabledKeys = new Set([
    'SUPABASE_DATABASE_URL',
    'SUPABASE_SECRET_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_URL',
    'SUPABASE_PROJECT_REF',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'NEON_DATABASE_URL',
    'NEON_AUTH_BASE_URL',
    'NEON_AUTH_JWKS_URL',
    'NEON_AUTH_COOKIE_SECRET',
    'NEXT_PUBLIC_NEON_AUTH_URL',
    'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN',
    'NEXT_PUBLIC_POSTHOG_HOST',
    'NEXT_PUBLIC_POSTHOG_ENVIRONMENT',
    'NEXT_PUBLIC_POSTHOG_REPLAY_SAMPLE_RATE',
    'NEXT_PUBLIC_SENTRY_DSN',
    'NEXT_PUBLIC_SENTRY_ENVIRONMENT',
    'RESEND_API_KEY',
    'CRON_SECRET',
    'LUNIDEX_API_KEY',
    'LUNIDEX_CRON_SECRET',
    'VAPID_PRIVATE_KEY',
    'LUNIDEX_VAPID_PRIVATE_KEY',
    'TEST_ACCOUNT_EMAIL',
    'TEST_ACCOUNT_PASSWORD',
    'CONTACT_FROM_EMAIL',
    'CONTACT_TO_EMAIL',
    'VAPID_SUBJECT',
    'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
    'LUNIDEX_STAGING_APP_URL',
    'LUNIDEX_HEAP_SAMPLER_DIAGNOSTIC',
  ]);
  try {
    const localEnvContents = readFileSync(path.join(projectRoot, '.env.local'), 'utf8');
    for (const match of localEnvContents.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) {
      disabledKeys.add(match[1]);
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const env = { ...process.env };
  for (const key of disabledKeys) env[key] = '';
  return {
    ...env,
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_ENABLE_AGENTATION: 'false',
    NEXT_PUBLIC_POSTHOG_ENABLED: 'false',
  };
}

function isPrivateIpv4Address(value) {
  const octets = value.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168);
}

async function ensureAppServer() {
  if (process.env.MOBILE_BASE_URL) {
    throw new Error('MOBILE_BASE_URL is disabled for this physical catalog scenario; it only runs against its isolated local Next.js server.');
  }

  const host = process.env.MOBILE_HOST || getPrivateIpv4Address();
  if (!host || !isPrivateIpv4Address(host)) throw new Error('MOBILE_HOST must be the Mac’s private Wi-Fi IPv4 address.');
  const cert = process.env.MOBILE_HTTPS_CERT;
  const key = process.env.MOBILE_HTTPS_KEY;
  if (Boolean(cert) !== Boolean(key)) throw new Error('Set both MOBILE_HTTPS_CERT and MOBILE_HTTPS_KEY, or neither.');

  const protocol = cert ? 'https' : 'http';
  const base = `${protocol}://${host}:${appPort}`;
  const healthUrl = `${base}/en`;
  if (await isPortOpen(appPort, host)) {
    throw new Error(`Port ${appPort} is already in use on ${host}. Set MOBILE_WEB_PORT or MOBILE_BASE_URL to select a known server.`);
  }

  const args = ['dev', '--webpack', '--hostname', host, '--port', String(appPort)];
  if (cert) {
    args.push('--experimental-https', '--experimental-https-key', path.resolve(key), '--experimental-https-cert', path.resolve(cert));
    if (process.env.MOBILE_HTTPS_CA) args.push('--experimental-https-ca', path.resolve(process.env.MOBILE_HTTPS_CA));
  }

  const nextLog = path.join(artifacts, 'next-server.log');
  writeFileSync(nextLog, '');
  const child = spawn(nextBin, args, {
    cwd: projectRoot,
    env: isolatedMobileServerEnvironment(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk) => logLine(nextLog, chunk.toString().trimEnd()));
  child.stderr?.on('data', (chunk) => logLine(nextLog, chunk.toString().trimEnd()));
  startedProcesses.push(child);
  appBaseUrl = withLocalePath(base);
  await waitForHttp(healthUrl, 'Next.js dev server', child);
}

function withLocalePath(value) {
  const url = new URL(value);
  if (!url.pathname || url.pathname === '/') url.pathname = '/en';
  return url.toString().replace(/\/$/, '');
}

async function ensureAppiumServer() {
  if (await isPortOpen(appiumPort)) {
    throw new Error(`Appium port ${appiumPort} is already in use. Set APPIUM_PORT or stop the existing server first.`);
  }
  const appiumLog = path.join(artifacts, 'appium-server.log');
  writeFileSync(appiumLog, '');
  const child = spawn(appiumBin, ['server', '--address', '127.0.0.1', '--port', String(appiumPort), '--log', appiumLog, '--log-timestamp'], {
    cwd: projectRoot,
    env: withAppiumEnvironment(),
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  startedProcesses.push(child);
  await waitForHttp(`${appiumBase}/status`, 'Appium server', child, 60_000);
}

async function webdriver(method, endpoint, body, timeoutMs = 180_000) {
  const response = await fetch(`${appiumBase}${endpoint}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.value?.error) {
    const message = result.value?.message || result.message || `${method} ${endpoint} returned HTTP ${response.status}`;
    throw new Error(message);
  }
  return result.value;
}

async function waitForElement(selector, timeoutMs = 20_000, using = 'css selector') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await webdriver('POST', `/session/${sessionId}/element`, {
        using,
        value: selector,
      }, 10_000);
      if (result?.ELEMENT || result?.['element-6066-11e4-a52e-4f735466cecf']) return result;
    } catch {
      // Wait for hydration and the accessible control to appear.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for accessible selector: ${selector}`);
}

async function findOptionalElement(selector, timeoutMs = 6000, using = 'css selector') {
  try {
    return await waitForElement(selector, timeoutMs, using);
  } catch {
    return undefined;
  }
}

async function waitForElementToBeRemoved(selector, description, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const removed = await webdriver('POST', `/session/${sessionId}/execute/sync`, {
      script: `return document.querySelector(${JSON.stringify(selector)}) === null;`,
      args: [],
    });
    if (removed) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${description} to close.`);
}

async function clickElement(element) {
  const id = element['element-6066-11e4-a52e-4f735466cecf'] || element.ELEMENT;
  await webdriver('POST', `/session/${sessionId}/element/${id}/click`, {});
}

async function waitForPath(expectedPath, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await webdriver('POST', `/session/${sessionId}/execute/sync`, {
        script: 'return window.location.pathname;',
        args: [],
      });
      if (result === expectedPath) return;
    } catch {
      // A navigation can temporarily invalidate the current WebKit context.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Safari did not navigate to ${expectedPath}.`);
}

async function executeInPage(script) {
  return webdriver('POST', `/session/${sessionId}/execute/sync`, { script, args: [] });
}

async function waitForPageCondition(script, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await executeInPage(script)) return;
    } catch {
      // Navigation and page hydration can briefly invalidate the web context.
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

async function readCatalogState() {
  return executeInPage(`
    const articles = [...document.querySelectorAll('main article')];
    const main = document.querySelector('main');
    const buttons = [...(main?.querySelectorAll('button') ?? [])];
    const emptyHeading = [...(main?.querySelectorAll('h2') ?? [])]
      .find((heading) => heading.textContent?.trim() === 'No cards found');
    const alert = main?.querySelector('[role="alert"]');
    return {
      path: window.location.pathname,
      query: new URLSearchParams(window.location.search).get('q'),
      set: new URLSearchParams(window.location.search).get('set'),
      rarity: new URLSearchParams(window.location.search).get('rarity'),
      view: new URLSearchParams(window.location.search).get('view'),
      sortBy: new URLSearchParams(window.location.search).get('sortBy'),
      sortOrder: new URLSearchParams(window.location.search).get('sortOrder'),
      cards: articles.length,
      cardNames: articles.slice(0, 6).map((article) => article.querySelector('h3')?.textContent?.trim() ?? ''),
      empty: Boolean(emptyHeading),
      error: alert?.textContent?.trim() ?? null,
      loadMore: buttons.some((button) => button.textContent?.includes('Load more cards')),
      loadingMore: buttons.some((button) => button.getAttribute('aria-busy') === 'true'),
      scrollY: window.scrollY,
      viewportHeight: window.innerHeight,
    };
  `);
}

function xpathLiteral(value) {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  return `concat(${value.split("'").map((part) => `'${part}'`).join(", \"'\", ")})`;
}

async function openAdvancedFilterSection(title, firstControlSelector) {
  const sectionButton = await waitForElement(
    `//div[contains(concat(' ', normalize-space(@class), ' '), ' overflow-hidden ')]/button[.//span[normalize-space(.)=${xpathLiteral(title)}]]`,
    20_000,
    'xpath',
  );
  const id = sectionButton['element-6066-11e4-a52e-4f735466cecf'] || sectionButton.ELEMENT;
  const expanded = await webdriver('GET', `/session/${sessionId}/element/${id}/attribute/aria-expanded`);
  if (expanded !== 'true') await clickElement(sectionButton);
  await waitForElement(firstControlSelector, 20_000);
}

async function resolveAdvancedFilterSectionTitle(keyword) {
  const title = await executeInPage(`
    const buttons = [...document.querySelectorAll('[role="dialog"] button[aria-expanded]')];
    return buttons.map((button) => [...button.querySelectorAll('span')]
      .map((span) => span.textContent?.trim() ?? '')
      .find((text) => text.length > 0) ?? '')
      .find((text) => text.toLocaleLowerCase().includes(${JSON.stringify(keyword.toLocaleLowerCase())})) ?? null;
  `);
  if (!title) throw new Error(`The advanced filter section containing “${keyword}” was not present in the filter sheet.`);
  return title;
}

async function readAdvancedFilterOptions(title) {
  return executeInPage(`
    const accordion = [...document.querySelectorAll('[role="dialog"] button[aria-expanded="true"]')]
      .find((button) => [...button.querySelectorAll('span')]
        .some((span) => span.textContent?.trim() === ${JSON.stringify(title)}));
    if (!accordion?.parentElement) return null;
    return [...accordion.parentElement.querySelectorAll('button[aria-pressed]')]
      .map((button) => ({
        label: (button.textContent ?? '').replace(/\\s+/g, ' ').trim(),
        pressed: button.getAttribute('aria-pressed') === 'true',
      }))
      .filter((option) => option.label.length > 0);
  `);
}

async function clickAdvancedFilterOption(title, label, pressed) {
  const selector = `//div[contains(concat(' ', normalize-space(@class), ' '), ' overflow-hidden ')][.//button[@aria-expanded='true' and .//span[normalize-space(.)=${xpathLiteral(title)}]]]//button[@aria-pressed='${pressed ? 'true' : 'false'}' and normalize-space(.)=${xpathLiteral(label)}]`;
  const option = await waitForElement(selector, 20_000, 'xpath');
  await clickElement(option);
}

async function selectCatalogViewMode(index, expectedValue) {
  const option = await waitForElement(
    `(//*[@role='dialog']//*[@role='radiogroup']//button[@role='radio'])[${index + 1}]`,
    20_000,
    'xpath',
  );
  await clickElement(option);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('view') === ${JSON.stringify(expectedValue)}
      && [...document.querySelectorAll('[role="dialog"] [role="radiogroup"] button[role="radio"]')][${index}]?.getAttribute('aria-checked') === 'true';`,
    `the ${expectedValue} catalog view to synchronize to the URL and selected control`,
    30_000,
  );
}

async function readTcgLanguageSelector() {
  return executeInPage(`
    const select = document.querySelector('nav.tcg-local-navigation select[aria-label="Card language"]');
    if (!(select instanceof HTMLSelectElement)) return null;
    return {
      value: select.value,
      selectedLabel: select.selectedOptions[0]?.textContent?.trim() ?? '',
      options: [...select.options].map((option) => ({ value: option.value, label: option.textContent?.trim() ?? '' })),
    };
  `);
}

async function instrumentPriceCaptureRequests() {
  const installed = await executeInPage(`
    (() => {
      const diagnostics = window.__lunidexMobileDiagnostics ?? (window.__lunidexMobileDiagnostics = {});
      diagnostics.priceCaptures = [];
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const requestUrl = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
        const method = String(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
        const responsePromise = originalFetch(input, init);
        if (method !== 'POST' || !new URL(requestUrl, window.location.href).pathname.includes('/api/tcg/price-history/')) {
          return responsePromise;
        }
        return responsePromise.then((response) => {
          response.clone().json().then((body) => {
            diagnostics.priceCaptures.push({ status: response.status, body });
          }).catch(() => {
            diagnostics.priceCaptures.push({ status: response.status, body: null });
          });
          return response;
        });
      };
      return true;
    })();
  `);
  if (installed !== true) throw new Error('Could not install local price-capture diagnostics before opening a card.');
}

async function setElementText(element, value) {
  const id = element['element-6066-11e4-a52e-4f735466cecf'] || element.ELEMENT;
  await webdriver('POST', `/session/${sessionId}/element/${id}/value`, {
    text: value,
    value: [...value],
  });
}

async function detectNativeKeyboard() {
  let webContext;
  try {
    const contexts = await webdriver('GET', `/session/${sessionId}/contexts`);
    webContext = Array.isArray(contexts) ? contexts.find((context) => context !== 'NATIVE_APP') : undefined;
    if (!Array.isArray(contexts) || !contexts.includes('NATIVE_APP') || !webContext) return null;
    await webdriver('POST', `/session/${sessionId}/context`, { name: 'NATIVE_APP' });
    const nativeSource = await webdriver('GET', `/session/${sessionId}/source`);
    return /XCUIElementTypeKeyboard|XCUIElementTypeKey/.test(nativeSource);
  } catch {
    return null;
  } finally {
    if (webContext) {
      try { await webdriver('POST', `/session/${sessionId}/context`, { name: webContext }); } catch { /* Safari may have navigated during inspection. */ }
    }
  }
}

async function selectNativeSortOption(selector, value) {
  const controlState = await executeInPage(`
    const control = document.querySelector(${JSON.stringify(selector)});
    if (!(control instanceof HTMLSelectElement)) return null;
    const options = [...control.options].map((option) => ({ value: option.value, label: option.textContent?.trim() ?? '' }));
    return { value: control.value, options };
  `);
  if (!controlState) throw new Error(`Could not read the native sort control at ${selector}.`);
  const currentIndex = controlState.options.findIndex((option) => option.value === controlState.value);
  const targetIndex = controlState.options.findIndex((option) => option.value === value);
  const targetOption = controlState.options[targetIndex];
  if (currentIndex < 0 || targetIndex < 0 || !targetOption?.label) {
    throw new Error(`The native sort picker does not contain a current and target option for ${value}.`);
  }

  const select = await waitForElement(selector);
  await clickElement(select);

  let webContext;
  let selectionMethod;
  try {
    const contexts = await webdriver('GET', `/session/${sessionId}/contexts`);
    webContext = Array.isArray(contexts) ? contexts.find((context) => context !== 'NATIVE_APP') : undefined;
    if (!Array.isArray(contexts) || !contexts.includes('NATIVE_APP') || !webContext) {
      throw new Error('iOS did not expose a native context for the sort picker.');
    }
    await webdriver('POST', `/session/${sessionId}/context`, { name: 'NATIVE_APP' });

    const nativeOption = await findOptionalElement(
      `//XCUIElementTypeButton[@label=${JSON.stringify(targetOption.label)} or @name=${JSON.stringify(targetOption.label)}]`,
      1200,
      'xpath',
    );
    if (nativeOption) {
      await clickElement(nativeOption);
      selectionMethod = 'native-option-tap';
    } else {
      const pickerWheel = await waitForElement('//XCUIElementTypePickerWheel', 8000, 'xpath');
      const wheelId = pickerWheel['element-6066-11e4-a52e-4f735466cecf'] || pickerWheel.ELEMENT;
      const order = targetIndex > currentIndex ? 'next' : 'previous';
      // The pinned XCUITest 12.22.8 driver exposes this as a native wheel gesture.
      await webdriver('POST', `/session/${sessionId}/execute/sync`, {
        script: 'mobile: selectPickerWheelValue',
        args: [{
          elementId: wheelId,
          order,
          offset: 0.2,
          value: targetOption.label,
          maxAttempts: controlState.options.length + 2,
        }],
      });
      const selectedValue = await webdriver('GET', `/session/${sessionId}/element/${wheelId}/attribute/value`);
      if (!String(selectedValue).includes(targetOption.label)) {
        throw new Error(`The iOS sort picker did not select ${targetOption.label} (reported ${String(selectedValue)}).`);
      }
      const done = await findOptionalElement(
        "//XCUIElementTypeButton[@label='Done' or @name='Done']",
        1500,
        'xpath',
      );
      if (done) await clickElement(done);
      selectionMethod = 'native-picker-wheel';
    }
  } finally {
    if (webContext) {
      try { await webdriver('POST', `/session/${sessionId}/context`, { name: webContext }); } catch { /* Safari may have navigated while closing its native picker. */ }
    }
  }

  await waitForPageCondition(
    `return document.querySelector(${JSON.stringify(selector)})?.value === ${JSON.stringify(value)};`,
    `the native sort picker to apply ${targetOption.label}`,
    30_000,
  );
  return { value, label: targetOption.label, method: selectionMethod };
}

async function touchScrollTowardLoadMore(initialCardCount) {
  for (let attempt = 0; attempt < 18; attempt += 1) {
    const state = await readCatalogState();
    if (state.cards > initialCardCount || (!state.loadMore && !state.loadingMore)) return state;
    if (state.loadMore) {
      const rect = await executeInPage(`
        const button = [...document.querySelectorAll('main button')]
          .find((item) => item.textContent?.includes('Load more cards'));
        if (!button) return null;
        const bounds = button.getBoundingClientRect();
        return { top: bounds.top, bottom: bounds.bottom, height: window.innerHeight };
      `);
      if (!rect || rect.top < state.viewportHeight) {
        const loadMore = await findOptionalElement("//main//button[contains(normalize-space(.), 'Load more cards')]", 1000, 'xpath');
        if (loadMore) await clickElement(loadMore);
      }
    }
    await touchScrollPage();
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return readCatalogState();
}

async function runTcgCatalogScenario() {
  const startedAt = Date.now();
  const initialCatalogUrl = new URL('/en/tcg', appBaseUrl).toString();
  await webdriver('POST', `/session/${sessionId}/url`, { url: initialCatalogUrl }, 60_000);
  await waitForPath('/en/tcg');
  await waitForElement('main input[type="text"]', 45_000);
  await waitForElement('nav.tcg-local-navigation');
  await waitForPageCondition(
    `return document.querySelectorAll('main article').length > 0 || Boolean(document.querySelector('main [role="alert"]'));`,
    'catalog cards or a visible recoverable error',
    60_000,
  );
  await executeInPage(`
    window.__lunidexMobileDiagnostics = { errors: [], rejections: [], failedResources: [], priceCaptures: [] };
    window.addEventListener('error', (event) => window.__lunidexMobileDiagnostics.errors.push({ message: event.message, source: event.filename, line: event.lineno }));
    window.addEventListener('unhandledrejection', (event) => window.__lunidexMobileDiagnostics.rejections.push(String(event.reason)));
    for (const entry of performance.getEntriesByType('resource')) {
      if (entry.responseStatus >= 400) window.__lunidexMobileDiagnostics.failedResources.push({ url: entry.name, status: entry.responseStatus });
    }
    return document.readyState;
  `);

  const initialState = await readCatalogState();
  if (initialState.error || initialState.cards === 0) {
    throw new Error(`The public TCG catalog did not load cards: ${initialState.error || 'no cards rendered'}.`);
  }
  const initialScreenshot = await captureScreenshot('iphone-safari-tcg-catalog.png');
  partialArtifacts.tcgCatalogScreenshot = initialScreenshot;
  const languageSelector = await findOptionalElement('nav.tcg-local-navigation select[aria-label="Card language"]', 15_000);
  const tcgLanguage = languageSelector ? await readTcgLanguageSelector() : null;
  if (languageSelector && !tcgLanguage) throw new Error('The TCG language selector was visible but its current option could not be read.');
  if (tcgLanguage) partialArtifacts.tcgLanguageSelection = tcgLanguage;

  const searchTerm = initialState.cardNames[0];
  const advancedFilterCoverage = {};
  if (!searchTerm) throw new Error('The initial catalog card did not expose a readable name for the search scenario.');
  const search = await waitForElement('main input[type="text"]');
  await clickElement(search);
  const searchKeyboardVisible = await detectNativeKeyboard();
  if (searchKeyboardVisible !== true) {
    throw new Error('The iOS keyboard was not verifiably visible after focusing the catalog search field.');
  }
  const searchKeyboardScreenshot = await captureScreenshot('iphone-safari-tcg-search-keyboard.png');
  partialArtifacts.tcgSearchKeyboardScreenshot = searchKeyboardScreenshot;
  await setElementText(search, searchTerm);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('q') === ${JSON.stringify(searchTerm)};`,
    'the selected card-name search to appear in the shareable URL',
    30_000,
  );
  await waitForPageCondition(
    `return [...document.querySelectorAll('main article h3')].some((heading) => (heading.textContent ?? '').trim() === ${JSON.stringify(searchTerm)} || (heading.textContent ?? '').includes(${JSON.stringify(searchTerm)}) )
      || Boolean(document.querySelector('main [role="alert"]'));`,
    'a matching card-name result or a visible recoverable error',
    60_000,
  );
  const searchState = await readCatalogState();
  if (searchState.error || !searchState.cardNames.some((name) => name.includes(searchTerm))) {
    throw new Error(`The card-name search did not return a matching card: ${searchState.error || searchState.cardNames.join(', ') || 'no results'}.`);
  }
  const searchScreenshot = await captureScreenshot('iphone-safari-tcg-search-results.png');
  partialArtifacts.tcgSearchScreenshot = searchScreenshot;

  const clearSearch = await findOptionalElement("//main//button[contains(normalize-space(.), 'Clear card search')]");
  if (clearSearch) {
    await clickElement(clearSearch);
  } else {
    await setElementText(search, '');
  }
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('q') === null;`,
    'clearing the catalog search from the URL',
    30_000,
  );

  const emptySearch = await waitForElement('main input[type="text"]');
  await clickElement(emptySearch);
  await setElementText(emptySearch, 'lunidex-no-match-zzq-20261130');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('q') === 'lunidex-no-match-zzq-20261130';`,
    'the no-result search to appear in the shareable URL',
    30_000,
  );
  await waitForPageCondition(
    `return [...document.querySelectorAll('main h2')].some((heading) => heading.textContent?.trim() === 'No cards found')
      || Boolean(document.querySelector('main [role="alert"]'));`,
    'the catalog empty state or a visible recoverable error',
    60_000,
  );
  const emptyState = await readCatalogState();
  if (!emptyState.empty) {
    throw new Error(`The catalog empty state was not shown for a no-match search: ${emptyState.error || 'the results did not settle'}.`);
  }
  const emptyScreenshot = await captureScreenshot('iphone-safari-tcg-empty-state.png');
  partialArtifacts.tcgEmptyScreenshot = emptyScreenshot;
  const resetEmpty = await waitForElement("//main//button[normalize-space(.)='Reset filters']", 20_000, 'xpath');
  await clickElement(resetEmpty);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('q') === null && document.querySelectorAll('main article').length > 0;`,
    'the catalog to recover after resetting an empty search',
    60_000,
  );

  const setPicker = await waitForElement('main button[aria-label="Set"]');
  await clickElement(setPicker);
  const anotherSetOption = await waitForElement(
    "//*[@role='option' and @aria-selected='false' and normalize-space(.)!='All Collections']",
    20_000,
    'xpath',
  );
  await clickElement(anotherSetOption);
  await waitForPageCondition(
    `Boolean(new URLSearchParams(window.location.search).get('set')) && document.querySelectorAll('main article').length > 0;`,
    'a selected expansion to filter the catalog and synchronize to the URL',
    60_000,
  );

  const allCollectionsPicker = await waitForElement('main button[aria-label="Set"]');
  await clickElement(allCollectionsPicker);
  const allCollectionsOption = await waitForElement(
    "//*[@role='option' and normalize-space(.)='All Collections']",
    20_000,
    'xpath',
  );
  await clickElement(allCollectionsOption);
  await waitForPageCondition(
    `new URLSearchParams(window.location.search).get('set') === null && document.querySelectorAll('main article').length > 0;`,
    'returning from a single expansion filter to all collections',
    60_000,
  );

  const sortSelection = await selectNativeSortOption('main select[aria-label="Sort cards"]', 'name-asc');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('sortBy') === 'name'
      && new URLSearchParams(window.location.search).get('sortOrder') === 'asc';`,
    'the catalog sort to synchronize to the URL',
    30_000,
  );

  const filtersButton = await waitForElement("//main//button[normalize-space(.)='Filters']", 20_000, 'xpath');
  await clickElement(filtersButton);
  await waitForElement('[role="dialog"]');
  const raritySection = await waitForElement(
    "//div[contains(@class, 'overflow-hidden')]/button[@aria-expanded='false' and normalize-space(.)='Rarity']",
    20_000,
    'xpath',
  );
  await clickElement(raritySection);
  await waitForPageCondition(
    `return [...document.querySelectorAll('[role="dialog"] button[aria-pressed="false"]')].some((button) => button.textContent?.trim());`,
    'advanced rarity options to load inside the filter sheet',
    30_000,
  );
  const rarityOption = await waitForElement('[role="dialog"] button[aria-pressed="false"]');
  await clickElement(rarityOption);
  await waitForPageCondition(
    `return Boolean(new URLSearchParams(window.location.search).get('rarity'));`,
    'the selected card rarity to synchronize to the URL',
    30_000,
  );
  const listMode = await waitForElement('[role="dialog"] [role="radiogroup"] button[role="radio"]');
  await clickElement(listMode);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('view') === 'table'
      && document.querySelector('[role="radiogroup"] button[role="radio"]')?.getAttribute('aria-checked') === 'true';`,
    'the list view selection to synchronize to the URL',
    30_000,
  );
  const viewModeScreenshots = {};
  await selectCatalogViewMode(1, 'scan');
  viewModeScreenshots.scan = await captureScreenshot('iphone-safari-tcg-view-scan.png');
  await selectCatalogViewMode(2, 'visual');
  viewModeScreenshots.visual = await captureScreenshot('iphone-safari-tcg-view-visual.png');
  await selectCatalogViewMode(0, 'table');
  viewModeScreenshots.table = await captureScreenshot('iphone-safari-tcg-view-table.png');
  partialArtifacts.tcgViewModeScreenshots = viewModeScreenshots;

  const pokemonSectionTitle = await resolveAdvancedFilterSectionTitle('pokemon');
  await openAdvancedFilterSection(pokemonSectionTitle, '#tcg-hp-min');
  let pokemonOptions = await readAdvancedFilterOptions(pokemonSectionTitle);
  if (!Array.isArray(pokemonOptions) || pokemonOptions.length < 4) {
    throw new Error('The Pokémon filter section did not expose type and stage choices.');
  }
  const pokemonTypeOption = pokemonOptions.find((option) => !option.pressed);
  if (!pokemonTypeOption) throw new Error('No unselected Pokémon type option was available for the filter scenario.');
  advancedFilterCoverage.pokemonType = pokemonTypeOption.label;
  await clickAdvancedFilterOption(pokemonSectionTitle, pokemonTypeOption.label, false);
  await waitForPageCondition(
    `return Boolean(new URLSearchParams(window.location.search).get('types'));`,
    'a Pokémon type filter to synchronize to the URL',
    30_000,
  );
  await clickAdvancedFilterOption(pokemonSectionTitle, pokemonTypeOption.label, true);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('types') === null;`,
    'clearing the temporary Pokémon type filter',
    30_000,
  );

  const minHp = await waitForElement('#tcg-hp-min');
  advancedFilterCoverage.minimumHp = 50;
  await setElementText(minHp, '50');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('minHp') === '50';`,
    'the minimum HP filter to synchronize to the URL',
    30_000,
  );
  await setElementText(minHp, '');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('minHp') === null;`,
    'clearing the temporary minimum HP filter',
    30_000,
  );

  pokemonOptions = await readAdvancedFilterOptions(pokemonSectionTitle);
  const stageOption = pokemonOptions?.slice(-3).find((option) => /basic|stage/i.test(option.label));
  if (!stageOption) throw new Error('The Pokémon filter section did not expose a readable stage option.');
  advancedFilterCoverage.pokemonStage = stageOption.label;
  await clickAdvancedFilterOption(pokemonSectionTitle, stageOption.label, false);
  await waitForPageCondition(
    `return Boolean(new URLSearchParams(window.location.search).get('stage'));`,
    'a Pokémon stage filter to synchronize to the URL',
    30_000,
  );
  await clickAdvancedFilterOption(pokemonSectionTitle, stageOption.label, true);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('stage') === null;`,
    'clearing the temporary Pokémon stage filter',
    30_000,
  );

  const trainerSectionTitle = await resolveAdvancedFilterSectionTitle('trainer');
  await openAdvancedFilterSection(trainerSectionTitle, '[role="dialog"] button[aria-pressed]');
  const trainerOption = (await readAdvancedFilterOptions(trainerSectionTitle))?.find((option) => !option.pressed);
  if (!trainerOption) throw new Error('The trainer filter section did not expose an unselected trainer type.');
  advancedFilterCoverage.trainerType = trainerOption.label;
  await clickAdvancedFilterOption(trainerSectionTitle, trainerOption.label, false);
  await waitForPageCondition(
    `return Boolean(new URLSearchParams(window.location.search).get('trainer'));`,
    'a trainer type filter to synchronize to the URL',
    30_000,
  );
  await clickAdvancedFilterOption(trainerSectionTitle, trainerOption.label, true);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('trainer') === null;`,
    'clearing the temporary trainer type filter',
    30_000,
  );

  const energySectionTitle = await resolveAdvancedFilterSectionTitle('energy');
  await openAdvancedFilterSection(energySectionTitle, '[role="dialog"] button[aria-pressed]');
  const energyOption = (await readAdvancedFilterOptions(energySectionTitle))?.find((option) => !option.pressed);
  if (!energyOption) throw new Error('The energy filter section did not expose an unselected energy type.');
  advancedFilterCoverage.energyType = energyOption.label;
  await clickAdvancedFilterOption(energySectionTitle, energyOption.label, false);
  await waitForPageCondition(
    `return Boolean(new URLSearchParams(window.location.search).get('energy'));`,
    'an energy type filter to synchronize to the URL',
    30_000,
  );
  await clickAdvancedFilterOption(energySectionTitle, energyOption.label, true);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('energy') === null;`,
    'clearing the temporary energy type filter',
    30_000,
  );

  const marketSectionTitle = await resolveAdvancedFilterSectionTitle('market');
  await openAdvancedFilterSection(marketSectionTitle, '#tcg-price-min');
  const filterScreenshot = await captureScreenshot('iphone-safari-tcg-advanced-filters.png');
  partialArtifacts.tcgAdvancedFilterScreenshot = filterScreenshot;
  const priceMin = await waitForElement('#tcg-price-min');
  advancedFilterCoverage.marketMinimumPrice = 1;
  await setElementText(priceMin, '1');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('priceMin') === '1';`,
    'the market minimum price filter to synchronize to the URL',
    30_000,
  );
  await setElementText(priceMin, '');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('priceMin') === null;`,
    'clearing the temporary market minimum price filter',
    30_000,
  );
  const illustrator = await waitForElement('#tcg-illustrator');
  advancedFilterCoverage.marketIllustrator = 'Lunidex Unknown Illustrator';
  await setElementText(illustrator, 'Lunidex Unknown Illustrator');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('illustrator') === 'Lunidex Unknown Illustrator';`,
    'the market illustrator search to synchronize to the URL',
    30_000,
  );
  await setElementText(illustrator, '');
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('illustrator') === null;`,
    'clearing the temporary market illustrator search',
    30_000,
  );

  const closeFilters = await findOptionalElement('[role="dialog"] button[aria-label="Close"]', 5000);
  if (!closeFilters) throw new Error('The catalog filter sheet did not expose its accessible close control.');
  await clickElement(closeFilters);
  await waitForElement('main input[type="text"]');

  const firstCardLink = await waitForElement('main article h3 a[href*="/tcg/cards/"]', 30_000);
  const detailsHref = await webdriver('GET', `/session/${sessionId}/element/${firstCardLink['element-6066-11e4-a52e-4f735466cecf'] || firstCardLink.ELEMENT}/attribute/href`);
  await instrumentPriceCaptureRequests();
  await clickElement(firstCardLink);
  const detailPath = new URL(detailsHref, appBaseUrl).pathname;
  await waitForPath(detailPath, 45_000);
  await waitForElement('[role="dialog"] h2', 30_000);
  await waitForPageCondition(
    `return (window.__lunidexMobileDiagnostics?.priceCaptures ?? []).some((capture) => capture.body?.status === 'unavailable');`,
    'the isolated local price-history endpoint to confirm it is unavailable before touching any stored data',
    30_000,
  );
  const priceCaptureStatus = await executeInPage(
    `return window.__lunidexMobileDiagnostics.priceCaptures.at(-1) ?? null;`,
  );
  if (priceCaptureStatus?.status !== 200 || priceCaptureStatus?.body?.status !== 'unavailable') {
    throw new Error('Card detail opened without the expected no-database price-history response; stopping before any further detail interaction.');
  }
  const detailScreenshot = await captureScreenshot('iphone-safari-tcg-card-detail.png');
  partialArtifacts.tcgDetailScreenshot = detailScreenshot;
  const imageButton = await findOptionalElement(
    "//*[@role='dialog']//button[contains(translate(@aria-label, 'IMAGE', 'image'), 'image')]",
    5000,
    'xpath',
  );
  if (!imageButton) throw new Error('The card detail did not expose its safe image-viewer action.');
  await clickElement(imageButton);
  await waitForElement('[data-testid="tcg-card-image-viewer"]', 15_000);
  const imageViewerScreenshot = await captureScreenshot('iphone-safari-tcg-card-image-viewer.png');
  partialArtifacts.tcgImageViewerScreenshot = imageViewerScreenshot;
  const closeImageViewer = await waitForElement('[data-testid="tcg-card-image-viewer"] button[aria-label="Close"]', 10_000);
  await clickElement(closeImageViewer);
  await waitForElementToBeRemoved('[data-testid="tcg-card-image-viewer"]', 'card image viewer');
  await webdriver('POST', `/session/${sessionId}/back`, {});
  await waitForPath('/en/tcg', 45_000);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('view') === 'table'
      && new URLSearchParams(window.location.search).get('rarity') !== null
      && document.querySelector('main input[type="text"]')?.value === '';`,
    'the catalog filters to remain available after closing card details',
    30_000,
  );

  const firstSetLink = await waitForElement('main article a[href*="/tcg/sets/"]', 20_000);
  const setHref = await webdriver('GET', `/session/${sessionId}/element/${firstSetLink['element-6066-11e4-a52e-4f735466cecf'] || firstSetLink.ELEMENT}/attribute/href`);
  const setPath = new URL(setHref, appBaseUrl).pathname;
  await clickElement(firstSetLink);
  await waitForPath(setPath, 45_000);
  await waitForElement('main h1', 30_000);
  const cardSeriesScreenshot = await captureScreenshot('iphone-safari-tcg-card-series.png');
  partialArtifacts.tcgCardSeriesScreenshot = cardSeriesScreenshot;
  await webdriver('POST', `/session/${sessionId}/back`, {});
  await waitForPath('/en/tcg', 45_000);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('view') === 'table'
      && new URLSearchParams(window.location.search).get('rarity') !== null
      && document.querySelectorAll('main article').length > 0;`,
    'returning from a card series to the same filtered catalog results',
    45_000,
  );

  const beforeRefreshUrl = await executeInPage('return window.location.href;');
  await webdriver('POST', `/session/${sessionId}/refresh`, {});
  await waitForPath('/en/tcg', 45_000);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('view') === 'table'
      && new URLSearchParams(window.location.search).get('rarity') !== null
      && document.querySelectorAll('main article').length > 0;`,
    'catalog sort, rarity, view, and results to survive a Safari refresh',
    60_000,
  );

  const clearRarityChip = await waitForElement('button[aria-label^="Clear: Rarity:"]', 20_000);
  await clickElement(clearRarityChip);
  await waitForPageCondition(
    `return new URLSearchParams(window.location.search).get('rarity') === null
      && new URLSearchParams(window.location.search).get('set') === null
      && document.querySelectorAll('main article').length > 0;`,
    'clearing rarity while keeping the all-collections catalog available',
    60_000,
  );
  const allCollectionsState = await readCatalogState();
  if (!allCollectionsState.loadMore) {
    throw new Error(`The all-collections catalog did not expose its explicit load-more control after clearing rarity (${allCollectionsState.cards} cards visible).`);
  }
  const scrollState = await touchScrollTowardLoadMore(allCollectionsState.cards);
  const paginationWasAvailable = true;
  if (scrollState.cards <= allCollectionsState.cards) {
    throw new Error(`Touch scrolling did not load another catalog page (still ${scrollState.cards} cards).`);
  }
  const paginationScreenshot = await captureScreenshot('iphone-safari-tcg-catalog-after-scroll.png');
  partialArtifacts.tcgPaginationScreenshot = paginationScreenshot;

  // XCUITest 12.22.8 maps these mobile commands to background(seconds) and activateApp(bundleId).
  await webdriver('POST', `/session/${sessionId}/execute/sync`, {
    script: 'mobile: backgroundApp',
    args: [{ seconds: 3 }],
  });
  await webdriver('POST', `/session/${sessionId}/execute/sync`, {
    script: 'mobile: activateApp',
    args: [{ bundleId: 'com.apple.mobilesafari' }],
  });
  await waitForPath('/en/tcg', 45_000);
  await waitForPageCondition(
    `return document.querySelector('main input[type="text"]') !== null;`,
    'Safari to resume on the catalog after entering the background',
    30_000,
  );
  const resumeScreenshot = await captureScreenshot('iphone-safari-tcg-after-resume.png');
  partialArtifacts.tcgResumeScreenshot = resumeScreenshot;

  return {
    durationMs: Date.now() - startedAt,
    initialCards: initialState.cards,
    searchedFor: searchTerm,
    searchedCards: searchState.cards,
    sortSelection,
    searchKeyboardVisible,
    languageSelector: tcgLanguage
      ? {
        value: tcgLanguage.value,
        selectedLabel: tcgLanguage.selectedLabel,
        availableOptions: tcgLanguage.options,
        selectionChange: {
          status: 'excluded',
          reason: 'Changing the TCG language writes the browse preference to persistent IndexedDB storage.',
        },
      }
      : { status: 'not-exposed', selectionChange: { status: 'not-tested' } },
    viewModes: {
      exercised: ['table', 'scan', 'visual'],
      screenshots: viewModeScreenshots,
    },
    advancedFilterCoverage,
    safePriceCapture: priceCaptureStatus,
    safeDetailActions: ['opened card detail', 'opened and closed card image viewer', 'used Safari Back'],
    seriesNavigation: { path: setPath, screenshot: cardSeriesScreenshot, returnedToCatalog: true },
    allCollectionsFirstPageCards: allCollectionsState.cards,
    cardsAfterScroll: scrollState.cards,
    paginationWasAvailable,
    initialScreenshot,
    searchKeyboardScreenshot,
    searchScreenshot,
    emptyScreenshot,
    filterScreenshot,
    detailScreenshot,
    imageViewerScreenshot,
    cardSeriesScreenshot,
    paginationScreenshot,
    resumeScreenshot,
    beforeRefreshUrl,
    finalUrl: await executeInPage('return window.location.href;'),
    matrix: [
      { scenario: 'Initial catalog load and visible cards', status: 'passed' },
      { scenario: 'TCG language selector read-only inspection', status: tcgLanguage ? 'passed' : 'not-exposed' },
      { scenario: 'TCG language preference change', status: 'excluded', reason: 'It persists the user browse language in IndexedDB.' },
      { scenario: 'Search, native keyboard, matching result, clear, no-result, and reset', status: 'passed' },
      { scenario: 'Set selection and return to all collections', status: 'passed' },
      { scenario: 'Native iOS sort picker', status: 'passed', method: sortSelection.method },
      { scenario: 'Rarity filter and query persistence after refresh', status: 'passed' },
      { scenario: 'Table, scan, and visual display modes', status: 'passed' },
      { scenario: 'Pokémon type, minimum HP, and stage filters', status: 'passed' },
      { scenario: 'Trainer and energy filters', status: 'passed' },
      { scenario: 'Market minimum price and illustrator search', status: 'passed' },
      { scenario: 'Card details and image viewer', status: 'passed', priceCaptureStatus: 'unavailable; server DB credentials isolated' },
      { scenario: 'Card series navigation and return to catalog', status: 'passed' },
      { scenario: 'Touch pagination after clearing rarity', status: 'passed' },
      { scenario: 'Safari refresh and background/resume', status: 'passed' },
      { scenario: 'Purchase, compare, collection, wishlist, signup, save, and mutation actions', status: 'excluded', reason: 'These actions can persist account or personal data.' },
      { scenario: 'Offline/network error injection', status: 'not-tested', reason: 'No network interception or local TCGdex stub is configured in this runner.' },
    ],
    steps: [
      'Opened the TCG card catalog in Safari and waited for cards',
      'Focused the search field and found a card by its visible name',
      'Cleared search and verified the explicit empty state',
      'Reset the empty search and recovered catalog results',
      'Selected and cleared an expansion, then browsed all collections',
      'Changed sort order and checked URL synchronization',
      'Applied rarity and exercised table, scan, and visual views',
      'Exercised Pokémon type, HP, stage, trainer, energy, price, and illustrator filters, clearing each temporary filter',
      'Opened a card detail and image viewer with Supabase disabled in the local server process',
      'Navigated from a card to its series and returned to the same catalog state',
      'Refreshed Safari and checked catalog state persistence',
      'Scrolled the catalog on the touchscreen to exercise load-more',
      'Backgrounded Safari, resumed it, and checked the catalog route',
    ],
  };
}

async function touchScrollPage() {
  const size = await webdriver('POST', `/session/${sessionId}/execute/sync`, {
    script: 'return { width: window.innerWidth, height: window.innerHeight, y: window.scrollY };',
    args: [],
  });
  const x = Math.max(1, Math.round(size.width * 0.5));
  const startY = Math.max(1, Math.round(size.height * 0.82));
  const endY = Math.max(1, Math.round(size.height * 0.28));
  await webdriver('POST', `/session/${sessionId}/actions`, {
    actions: [{
      type: 'pointer',
      id: 'lunidex-touch-scroll',
      parameters: { pointerType: 'touch' },
      actions: [
        { type: 'pointerMove', duration: 0, x, y: startY },
        { type: 'pointerDown', button: 0 },
        { type: 'pause', duration: 100 },
        { type: 'pointerMove', duration: 550, x, y: endY },
        { type: 'pointerUp', button: 0 },
      ],
    }],
  });
  await webdriver('DELETE', `/session/${sessionId}/actions`);
  await new Promise((resolve) => setTimeout(resolve, 700));
  const afterY = await webdriver('POST', `/session/${sessionId}/execute/sync`, {
    script: 'return window.scrollY;',
    args: [],
  });
  if (afterY <= size.y) throw new Error('The Safari page did not scroll after a touch gesture.');
}

async function captureScreenshot(fileName) {
  const base64 = await webdriver('GET', `/session/${sessionId}/screenshot`);
  const output = path.join(artifacts, fileName);
  writeFileSync(output, Buffer.from(base64, 'base64'));
  return output;
}

async function captureLogs() {
  const captured = { supportedTypes: [], browser: [], pageDiagnostics: null, failures: [] };
  try {
    const types = await webdriver('GET', `/session/${sessionId}/log/types`);
    captured.supportedTypes = Array.isArray(types) ? types : [];
    if (captured.supportedTypes.includes('browser')) {
      captured.browser = await webdriver('POST', `/session/${sessionId}/log`, { type: 'browser' });
    }
  } catch (error) {
    captured.failures.push(error instanceof Error ? error.message : String(error));
  }
  try {
    captured.pageDiagnostics = await webdriver('POST', `/session/${sessionId}/execute/sync`, {
      script: `return window.__lunidexMobileDiagnostics ?? null;`,
      args: [],
    });
  } catch (error) {
    captured.failures.push(error instanceof Error ? error.message : String(error));
  }
  writeFileSync(path.join(artifacts, 'iphone-safari-logs.json'), `${JSON.stringify(captured, null, 2)}\n`);
  return captured;
}

async function startSession(device) {
  const wdaPort = Number(process.env.APPIUM_WDA_PORT ?? 8100);
  if (!Number.isInteger(wdaPort) || wdaPort < 1 || wdaPort > 65535) {
    throw new Error('APPIUM_WDA_PORT must be a valid TCP port.');
  }
  if (await isPortOpen(wdaPort)) {
    throw new Error(`WebDriverAgent port ${wdaPort} is already in use. Set APPIUM_WDA_PORT or stop the existing WDA session first.`);
  }
  const alwaysMatch = {
    platformName: 'iOS',
    browserName: 'Safari',
    'appium:automationName': 'XCUITest',
    'appium:udid': device.identifier,
    'appium:deviceName': device.name || 'iPhone',
    'appium:newCommandTimeout': 120,
    'appium:wdaLaunchTimeout': 120_000,
    'appium:wdaStartupRetries': 3,
    'appium:wdaLocalPort': wdaPort,
    'appium:showXcodeLog': true,
    'appium:includeSafariInWebviews': true,
  };
  if (device.operatingSystemVersion) {
    alwaysMatch['appium:platformVersion'] = device.operatingSystemVersion;
  }
  if (process.env.IOS_TEAM_ID) {
    alwaysMatch['appium:xcodeOrgId'] = process.env.IOS_TEAM_ID;
    alwaysMatch['appium:xcodeSigningId'] = process.env.IOS_SIGNING_ID || 'Apple Development';
  }
  const response = await webdriver('POST', '/session', { capabilities: { alwaysMatch } }, 300_000);
  sessionId = response.sessionId || response['sessionId'];
  if (!sessionId) throw new Error('Appium created a session without returning a session ID.');
}

async function runScenario(device) {
  await startSession(device);
  try {
  await webdriver('POST', `/session/${sessionId}/url`, { url: appBaseUrl }, 60_000);

  await webdriver('POST', `/session/${sessionId}/execute/sync`, {
    script: `
      window.__lunidexMobileDiagnostics = { errors: [], rejections: [], failedResources: [] };
      window.addEventListener('error', (event) => window.__lunidexMobileDiagnostics.errors.push({ message: event.message, source: event.filename, line: event.lineno }));
      window.addEventListener('unhandledrejection', (event) => window.__lunidexMobileDiagnostics.rejections.push(String(event.reason)));
      const resources = performance.getEntriesByType('resource');
      for (const entry of resources) if (entry.responseStatus >= 400) window.__lunidexMobileDiagnostics.failedResources.push({ url: entry.name, status: entry.responseStatus });
      return document.readyState;
    `,
    args: [],
  });

  const installDismiss = await findOptionalElement(
    '//div[@role="dialog" and @aria-labelledby="pwa-install-title"]//button[normalize-space(.)="Not now"]',
    8000,
    'xpath',
  );
  if (installDismiss) {
    await clickElement(installDismiss);
    await waitForElementToBeRemoved('[role="dialog"][aria-labelledby="pwa-install-title"]', 'iOS install prompt');
  }

  const cookieReject = await findOptionalElement(
    '//div[@role="region" and @aria-labelledby="cookie-consent-title"]//button[normalize-space(.)="Reject all"]',
    8000,
    'xpath',
  );
  if (cookieReject) {
    await clickElement(cookieReject);
    await waitForElementToBeRemoved('[role="region"][aria-labelledby="cookie-consent-title"]', 'cookie consent banner');
  }

  const menuButton = await waitForElement('button[aria-label="Open Menu"]');
  await clickElement(menuButton);
  const pokedexLink = await waitForElement('#lunidex-home-mobile-menu a[href="/en/pokedex"]');
  await clickElement(pokedexLink);
  await waitForPath('/en/pokedex');
  await waitForElement('main h1');
  await touchScrollPage();

  const screenshot = await captureScreenshot('iphone-safari-pokedex.png');
  partialArtifacts.screenshot = screenshot;

  await webdriver('POST', `/session/${sessionId}/url`, { url: new URL('/en/team', appBaseUrl).toString() }, 60_000);
  await waitForPath('/en/team');
  const teamActions = await waitForElement('main details.team-actions-menu summary');
  await clickElement(teamActions);
  const importButton = await waitForElement(
    "//main//details[contains(@class, 'team-actions-menu')]//button[contains(normalize-space(.), 'Import Showdown')]",
    20_000,
    'xpath',
  );
  await clickElement(importButton);
  const importTextArea = await waitForElement('textarea');
  await clickElement(importTextArea);
  const textAreaId = importTextArea['element-6066-11e4-a52e-4f735466cecf'] || importTextArea.ELEMENT;
  await webdriver('POST', `/session/${sessionId}/element/${textAreaId}/value`, {
    text: 'Pikachu',
    value: [...'Pikachu'],
  });
  const importedValue = await webdriver('POST', `/session/${sessionId}/execute/sync`, {
    script: 'return document.querySelector("textarea")?.value ?? "";',
    args: [],
  });
  if (importedValue !== 'Pikachu') throw new Error('Safari did not enter the test text into the team import field.');

  const keyboardVisible = await detectNativeKeyboard();
  const keyboardScreenshot = await captureScreenshot('iphone-safari-team-keyboard.png');
  partialArtifacts.keyboardScreenshot = keyboardScreenshot;
  const tcgCatalog = await runTcgCatalogScenario();
  partialArtifacts.tcgCatalog = tcgCatalog;
  const diagnostics = await captureLogs();
  partialArtifacts.logs = path.join(artifacts, 'iphone-safari-logs.json');
  if (keyboardVisible !== true) {
    throw new Error('The iOS keyboard was not verifiably visible in the native accessibility tree after focusing the team import field. Screenshots and logs were retained.');
  }
  const report = {
    status: 'passed',
    testedAt: new Date().toISOString(),
    device: {
      name: device.name || 'iPhone',
      model: device.modelCode || null,
      osVersion: device.operatingSystemVersion || null,
      connection: device.interface || null,
    },
    url: appBaseUrl,
    steps: [
      'Safari opened the local Lunidex URL',
      'More menu opened by accessibility selector',
      'Pokédex link activated',
      'Safari reached /en/pokedex',
      'touch scroll gesture changed scroll position',
      'device screenshot saved',
      'team import dialog opened',
      'keyboard text entered into team import field',
      ...tcgCatalog.steps,
    ],
    tcgCatalog,
    screenshot,
    keyboardScreenshot,
    keyboardVisible,
    logs: path.join(artifacts, 'iphone-safari-logs.json'),
    diagnostics,
  };
  writeFileSync(path.join(artifacts, 'iphone-safari-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  return report;
  } catch (error) {
    if (!partialArtifacts.logs) {
      try {
        partialArtifacts.diagnostics = await captureLogs();
      } catch (diagnosticError) {
        partialArtifacts.diagnosticFailure = diagnosticError instanceof Error ? diagnosticError.message : String(diagnosticError);
      }
      partialArtifacts.logs = path.join(artifacts, 'iphone-safari-logs.json');
    }
    throw error;
  }
}

async function cleanup() {
  if (sessionId) {
    try { await webdriver('DELETE', `/session/${sessionId}`, undefined, 30_000); } catch { /* The device may already have dropped its session. */ }
  }
  for (const child of startedProcesses.reverse()) {
    if (child.exitCode !== null) continue;
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
}

let report;
try {
  parsePort(process.env.APPIUM_PORT ?? '4723', 'APPIUM_PORT');
  parsePort(process.env.MOBILE_WEB_PORT ?? '3100', 'MOBILE_WEB_PORT');
  const preflight = run(process.execPath, ['scripts/mobile/preflight.mjs', '--ios'], { stdio: 'inherit' });
  if (preflight.status !== 0) throw new Error('iOS preflight did not pass.');
  const device = chooseDevice(getDeviceRecords());
  await ensureAppServer();
  await ensureAppiumServer();
  report = await runScenario(device);
  process.stdout.write(`\nReal iPhone Safari scenario passed.\nScreenshot: ${report.screenshot}\nReport: ${path.join(artifacts, 'iphone-safari-report.json')}\nLogs: ${report.logs}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  writeFileSync(path.join(artifacts, 'iphone-safari-report.json'), `${JSON.stringify({ status: 'failed', testedAt: new Date().toISOString(), error: message, artifacts: partialArtifacts }, null, 2)}\n`);
  process.stderr.write(`\nReal iPhone Safari scenario failed: ${message}\nReport: ${path.join(artifacts, 'iphone-safari-report.json')}\n`);
  process.exitCode = 1;
} finally {
  await cleanup();
}
