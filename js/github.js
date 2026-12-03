// GitHub에 바로 저장: 새로 등록한 짤 파일과 pads.js를 커밋 하나로 저장소에 올린다.
// 브라우저에서 GitHub API를 직접 부른다. 토큰은 이 브라우저(localStorage)에만 저장되고 다른 곳으로 보내지 않는다.

const GITHUB_STORAGE_KEY = 'jjalpad_github_v1';
const GITHUB_API = 'https://api.github.com';

let githubBusy = false;
let loadedPadsText = null;   // 이 페이지가 불러온 pads.js 원문. 저장할 때 GitHub 쪽이 그사이 바뀌었는지 비교한다
let startupPadsJs = '';      // 원문을 못 읽었을 때(index.html을 더블클릭해 연 경우) 대신 쓰는, 처음 상태

// ── 연결 설정 ──────────────────────────────────────────
// 주소가 아이디.github.io/저장소/ 이면 저장소를 알아서 채운다
function guessRepo() {
  const host = location.hostname;
  if (!host.endsWith('.github.io')) return '';
  const owner = host.slice(0, -'.github.io'.length);
  const first = location.pathname.split('/').filter(Boolean)[0];
  return first && !first.includes('.') ? `${owner}/${first}` : `${owner}/${host}`;
}

function loadGithubSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(GITHUB_STORAGE_KEY) || '{}') || {}; } catch (e) {}
  return { repo: saved.repo || guessRepo(), branch: saved.branch || '', token: saved.token || '' };
}

// 'https://github.com/아이디/저장소.git' 같은 주소를 붙여 넣어도 '아이디/저장소'로 바꾼다
const normalizeRepo = text => text.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');

function storeGithubSettings(settings) {
  try { localStorage.setItem(GITHUB_STORAGE_KEY, JSON.stringify(settings)); } catch (e) {}
}

// '아이디/저장소' → API 주소 앞부분
function repoBase(settings) {
  const [owner, repo] = settings.repo.split('/').map(s => (s || '').trim());
  if (!owner || !repo) throw new Error("저장소는 '아이디/저장소' 형식으로 적어 주세요. (예: Aggun23/meme)");
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

// ── GitHub API ─────────────────────────────────────────
function explainGithubError(status, message, method) {
  if (status === 401) return '토큰이 틀렸거나 만료됐어요. GitHub 연결에서 토큰을 다시 넣어 주세요.';
  if (status === 403 && /rate limit/i.test(message)) return 'GitHub에 요청을 너무 많이 보냈어요. 잠시 뒤 다시 해 주세요. (토큰을 넣어 두면 한도가 늘어나요)';
  if (status === 403) return '토큰에 이 저장소 쓰기 권한이 없어요. 토큰 설정에서 Contents 권한을 Read and write로 바꿔 주세요.';
  if (status === 404) return '저장소나 브랜치를 찾지 못했어요. 저장소 이름을 확인하고, 토큰에 이 저장소가 선택돼 있는지 확인해 주세요.';
  if (status === 409) return '저장소가 비어 있어서 저장할 수 없어요.';
  if (status === 422 && method === 'PATCH') return '저장하는 사이에 GitHub에 다른 변경이 올라왔어요. 한 번 더 저장해 주세요.';
  return `GitHub 오류 ${status}${message ? `: ${message}` : ''}`;
}

async function githubApi(settings, method, path, body) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (settings.token) headers.Authorization = `Bearer ${settings.token}`;
  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(GITHUB_API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  } catch (e) {
    throw new Error('GitHub에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
  }
  if (res.ok) return res.status === 204 ? null : res.json();

  let message = '';
  try { message = (await res.json()).message || ''; } catch (e) {}
  const error = new Error(explainGithubError(res.status, message, method));
  error.status = res.status;
  throw error;
}

// 브랜치를 비워 두면 저장소의 기본 브랜치를 쓴다
async function resolveBranch(settings, base) {
  return settings.branch || (await githubApi(settings, 'GET', base)).default_branch;
}

const branchPath = branch => branch.split('/').map(encodeURIComponent).join('/');

function base64ToText(b64) {
  const bytes = Uint8Array.from(atob(b64.replace(/\s/g, '')), ch => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error(`'${file.name}' 파일을 읽지 못했어요.`));
    reader.readAsDataURL(file);
  });
}

