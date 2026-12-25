const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  settings: null,
  projects: [],
  project: null,
  script: null,
  inspection: null,
  preview: null,
  run: null,
  exports: [],
  selectedExport: null,
  pollTimer: null,
  starting: false,
};

const modeDescriptions = {
  'Full-page cinematic scroll': 'A scripted scroll through the page with explicit waits and section framing.',
  'Selected sections': 'Capture only the sections selected in the ordered browser-action list.',
  'Single section': 'Frame one website section for a focused still or short capture.',
  'Hero only': 'Capture the opening composition without a full-page scroll.',
  'Interaction sequence': 'Declare hovers, taps, clicks, and waits in order.',
  'Full-screen page capture': 'Preserve the source viewport proportions instead of forcing a social crop.',
  'Full-page still capture': 'Capture a long page and slice it without silently reducing readability.',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message ?? `Request failed (${response.status}).`);
    error.details = payload.error;
    error.status = response.status;
    throw error;
  }
  return payload;
}

function setActivity(title, detail) {
  $('#activity-title').textContent = title;
  $('#activity-detail').textContent = detail;
}

function showError(error) {
  const details = error.details ?? {};
  $('#error-message').textContent = details.message ?? error.message ?? String(error);
  $('#error-action').textContent = [details.correctiveAction, details.stepId ? `Failed step: ${details.stepId}` : ''].filter(Boolean).join(' · ');
  $('#error-panel').classList.remove('hidden');
  if (!$('#view-new').classList.contains('active')) showView('new');
  setActivity('Needs attention', details.code ?? 'Local service error');
}

function clearError() {
  $('#error-panel').classList.add('hidden');
}

