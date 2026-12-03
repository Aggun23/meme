// 파일 점검: pads.js의 짤 목록과 GitHub 저장소의 images 폴더를 비교한다.
//   - 목록에는 있는데 파일이 없는 짤 (사이트에서 깨져 보임)
//   - 이름의 대소문자·한글 조합 방식만 달라서 못 찾는 파일
//   - 폴더에는 있는데 목록에 없는 파일
//   - 큰 파일, 겹치는 항목
// 고친 내용은 'GitHub에 저장'을 눌러야 저장소에 반영된다.

const checkPanel = $('checkPanel');
let repoFiles = null;   // { files: Map(경로 → 크기), repo, branch }

// 대소문자와 한글 조합 방식(NFC/NFD)을 무시하고 비교하기 위한 값
const looseName = path => path.normalize('NFC').toLowerCase();

async function runFileCheck() {
  const settings = loadGithubSettings();
  checkPanel.hidden = false;
  if (!settings.repo) {
    checkPanel.innerHTML = panelHead('🔍 파일 점검') +
      '<p class="check-note">어느 저장소를 볼지 몰라요. <b>🔑 GitHub 연결</b>에서 저장소 이름을 먼저 넣어 주세요.</p>';
    return;
  }
  checkPanel.innerHTML = panelHead('🔍 파일 점검') + '<p class="check-note">⏳ GitHub에서 파일 목록을 받는 중…</p>';
  try {
    const base = repoBase(settings);
    const branch = await resolveBranch(settings, base);
    const tree = await githubApi(settings, 'GET', `${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const files = new Map(tree.tree
      .filter(e => e.type === 'blob' && e.path.startsWith('images/') && !e.path.startsWith('images/assets/'))
      .map(e => [e.path, e.size]));
    files.forEach((size, path) => { state.fileSizes[path] = size; });
    repoFiles = { files, repo: settings.repo, branch };
    renderCheckResult();
    render();
  } catch (e) {
    checkPanel.innerHTML = panelHead('🔍 파일 점검') + `<p class="check-note error">❌ ${escapeHtml(e.message)}</p>`;
  }
}

function analyzeFiles() {
  const { files } = repoFiles;
  const byLooseName = new Map([...files.keys()].map(path => [looseName(path), path]));
  const used = new Set();
  const result = { missing: [], misnamed: [], pending: [], orphans: [], big: [], dupPaths: [], dupLabels: [] };

  const pathCount = new Map(), labelCount = new Map();
  state.pads.forEach(p => {
    const path = padFilePath(p);
    pathCount.set(path, (pathCount.get(path) || 0) + 1);
    labelCount.set(p.label, (labelCount.get(p.label) || 0) + 1);

    if (p._file) { result.pending.push(p); used.add(path); return; }
    if (files.has(path)) { used.add(path); return; }
    const actual = byLooseName.get(looseName(path));
    if (actual && !used.has(actual)) { used.add(actual); result.misnamed.push({ p, actual }); return; }
    result.missing.push(p);
  });

  result.orphans = [...files.keys()].filter(path => !used.has(path)).sort((a, b) => a.localeCompare(b, 'ko'));
  result.dupPaths = [...pathCount].filter(([, n]) => n > 1).map(([path]) => path);
  result.dupLabels = [...labelCount].filter(([, n]) => n > 1).map(([label]) => label);

  const sizes = new Map(files);
  result.pending.forEach(p => sizes.set(padFilePath(p), p._file.size));
  result.big = [...sizes].filter(([, size]) => sizeLevelOf(size)).sort((a, b) => b[1] - a[1]);
  result.totalSize = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  result.fileCount = sizes.size;
  return result;
}

// ── 결과 그리기 ────────────────────────────────────────
const panelHead = title =>
  `<div class="tool-panel-head"><strong>${title}</strong><button type="button" class="panel-close" data-close="checkPanel" title="닫기">✕</button></div>`;

function section(title, count, desc, rows, bulk) {
  if (!count) return '';
  return `
    <div class="check-section">
      <div class="check-title">${title} <span class="check-count">${count}</span>${bulk || ''}</div>
      ${desc ? `<div class="check-desc">${desc}</div>` : ''}
      <ul class="check-list">${rows.join('')}</ul>
    </div>`;
}

const fileName = path => escapeHtml(path.replace(/^images\//, ''));
const actionBtn = (action, value, text) =>
  `<button type="button" class="btn-mini" data-action="${action}" data-value="${escapeHtml(value)}">${text}</button>`;

function renderCheckResult() {
  if (!repoFiles) return;
  const r = analyzeFiles();
  const sizeTag = size => {
    const level = sizeLevelOf(size);
    return `<span class="size-badge ${level ? level.level : ''}">${formatBytes(size)}</span>`;
  };

  const html = [
    section('❌ 파일이 없는 짤', r.missing.length,
      'pads.js 목록에는 있는데 images 폴더에 파일이 없어서 사이트에서 깨져 보여요. 파일을 다시 올리거나 목록에서 빼세요.',
      r.missing.map(p => `<li><span class="check-name">${escapeHtml(p.label)}</span><span class="check-path">${fileName(padFilePath(p))}</span>${actionBtn('remove', padFilePath(p), '목록에서 빼기')}</li>`),
      actionBtn('remove-all', '', '모두 빼기')),
    section('⚠️ 이름이 조금 다른 파일', r.misnamed.length,
      '대소문자나 한글 조합 방식(맥에서 올린 파일 등)만 달라서 사이트가 파일을 못 찾아요. 목록의 경로를 실제 파일 이름으로 고치면 보여요.',
      r.misnamed.map(({ p, actual }) => {
        const why = padFilePath(p).normalize('NFC') === actual.normalize('NFC') ? '한글 조합 방식만 다름' : '대소문자가 다름';
        return `<li><span class="check-name">${escapeHtml(p.label)}</span><span class="check-path">${fileName(padFilePath(p))} → ${fileName(actual)} (${why})</span>${actionBtn('fix', padFilePath(p), '고치기')}</li>`;
      }),
      actionBtn('fix-all', '', '모두 고치기')),
    section('📂 등록 안 된 파일', r.orphans.length,
      'images 폴더에는 있는데 pads.js 목록에 없어서 사이트에 안 나와요. 등록하면 기본 분류(+짤, 영상은 +MEME)로 들어가요.',
      r.orphans.map(path => `<li><span class="check-name">${fileName(path)}</span>${sizeTag(repoFiles.files.get(path))}${actionBtn('register', path, '등록')}</li>`),
      actionBtn('register-all', '', '모두 등록')),
    section('⬆️ 올릴 차례인 새 파일', r.pending.length,
      "'GitHub에 저장'을 누르면 함께 올라가요.",
      r.pending.map(p => `<li><span class="check-name">${escapeHtml(p.label)}</span>${sizeTag(p._file.size)}</li>`)),
    section('📦 큰 파일', r.big.length,
      '10MB 이상은 열 때 느리고, 20MB를 넘으면 디코 무료 계정으로는 끌어다 놓아 보낼 수 없어요.',
      r.big.map(([path, size]) => `<li><span class="check-name">${fileName(path)}</span>${sizeTag(size)}<span class="check-path">${sizeLevelOf(size).text}</span></li>`)),
    section('🔁 겹치는 항목', r.dupPaths.length + r.dupLabels.length,
      '같은 파일이나 같은 이름이 두 번 이상 등록돼 있어요. 즐겨찾기 링크와 최근 사용은 이름으로 짤을 찾아서, 이름이 겹치면 헷갈릴 수 있어요.',
      [...r.dupPaths.map(path => `<li><span class="check-name">같은 파일</span><span class="check-path">${fileName(path)}</span></li>`),
       ...r.dupLabels.map(label => `<li><span class="check-name">같은 이름</span><span class="check-path">${escapeHtml(label)}</span></li>`)]),
  ].join('');

  const usage = r.totalSize / (1024 * MB);
  checkPanel.innerHTML = panelHead('🔍 파일 점검') + `
    <p class="check-summary">
      ${escapeHtml(repoFiles.repo)} (${escapeHtml(repoFiles.branch)}) · 짤 파일 ${r.fileCount}개 · 총 ${formatBytes(r.totalSize)}
      <span class="check-usage">GitHub Pages 한도 1GB 중 ${(usage * 100).toFixed(1)}%</span>
    </p>
    ${html || '<p class="check-note ok">✔ 문제없어요. 목록과 파일이 모두 맞아요.</p>'}`;
}

// ── 버튼 처리 ──────────────────────────────────────────
function removePad(p) {
  state.pads = state.pads.filter(x => x !== p);
  state.recent = state.recent.filter(x => x !== p);
}

function fixPath(p, actual) {
  if (p.video) p.video = actual;
  else p.image = actual;
}

function registerRepoFile(path) {
  const pad = makePad(path.replace(/^images\//, ''));
  pad.video ? (pad.video = path) : (pad.image = path);   // 저장소에 있는 실제 이름 그대로 쓴다
  if (!isRegistered(pad)) state.pads.push(pad);
}

checkPanel.addEventListener('click', e => {
  const btn = e.target.closest('[data-action]');
  if (!btn || !repoFiles) return;
  const r = analyzeFiles();
  const value = btn.dataset.value;
  const done = message => {
    renderCheckResult();
    render();
    renderRecent();
    showToast(`${message} 'GitHub에 저장'을 눌러야 반영돼요.`, 2500);
  };

  switch (btn.dataset.action) {
    case 'remove': removePad(r.missing.find(p => padFilePath(p) === value)); return done('목록에서 뺐어요.');
    case 'remove-all': r.missing.forEach(removePad); return done(`${r.missing.length}개를 목록에서 뺐어요.`);
    case 'fix': { const m = r.misnamed.find(x => padFilePath(x.p) === value); fixPath(m.p, m.actual); return done('경로를 고쳤어요.'); }
    case 'fix-all': r.misnamed.forEach(m => fixPath(m.p, m.actual)); return done(`${r.misnamed.length}개 경로를 고쳤어요.`);
    case 'register': registerRepoFile(value); return done('등록했어요.');
    case 'register-all': r.orphans.forEach(registerRepoFile); return done(`${r.orphans.length}개를 등록했어요.`);
  }
});

$('checkFilesBtn').addEventListener('click', runFileCheck);

// 패널 닫기 버튼 (GitHub 연결 패널과 같이 쓴다)
document.addEventListener('click', e => {
  const close = e.target.closest('.panel-close');
  if (close) $(close.dataset.close).hidden = true;
});