// 저장소에 있는 텍스트 파일 내용. 없으면 null
async function readRemoteText(settings, base, path, ref) {
  try {
    const file = await githubApi(settings, 'GET', `${base}/contents/${encodeURIComponent(path)}?ref=${ref}`);
    return base64ToText(file.content || '');
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

// ── 저장 상태 표시 ─────────────────────────────────────
const pendingFilePads = () => state.pads.filter(p => p._file);
const baselinePadsJs = () => loadedPadsText ?? startupPadsJs;

function updateSaveStatus(message, kind) {
  const el = $('saveStatus');
  if (!el || !state.editMode) return;
  if (message) {   // 저장 중이거나 결과를 알릴 때
    el.innerHTML = message;
    el.className = `save-status ${kind || ''}`;
    return;
  }
  if (githubBusy) return;
  const files = pendingFilePads();
  const changed = buildPadsJs() !== baselinePadsJs();
  if (!changed && !files.length) {
    el.textContent = '✔ 저장할 변경 없음';
    el.className = 'save-status clean';
    return;
  }
  const parts = [];
  if (changed) parts.push('태그·목록이 바뀜');
  if (files.length) parts.push(`올릴 새 파일 ${files.length}개 (${formatBytes(files.reduce((sum, p) => sum + p._file.size, 0))})`);
  el.textContent = `● 저장 안 됨: ${parts.join(' · ')}`;
  el.className = 'save-status dirty';
}

// ── 저장 ───────────────────────────────────────────────
function commitMessage(files) {
  if (!files.length) return '짤패드: pads.js 수정';
  const names = files.slice(0, 3).map(p => p.label).join(', ');
  return `짤패드: 새 짤 ${files.length}개 추가 (${names}${files.length > 3 ? ' 외' : ''})`;
}

function setBusy(busy, message) {
  githubBusy = busy;
  $('saveGithubBtn').disabled = busy;
  if (message) updateSaveStatus(message, 'busy');
}

async function saveToGitHub() {
  if (githubBusy) return;
  const settings = loadGithubSettings();
  if (!settings.repo || !settings.token) {
    openGithubPanel();
    showToast('먼저 GitHub 연결에서 저장소와 토큰을 넣어 주세요.', 3000);
    return;
  }
  const files = pendingFilePads();
  const blocked = files.filter(p => p._file.size >= 100 * MB);
  if (blocked.length) {
    showToast(`❌ 100MB가 넘는 파일은 올릴 수 없어요: ${blocked.map(p => p.label).join(', ')}`, 5000);
    return;
  }

  const padsText = buildPadsJs();
  setBusy(true, '⏳ GitHub 상태를 확인하는 중…');
  try {
    const base = repoBase(settings);
    const branch = await resolveBranch(settings, base);
    const ref = await githubApi(settings, 'GET', `${base}/git/ref/heads/${branchPath(branch)}`);
    const headSha = ref.object.sha;
    const headCommit = await githubApi(settings, 'GET', `${base}/git/commits/${headSha}`);

    // 이 페이지를 연 뒤에 GitHub의 pads.js가 바뀌었으면(다른 기기에서 저장 등) 덮어쓰기 전에 묻는다
    const remoteText = await readRemoteText(settings, base, 'pads.js', headSha);
    if (remoteText === padsText && !files.length) {
      loadedPadsText = padsText;
      setBusy(false);
      updateSaveStatus();
      showToast('GitHub과 이미 똑같아요. 저장할 게 없어요.');
      return;
    }
    if (remoteText !== null && remoteText !== baselinePadsJs() && remoteText !== padsText) {
      const overwrite = confirm(
        'GitHub에 있는 pads.js가 이 페이지를 연 뒤에 바뀌었어요.\n' +
        '(다른 기기에서 저장했거나, 방금 저장한 게 아직 사이트에 반영되기 전일 수 있어요.)\n\n' +
        '이대로 저장하면 GitHub 쪽에서 바뀐 내용은 사라져요. 덮어쓸까요?\n\n' +
        '[취소]를 누르고 1~2분 뒤 새로고침하면 최신 내용으로 다시 고칠 수 있어요.');
      if (!overwrite) {
        setBusy(false);
        updateSaveStatus('저장을 취소했어요. 1~2분 뒤 새로고침해서 최신 내용으로 다시 고쳐 주세요.', 'error');
        return;
      }
    }

    // 파일마다 blob을 만들고, 그것들을 묶어 커밋 하나로 브랜치에 올린다
    const tree = [];
    const padsBlob = await githubApi(settings, 'POST', `${base}/git/blobs`, { content: padsText, encoding: 'utf-8' });
    tree.push({ path: 'pads.js', mode: '100644', type: 'blob', sha: padsBlob.sha });
    for (const [i, p] of files.entries()) {
      setBusy(true, `⏳ 새 짤 파일 올리는 중… (${i + 1}/${files.length}) ${escapeHtml(p.label)} ${formatBytes(p._file.size)}`);
      const blob = await githubApi(settings, 'POST', `${base}/git/blobs`, { content: await fileToBase64(p._file), encoding: 'base64' });
      tree.push({ path: padFilePath(p), mode: '100644', type: 'blob', sha: blob.sha });
    }
    setBusy(true, '⏳ 커밋 만드는 중…');
    const newTree = await githubApi(settings, 'POST', `${base}/git/trees`, { base_tree: headCommit.tree.sha, tree });
    const commit = await githubApi(settings, 'POST', `${base}/git/commits`, { message: commitMessage(files), tree: newTree.sha, parents: [headSha] });
    await githubApi(settings, 'PATCH', `${base}/git/refs/heads/${branchPath(branch)}`, { sha: commit.sha, force: false });

    // 저장 끝: 올린 파일은 대기 목록에서 뺀다 (화면에는 임시 주소로 계속 보인다)
    files.forEach(p => { delete p._file; });
    loadedPadsText = padsText;
    setBusy(false);
    render();   // ⬆ 새 파일 표시를 지운다 (저장 결과 문구보다 먼저)
    const link = `https://github.com/${settings.repo}/commit/${commit.sha}`;
    updateSaveStatus(`☁️ 저장 완료! 1~2분 뒤 사이트에 반영돼요. <a href="${escapeHtml(link)}" target="_blank" rel="noopener">커밋 보기</a>`, 'done');
    showToast(`☁️ GitHub에 저장했어요!${files.length ? ` (새 파일 ${files.length}개 포함)` : ''}`, 3000);
  } catch (e) {
    setBusy(false);
    updateSaveStatus(`❌ 저장 실패: ${escapeHtml(e.message)}`, 'error');
    showToast('저장하지 못했어요. 편집 배너의 안내를 확인해 주세요.', 3000);
  }
}

// ── 연결 설정 패널 ─────────────────────────────────────
const githubPanel = $('githubPanel');

function openGithubPanel() {
  const settings = loadGithubSettings();
  $('ghRepo').value = settings.repo;
  $('ghBranch').value = settings.branch;
  $('ghToken').value = settings.token;
  $('ghResult').textContent = settings.token ? '토큰이 저장돼 있어요.' : '';
  $('ghResult').className = 'gh-result';
  githubPanel.hidden = false;
}

async function saveGithubPanel() {
  const settings = {
    repo: normalizeRepo($('ghRepo').value),
    branch: $('ghBranch').value.trim(),
    token: $('ghToken').value.trim(),
  };
  storeGithubSettings(settings);
  $('ghRepo').value = settings.repo;
  const result = $('ghResult');
  result.className = 'gh-result';
  result.textContent = '⏳ 연결 확인 중…';
  try {
    const repo = await githubApi(settings, 'GET', repoBase(settings));
    const branch = settings.branch || repo.default_branch;
    await githubApi(settings, 'GET', `${repoBase(settings)}/git/ref/heads/${branchPath(branch)}`);
    if (!settings.token) {
      result.textContent = `저장소는 찾았어요 (${repo.full_name}). 저장하려면 토큰도 넣어 주세요.`;
      result.className = 'gh-result warn';
    } else if (repo.permissions && !repo.permissions.push) {
      result.textContent = `${repo.full_name}에 쓰기 권한이 없는 계정이에요.`;
      result.className = 'gh-result error';
    } else {
      result.textContent = `✔ 연결됨: ${repo.full_name} (${branch} 브랜치)`;
      result.className = 'gh-result ok';
    }
  } catch (e) {
    result.textContent = `❌ ${e.message}`;
    result.className = 'gh-result error';
  }
}

$('githubSettingsBtn').addEventListener('click', () => (githubPanel.hidden ? openGithubPanel() : (githubPanel.hidden = true)));
$('ghSaveSettings').addEventListener('click', saveGithubPanel);
$('ghForget').addEventListener('click', () => {
  storeGithubSettings({ ...loadGithubSettings(), token: '' });
  $('ghToken').value = '';
  $('ghResult').textContent = '이 브라우저에서 토큰을 지웠어요.';
  $('ghResult').className = 'gh-result';
});
$('saveGithubBtn').addEventListener('click', saveToGitHub);

// ── 시작할 때 ──────────────────────────────────────────
function initGithub() {
  startupPadsJs = buildPadsJs();
  // 화면에 쓰인 pads.js와 같은 주소로 원문을 한 번 더 읽어 둔다
  fetch(`pads.js?v=${ASSET_VERSION}`)
    .then(res => (res.ok ? res.text() : null))
    .then(text => { loadedPadsText = text; updateSaveStatus(); })
    .catch(() => {});

  // 올리지 않은 새 파일이 있거나 편집 중 바뀐 게 있으면 창을 닫기 전에 묻는다
  window.addEventListener('beforeunload', e => {
    if (pendingFilePads().length || (state.editMode && buildPadsJs() !== baselinePadsJs())) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