function show(node, visible = true) {
  node.classList.toggle('hidden', !visible);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function projectFileUrl(projectId, path) {
  return `/api/projects/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(path)}`;
}

function runFileUrl(runId, path) {
  return `/api/runs/${encodeURIComponent(runId)}/file?path=${encodeURIComponent(path)}`;
}

function exportFileUrl(entry, path) {
  const report = entry.manifestPath ?? entry.reportPath;
  return `/api/exports/file?manifest=${encodeURIComponent(report)}&file=${encodeURIComponent(path)}`;
}

function renderOverview() {
  const project = state.project;
  $('#overview-project').innerHTML = project
    ? `<strong>${escapeHtml(project.name)}</strong><br><span class="muted">${escapeHtml(project.url)}</span><br><span class="hint">${escapeHtml(project.id)}</span>`
    : 'No project selected. Choose <strong>New Capture</strong> to inspect a website or open a local project.';
}

function renderProjectSelector() {
  const select = $('#project-selector');
  const current = select.value;
  select.innerHTML = '<option value="">New project</option>' + state.projects.map((project) => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)} · ${escapeHtml(project.url)}</option>`).join('');
  if (state.projects.some((project) => project.id === current)) select.value = current;
  if (state.project && state.projects.some((project) => project.id === state.project.id)) select.value = state.project.id;
}

function setProjectDetails(details) {
  state.project = details.project;
  state.script = details.script;
  state.inspection = details.inspection;
  const projectIndex = state.projects.findIndex((project) => project.id === details.project.id);
  if (projectIndex >= 0) state.projects[projectIndex] = details.project;
  else state.projects.push(details.project);
  state.projects.sort((left, right) => left.name.localeCompare(right.name));
  $('#project').value = details.project.name;
  $('#url').value = details.script.url;
  renderProjectSelector();
  $('#project-selector').value = details.project.id;
  renderOverview();
  if (details.inspection) populateInspection();
  if (!$('#setup-panel').classList.contains('hidden')) populateSetup();
}

async function loadProject(id, open = false) {
  clearError();
  try {
    const details = await api(`/api/projects/${encodeURIComponent(id)}`);
    setProjectDetails(details);
    show($('#inspection-panel'), Boolean(details.inspection));
    show($('#setup-panel'), false);
    show($('#preview-panel'), false);
    show($('#results-panel'), false);
    if (open) showView('new');
  } catch (error) {
    showError(error);
  }
}

function inspectionNeedsRefresh(inspection) {
  const selectors = inspection.sections.map((section) => section.selector);
  return inspection.sections.some((section) => !section.fingerprint) || new Set(selectors).size !== selectors.length;
}

function populateInspection() {
  const inspection = state.inspection;
  if (!inspection) return;
  $('#inspection-title').textContent = inspection.title || state.project?.name || 'Website inspection';
  $('#inspection-url').textContent = inspection.finalUrl;
  $('#inspection-viewport').textContent = `${inspection.viewport.width} × ${inspection.viewport.height}`;
  $('#inspection-height').textContent = `${inspection.document.scrollHeight.toLocaleString()} px`;
  $('#inspection-sections').textContent = String(inspection.sections.length);
  $('#inspection-fonts').textContent = inspection.fonts.status;
  const needsRefresh = inspectionNeedsRefresh(inspection);
  const details = [
    ...(needsRefresh ? ['Warning: Legacy inspection selectors are ambiguous or lack fingerprints. Refresh inspection before choosing a section.'] : []),
    `${inspection.images.loaded}/${inspection.images.count} images loaded`,
    `${inspection.media.canvases} canvas(es), ${inspection.media.videos} video(es)`,
    `${inspection.fixedOrSticky.length} fixed/sticky element(s) detected`,
    ...inspection.warnings.map((warning) => `Warning: ${warning}`),
    ...inspection.errors.map((error) => `Browser/network: ${error}`),
  ];
  $('#inspection-details').innerHTML = details.map((item) => `<li class="${item.startsWith('Warning') || item.startsWith('Browser') ? 'warning' : ''}">${escapeHtml(item)}</li>`).join('');
  const select = $('#section-select');
  const previous = select.value;
  select.disabled = needsRefresh;
  select.innerHTML = needsRefresh
    ? '<option value="">Refresh inspection to generate unique section selectors</option>'
    : '<option value="">Viewport / opening</option>' + inspection.sections.map((section, index) => `<option value="${index}">${index + 1}. ${escapeHtml(section.tag)} · ${escapeHtml(section.text.slice(0, 70))}</option>`).join('');
  if (!needsRefresh && [...select.options].some((option) => option.value === previous)) select.value = previous;
  show($('#inspection-panel'), true);
}

function selectedSection() {
  const index = $('#section-select').value;
  return index === '' ? undefined : state.inspection?.sections[Number(index)];
}

function selectedViewport() {
  const value = $('#viewport').value;
  return value === 'custom' ? undefined : value;
}

function selectedFocal() {
  const value = $('#focal').value;
  if (value !== 'manual') return value;
  return { x: Number($('#focal-x').value), y: Number($('#focal-y').value) };
}

function selectedProfile() {
  return $('#profile').value;
}

function populateStudioEndingControls(script) {
  const ending = script?.studioEnding;
  $('#studio-ending').value = ending?.enabled ? 'empathy-studio' : 'off';
  $('#studio-ending-profile').value = ending?.profile || './ending.json';
  $('#studio-ending-duration').value = String(ending?.durationSeconds ?? 1.5);
  $('#studio-ending-carousel').checked = ending?.carousel ?? true;
  $('#studio-ending-reel').checked = ending?.reel ?? true;
}

function scriptWithStudioEndingControls(script) {
  const enabled = $('#studio-ending').value === 'empathy-studio';
  if (!enabled && !script.studioEnding) return script;
  const duration = Number($('#studio-ending-duration').value);
  return {
    ...script,
    studioEnding: {
      ...(script.studioEnding ?? {}),
      enabled,
      ...(enabled ? { profile: $('#studio-ending-profile').value.trim() || './ending.json' } : {}),
      carousel: $('#studio-ending-carousel').checked,
      reel: $('#studio-ending-reel').checked,
      ...(enabled ? { durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 1.5 } : {}),
    },
  };
}

function updateStudioEndingEditor() {
  try {
    const script = scriptWithStudioEndingControls(parseEditorScript());
    $('#script-editor').value = JSON.stringify(script, null, 2);
    updateTimelineStatus(script);
  } catch (error) {
    showError(error);
  }
}

function populateSetup() {
  if (!state.script) return;
  const profile = state.project?.lastProfile ?? 'instagram-reel';
  $('#profile').value = profile;
  $('#mode').value = state.project?.mode ?? 'Full-page cinematic scroll';
  const viewport = state.script.viewport;
  $('#viewport').value = viewport.width === 1440 && viewport.height === 900 ? 'desktop' : viewport.width === 360 && viewport.height === 640 && viewport.deviceScaleFactor === 3 ? 'mobile' : 'custom';
  $('#fps').value = String(state.script.fps);
  $('#script-editor').value = JSON.stringify(state.script, null, 2);
  updateTimelineStatus(state.script);
  populateStudioEndingControls(state.script);
  $('#mode-description').textContent = modeDescriptions[$('#mode').value] ?? modeDescriptions['Full-page cinematic scroll'];
}

function parseEditorScript() {
  try {
    return JSON.parse($('#script-editor').value);
  } catch (error) {
    throw new Error(`Capture script is not valid JSON: ${error.message}`);
  }
}

function stepDurationMs(step) {
  if (typeof step.wait === 'number') return step.wait;
  if ('scrollTo' in step || 'scrollBy' in step) return step.duration ?? 1000;
  if ('waitForSelector' in step) return step.duration ?? 1000;
  return step.waitAfter ?? 0;
}

function timelineDurationMs(script) {
  return (script.steps ?? []).reduce((total, step) => total + stepDurationMs(step), 0);
}

function updateTimelineStatus(script) {
  const total = timelineDurationMs(script);
  const fps = Number(script.fps) || 30;
  const frames = Math.max(1, Math.round((total / 1000) * fps));
  const short = total < 3000;
  const status = $('#timeline-status');
  status.textContent = `Timeline: ${(total / 1000).toFixed(1)} seconds · ${frames} frames at ${fps} fps${short ? ' — short timeline; review before running' : ''}`;
  status.classList.toggle('warning', short);
}

async function saveConfiguration() {
  if (!state.project) throw new Error('Inspect or select a project before saving configuration.');
  const script = parseEditorScript();
  updateTimelineStatus(script);
  const payload = {
    script,
    name: $('#project').value.trim(),
    profile: selectedProfile(),
    mode: $('#mode').value,
    fps: Number($('#fps').value),
    ...(selectedViewport() ? { viewport: selectedViewport() } : {}),
  };
  const details = await api(`/api/projects/${encodeURIComponent(state.project.id)}/configuration`, { method: 'PUT', body: payload });
  setProjectDetails(details);
  $('#config-status').textContent = 'Saved locally.';
  return details;
}

async function inspectCurrentProject(isRefresh = false) {
  clearError();
  const url = $('#url').value.trim();
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Use an absolute http:// or https:// URL.');
  } catch (error) {
    showError(new Error(error.message.includes('http') ? error.message : 'Enter an absolute http:// or https:// URL.'));
    return;
  }
  const id = $('#project-selector').value;
  const button = $('#inspect-button');
  button.disabled = true;
  setActivity('Inspecting', 'Loading the real page structure');
  try {
    const body = { url, ...(selectedViewport() ? { viewport: selectedViewport() } : {}) };
    const details = id
      ? await api(`/api/projects/${encodeURIComponent(id)}/inspect`, { method: 'POST', body })
      : await api('/api/projects/inspect', { method: 'POST', body: { ...body, name: $('#project').value.trim() } });
    if (!details.inspection) throw new Error('The inspection service did not return a report.');
    setProjectDetails(details);
    show($('#inspection-panel'), true);
    show($('#setup-panel'), false);
    show($('#preview-panel'), false);
    show($('#results-panel'), false);
    setActivity('Inspection ready', `${details.inspection.sections.length} section/footer stops · ${details.inspection.warnings.length} warnings`);
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
}

function applyModeTemplate() {
  try {
    const script = parseEditorScript();
    const section = selectedSection();
    const selector = section?.selector;
    const sections = state.inspection?.sections?.slice(0, 4) ?? [];
    const wait = (id, milliseconds) => ({ id, wait: milliseconds });
    const scroll = (id, target, duration = 1500) => ({ id, scrollTo: target, duration, easing: 'easeInOut' });
    const scrollBy = (id, distance, duration = 2000) => ({ id, scrollBy: distance, duration, easing: 'easeInOut' });
    const pageHeight = state.inspection?.document?.scrollHeight ?? 2400;
    const scrollDistance = Math.max(100, Math.round((pageHeight - script.viewport.height) / 3));
    const mode = $('#mode').value;
    if ((mode === 'Single section' || mode === 'Interaction sequence') && !selector) {
      throw new Error('Select an inspected section before applying this mode.');
    }
    if (mode === 'Selected sections' && sections.length === 0) {
      throw new Error('Inspect a page with sections before applying Selected sections.');
    }
    let steps;
    if (mode === 'Hero only') steps = [wait('settle', 1000)];
    else if (mode === 'Single section') steps = [scroll('scroll-section', selector), wait('hold-section', 600)];
    else if (mode === 'Interaction sequence') steps = [{ id: 'wait-section', waitForSelector: selector, duration: 1000 }, wait('hold-interaction', 500)];
    else if (mode === 'Selected sections') steps = [...sections.map((item, index) => scroll(`scroll-section-${index + 1}`, item.selector)), wait('hold-sections', 600)];
    else steps = [
      wait('settle', 1000),
      scrollBy('scroll-page-1', scrollDistance),
      scrollBy('scroll-page-2', scrollDistance),
      scrollBy('scroll-page-3', scrollDistance),
      wait('hold-end', 3000),
    ];
    script.steps = steps;
    const lastStep = steps[steps.length - 1].id;
    if ($('#profile').value === 'instagram-reel') {
      delete script.stills;
    } else {
      const stills = { ...(script.stills ?? {}) };
      if (mode === 'Hero only') stills.slides = [{ id: 'opening', atStep: lastStep, focal: 'center' }];
      else if (mode === 'Single section') stills.slides = [{ id: 'section', atStep: lastStep, selector, focal: 'center' }];
      else if (mode === 'Selected sections') stills.slides = sections.map((item, index) => ({ id: `section-${index + 1}`, atStep: `scroll-section-${index + 1}`, selector: item.selector, focal: 'center' }));
      else if (!stills.slides?.length) stills.slides = [{ id: 'opening', atStep: lastStep, focal: 'center' }];
      if (mode === 'Full-screen page capture' || mode === 'Full-page still capture') {
        $('#profile').value = 'full-screen';
        stills.fullPage = { atStep: lastStep, sliceHeight: 1920, overlap: 120, settleMs: 2500 };
      } else {
        delete stills.fullPage;
      }
      script.stills = stills;
    }
    $('#script-editor').value = JSON.stringify(script, null, 2);
    updateTimelineStatus(script);
    $('#config-status').textContent = 'Template applied; review and save.';
  } catch (error) {
    showError(error);
  }
}

async function previewFraming() {
  clearError();
  const button = $('#preview-button');
  button.disabled = true;
  try {
    await saveConfiguration();
    const preview = await api(`/api/projects/${encodeURIComponent(state.project.id)}/preview`, {
      method: 'POST',
      body: {
        profile: selectedProfile(),
        ...(selectedViewport() ? { viewport: selectedViewport() } : {}),
        focal: selectedFocal(),
        ...(selectedSection() ? { selector: selectedSection().selector } : {}),
      },
    });
    state.preview = preview;
    const canvas = $('#preview-canvas');
    canvas.classList.toggle('source-size', selectedProfile() === 'full-screen');
    canvas.style.aspectRatio = selectedProfile() === 'instagram-carousel' ? '4 / 5' : selectedProfile() === 'instagram-reel' ? '9 / 16' : 'auto';
    const image = $('#preview-image');
    image.src = projectFileUrl(state.project.id, preview.previewFile);
    $('#preview-status').textContent = `Real ${selectedProfile()} preview · ${preview.inspection.title}`;
    show($('#preview-panel'), true);
    $('#preview-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActivity('Preview ready', 'Real browser screenshot and crop');
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
}

function runCounts(run) {
  if (run.framesExpected) return `Frames ${run.framesCaptured ?? 0}/${run.framesExpected}`;
  if (run.outputsExpected) return `Stills ${run.outputsCaptured ?? 0}/${run.outputsExpected}`;
  return '';
}

function renderRun(run) {
  state.run = run;
  const elapsed = Math.max(0, (Date.now() - Date.parse(run.startedAt)) / 1000).toFixed(1);
  const counts = runCounts(run);
  setActivity(run.status === 'running' ? run.stage : run.status, [run.message, run.currentStep, counts, `${elapsed}s elapsed`].filter(Boolean).join(' · '));
  $('#context-title').textContent = 'Capture activity';
  $('#context-body').innerHTML = `<p><strong>${escapeHtml(run.message)}</strong></p><p class="muted">Stage: ${escapeHtml(run.stage)}${run.currentStep ? `<br>Step: ${escapeHtml(run.currentStep)}` : ''}</p><p class="muted">Output: ${escapeHtml(run.outputDirectory)}</p>`;
  const running = run.status === 'running';
  show($('#run-button'), !running);
  show($('#cancel-button'), running);
  if (!running) renderResults(run);
}

async function pollRun(runId) {
  clearTimeout(state.pollTimer);
  try {
    const run = await api(`/api/runs/${encodeURIComponent(runId)}`);
    if (state.run?.runId !== runId) return;
    renderRun(run);
    if (run.status === 'running') state.pollTimer = setTimeout(() => pollRun(runId), 500);
  } catch (error) {
    showError(error);
  }
}

async function startCapture() {
  if (state.starting || state.run?.status === 'running') return;
  clearError();
  state.starting = true;
  try {
    await saveConfiguration();
    const run = await api(`/api/projects/${encodeURIComponent(state.project.id)}/captures`, { method: 'POST', body: { profile: selectedProfile() } });
    state.run = run;
    show($('#results-panel'), false);
    show($('#preview-panel'), true);
    renderRun(run);
    pollRun(run.runId);
  } catch (error) {
    showError(error);
  } finally {
    state.starting = false;
  }
}

function addMetric(container, value, label) {
  const metric = element('div', 'metric');
  metric.append(element('strong', '', value), element('span', '', label));
  container.append(metric);
}

function addResultLink(container, label, url) {
  const link = element('a', '', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  container.append(link);
}

function renderValidation(container, result) {
  container.innerHTML = '';
  if (!result) {
    container.append(element('li', 'warning', state.run?.error?.message ?? 'No validation result was produced.'));
    return;
  }
  const validations = Array.isArray(result.validation) ? result.validation : [result.validation];
  const endingValidation = state.run?.result?.endingValidation;
  for (const validation of [...validations, ...(endingValidation ? [endingValidation] : [])]) {
    for (const check of validation.checks ?? []) {
      container.append(element('li', check.passed ? 'success' : 'warning', `${check.passed ? 'PASS' : 'FAIL'} · ${check.name}: expected ${check.expected}, got ${check.actual}`));
    }
    for (const warning of validation.warnings ?? []) container.append(element('li', 'warning', warning));
  }
  for (const warning of state.run?.result?.warnings ?? []) container.append(element('li', 'warning', warning));
  if (state.run?.error) container.append(element('li', 'warning', `${state.run.error.code}: ${state.run.error.message}`));
  for (const file of state.run?.preservedFiles ?? []) container.append(element('li', 'warning', `Preserved diagnostic: ${file}`));
}

function renderResults(run) {
  show($('#results-panel'), true);
  $('#results-title').textContent = run.status === 'completed' ? 'Capture complete' : run.status === 'completed_with_warnings' ? 'Capture complete with warnings' : run.status === 'cancelled' ? 'Capture cancelled' : run.status === 'partial' ? 'Partial capture — not a final export' : 'Capture failed';
  const result = run.result;
  $('#results-summary').textContent = [run.message, result?.outputDirectory, run.partial ? 'Partial output is preserved for diagnosis.' : ''].filter(Boolean).join(' · ');
  const metrics = $('#result-metrics');
  const preview = $('#result-preview');
  metrics.innerHTML = '';
  preview.innerHTML = '';
  if (result?.manifest?.output) {
    const output = result.manifest.output;
    addMetric(metrics, `${output.width} × ${output.height}`, 'actual dimensions');
    addMetric(metrics, `${output.durationSeconds.toFixed(3)} s`, 'actual duration');
    addMetric(metrics, output.frameRate, 'actual frame rate');
    addMetric(metrics, `${output.codec} · ${output.pixelFormat}`, 'codec / pixel format');
    addMetric(metrics, Object.values(output.color ?? {}).join(' · '), 'colour tags');
    addMetric(metrics, formatBytes(output.bytes), 'file size');
    const video = element('video', 'result-media');
    video.controls = true;
    video.preload = 'metadata';
    video.src = runFileUrl(run.runId, output.file);
    preview.append(video);
    const ending = result.manifest.studioEnding;
    if (ending) {
      addMetric(metrics, `${ending.width} × ${ending.height}`, 'native ending dimensions');
      if (ending.durationSeconds) addMetric(metrics, `${ending.durationSeconds} s`, 'end-card hold');
      addResultLink(preview, 'Open native studio end-card', runFileUrl(run.runId, ending.file));
    }
  } else if (result?.manifest?.outputs) {
    const outputs = result.manifest.outputs;
    const fullPage = outputs.find((output) => output.kind === 'full-page');
    addMetric(metrics, String(outputs.length), 'manifest outputs');
    addMetric(metrics, fullPage ? `${fullPage.width} × ${fullPage.height}` : `${outputs[0]?.width ?? '—'} × ${outputs[0]?.height ?? '—'}`, fullPage ? 'full-page dimensions' : 'first still dimensions');
    addMetric(metrics, String(result.validation.length), 'validation reports');
    addMetric(metrics, formatBytes(outputs.reduce((total, output) => total + (output.bytes ?? 0), 0)), 'still bytes');
    if (result.contactSheetPath) {
      const image = element('img', 'result-media');
      image.alt = 'Capture contact sheet';
      image.src = runFileUrl(run.runId, result.contactSheetPath);
      preview.append(image);
    }
    const links = element('div', 'list');
    for (const output of outputs) addResultLink(links, `${output.id} · ${output.width} × ${output.height} · ${output.format}`, runFileUrl(run.runId, output.file));
    preview.append(links);
  }
  renderValidation($('#result-checks'), result);
  show($('#open-output-button'), Boolean(run.outputDirectory));
  show($('#view-report-button'), Boolean(result?.manifestPath || run.outputDirectory));
}

async function openLocal(path, revealFile = false) {
  try {
    await api('/api/open', { method: 'POST', body: { path, revealFile } });
    setActivity('Local folder requested', path);
  } catch (error) {
    showError(error);
  }
}

function renderExportList() {
  const query = $('#export-search').value.trim().toLowerCase();
  const filtered = state.exports.filter((entry) => [entry.projectName, entry.projectId, entry.profile, entry.status, entry.directory].join(' ').toLowerCase().includes(query));
  const list = $('#export-list');
  list.innerHTML = '';
  if (!filtered.length) {
    list.append(element('p', 'empty', state.exports.length ? 'No exports match this search.' : 'No local exports found yet.'));
    return;
  }
  for (const entry of filtered) {
    const row = element('button', 'export-row');
    row.type = 'button';
    row.append(element('strong', '', `${entry.projectName} · ${entry.profile}`), element('span', '', `${entry.format ?? 'local'} · ${entry.width && entry.height ? `${entry.width} × ${entry.height}` : 'source size'}`), element('span', entry.status.includes('completed') ? 'success' : 'warning', `${entry.status} · ${entry.createdAt ? new Date(entry.createdAt).toLocaleString() : 'local run'}`));
    row.addEventListener('click', () => showExportDetails(entry));
    list.append(row);
  }
}

function showExportDetails(entry) {
  state.selectedExport = entry;
  const body = $('#export-detail-body');
  body.innerHTML = `<p><strong>${escapeHtml(entry.projectName)}</strong> · ${escapeHtml(entry.profile)}</p><p class="muted">${escapeHtml(entry.directory)}</p><p>Status: ${escapeHtml(entry.status)}<br>Dimensions: ${entry.width && entry.height ? `${entry.width} × ${entry.height}` : 'source size'}<br>Warnings: ${entry.warnings.length}</p>`;
  if (entry.primaryFile) {
    const link = element('a', '', 'Open primary output');
    link.href = exportFileUrl(entry, entry.primaryFile);
    link.target = '_blank';
    body.append(link);
  }
  show($('#export-details'), true);
}

async function loadExports() {
  try {
    state.exports = await api('/api/exports');
    renderExportList();
  } catch (error) {
    showError(error);
  }
}

function toolText(tool) {
  return tool.available ? `${tool.version ?? 'Detected'} · ${tool.path ?? ''}` : `Unavailable · ${tool.error ?? 'Not detected'}`;
}

function applySettingsPayload(payload) {
  state.settings = payload.settings;
  $('#project-dir').value = payload.settings.projectDirectory;
  $('#output-dir').value = payload.settings.outputRoot;
  const fpsSelect = $('#default-fps');
  if (![...fpsSelect.options].some((option) => option.value === String(payload.settings.defaultFps))) {
    fpsSelect.add(new Option(`${payload.settings.defaultFps} fps`, String(payload.settings.defaultFps)));
  }
  fpsSelect.value = String(payload.settings.defaultFps);
  $('#default-viewport').value = payload.settings.defaultViewport;
  $('#log-level').value = payload.settings.logLevel;
  $('#ffmpeg').value = toolText(payload.detection.ffmpeg);
  $('#browser').value = toolText(payload.detection.browser);
  $('#diagnostic-log').textContent = payload.logs.length ? payload.logs.join('\n') : 'No log entries.';
}

async function loadSettings() {
  try {
    applySettingsPayload(await api('/api/settings'));
    $('#settings-status').textContent = 'Loaded from local settings.';
  } catch (error) {
    showError(error);
  }
}

async function saveSettings() {
  try {
    const payload = await api('/api/settings', {
      method: 'PUT',
      body: {
        projectDirectory: $('#project-dir').value,
        outputRoot: $('#output-dir').value,
        defaultFps: Number($('#default-fps').value),
        defaultViewport: $('#default-viewport').value,
        logLevel: $('#log-level').value,
      },
    });
    applySettingsPayload(payload);
    state.projects = await api('/api/projects');
    renderProjectSelector();
    $('#settings-status').textContent = 'Settings saved locally.';
    setActivity('Settings saved', 'Local defaults updated');
  } catch (error) {
    showError(error);
  }
}

function showView(name) {
  const views = ['overview', 'new', 'exports', 'settings'];
  views.forEach((view) => $(`#view-${view}`).classList.toggle('active', view === name));
  $$('.nav button').forEach((button) => button.classList.toggle('active', button.dataset.view === name));
  const titles = { overview: 'Overview', new: 'New Capture', exports: 'Exports', settings: 'Settings' };
  $('#context-title').textContent = titles[name];
  if (name === 'overview') {
    $('#context-body').innerHTML = '<p>Choose <strong>New Capture</strong> to begin, or review real local exports.</p>';
    renderOverview();
  } else if (name === 'new') {
    $('#context-body').innerHTML = '<p>URL → inspect → setup → real preview → run → review.</p><p class="muted">Every capture is reproducible from the saved JSON script.</p>';
  } else if (name === 'exports') {
    $('#context-body').innerHTML = '<p>Search real local manifests and reports.</p><p class="muted">A file existing is not proof of playability.</p>';
    loadExports();
  } else if (name === 'settings') {
    $('#context-body').innerHTML = '<p>Local paths, defaults, tool detection, and diagnostics.</p><p class="muted">No accounts, billing, sync, or analytics.</p>';
    loadSettings();
  }
  if (name !== 'new' && state.run?.status === 'running') setActivity(state.run.stage, state.run.message);
}

function bindEvents() {
  $$('.nav button, [data-go]').forEach((button) => button.addEventListener('click', () => showView(button.dataset.view ?? button.dataset.go)));
  $('#error-dismiss').addEventListener('click', clearError);
  $('#inspect-button').addEventListener('click', () => inspectCurrentProject());
  $('#refresh-inspection').addEventListener('click', () => inspectCurrentProject(true));
  $('#setup-button').addEventListener('click', () => { populateSetup(); show($('#setup-panel'), true); $('#setup-panel').scrollIntoView({ behavior: 'smooth' }); });
  $('#mode').addEventListener('change', () => { $('#mode-description').textContent = modeDescriptions[$('#mode').value]; });
  for (const id of ['studio-ending', 'studio-ending-profile', 'studio-ending-duration', 'studio-ending-carousel', 'studio-ending-reel']) {
    $(`#${id}`).addEventListener('change', updateStudioEndingEditor);
  }
  $('#script-editor').addEventListener('input', () => {
    try { updateTimelineStatus(parseEditorScript()); } catch {
      $('#timeline-status').textContent = 'Timeline: invalid JSON';
      $('#timeline-status').classList.add('warning');
    }
  });
  $('#script-editor').addEventListener('change', () => {
    try { populateStudioEndingControls(parseEditorScript()); } catch (error) { showError(error); }
  });
  $('#apply-mode').addEventListener('click', applyModeTemplate);
  $('#save-configuration').addEventListener('click', () => saveConfiguration().catch(showError));
  $('#preview-button').addEventListener('click', previewFraming);
  $('#safe-zones').addEventListener('change', (event) => $('#preview-canvas').classList.toggle('show-safe-zones', event.target.checked));
  $('#focal').addEventListener('change', () => show($('#manual-focal'), $('#focal').value === 'manual'));
  $('#run-button').addEventListener('click', startCapture);
  $('#cancel-button').addEventListener('click', async () => {
    if (!state.run || !window.confirm('Cancel this capture? Partial output will be preserved and will not be a final export.')) return;
    try { await api(`/api/runs/${encodeURIComponent(state.run.runId)}/cancel`, { method: 'POST' }); pollRun(state.run.runId); } catch (error) { showError(error); }
  });
  $('#another-button').addEventListener('click', () => {
    clearTimeout(state.pollTimer);
    state.run = null;
    ['inspection-panel', 'setup-panel', 'preview-panel', 'results-panel'].forEach((id) => show($(`#${id}`), false));
    show($('#run-button'), true);
    show($('#cancel-button'), false);
    showView('new');
  });
  $('#rerun-button').addEventListener('click', startCapture);
  $('#open-output-button').addEventListener('click', () => { if (state.run) openLocal(state.run.outputDirectory); });
  $('#view-report-button').addEventListener('click', () => {
    if (!state.run) return;
    const path = state.run.result?.manifestPath ?? `${state.run.outputDirectory}/capture-report.json`;
    window.open(runFileUrl(state.run.runId, path), '_blank', 'noopener');
  });
  $('#export-search').addEventListener('input', renderExportList);
  $('#open-export').addEventListener('click', () => { if (state.selectedExport) openLocal(state.selectedExport.directory); });
  $('#export-manifest').addEventListener('click', () => {
    const entry = state.selectedExport;
    if (entry) window.open(exportFileUrl(entry, entry.manifestPath ?? entry.reportPath), '_blank', 'noopener');
  });
  $('#project-selector').addEventListener('change', (event) => {
    if (event.target.value) loadProject(event.target.value, true);
    else {
      state.project = null;
      state.script = null;
      state.inspection = null;
      $('#project').value = '';
      $('#url').value = '';
      ['inspection-panel', 'setup-panel', 'preview-panel', 'results-panel'].forEach((id) => show($(`#${id}`), false));
      renderOverview();
    }
  });
  $('#save-settings').addEventListener('click', saveSettings);
  $('#refresh-detection').addEventListener('click', loadSettings);
  $('#refresh-logs').addEventListener('click', loadSettings);
}

async function init() {
  bindEvents();
  try {
    const payload = await api('/api/settings');
    applySettingsPayload(payload);
    state.projects = await api('/api/projects');
    renderProjectSelector();
    renderOverview();
    const lastId = payload.settings.lastProjectId;
    if (lastId && state.projects.some((project) => project.id === lastId)) await loadProject(lastId);
    setActivity('Ready', 'Connected to local nj-reels services');
  } catch (error) {
    showError(error);
  }
}

init();
