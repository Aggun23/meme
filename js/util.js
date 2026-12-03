// 공용 도우미: 문자열 처리, 초성 변환, 복사·다운로드, 토스트
// 짤패드의 데이터나 화면 상태는 여기서 다루지 않는다.

const $ = id => document.getElementById(id);

// HTML 문자열에 값을 끼워 넣을 때 태그·따옴표가 깨지지 않게 바꾼다
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);

// ── 한글 초성 ──────────────────────────────────────────
const CHOSUNG = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const HANGUL_FIRST = 0xAC00, HANGUL_LAST = 0xD7A3, SYLLABLES_PER_CHOSUNG = 588;

// 한글 한 글자의 초성. 한글이 아니면 null
function chosungOf(ch) {
  const code = ch.charCodeAt(0);
  if (code < HANGUL_FIRST || code > HANGUL_LAST) return null;
  return CHOSUNG[Math.floor((code - HANGUL_FIRST) / SYLLABLES_PER_CHOSUNG)];
}

// '가챠 실패' → 'ㄱㅊ ㅅㅍ' (한글이 아닌 글자는 그대로)
const toChosung = str => Array.from(str, ch => chosungOf(ch) || ch).join('');

// ── 이름순 정렬 ────────────────────────────────────────
// '(경악)', '!라이드…'처럼 기호로 시작하는 이름은 기호를 떼고 비교한다
const sortName = label => label.replace(/^[^가-힣a-zA-Z0-9]+/, '').trim();
const compareByLabel = (a, b) => sortName(a.label).localeCompare(sortName(b.label), 'ko');

// ── 복사·다운로드 ──────────────────────────────────────
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    // 클립보드 API가 막힌 환경에서는 예전 방식으로 복사한다
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e2) {}
    ta.remove();
  }
}

function downloadFile(url, fileName) {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ── 파일 크기 ──────────────────────────────────────────
const MB = 1024 * 1024;

function formatBytes(bytes) {
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)}MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes}B`;
}

// 큰 파일 기준. 위에서부터 처음 맞는 것 하나를 쓴다
//   100MB: GitHub이 파일을 받지 않는다 / 50MB: GitHub이 경고한다 / 20MB: 디코 무료 계정 첨부 한도
const SIZE_LEVELS = [
  { min: 100 * MB, level: 'block',  text: 'GitHub에 올릴 수 없는 크기 (100MB 이상)' },
  { min: 50 * MB,  level: 'danger', text: 'GitHub 경고 크기 (50MB 이상)' },
  { min: 20 * MB,  level: 'warn',   text: '디코 무료 첨부 한도(20MB) 넘음' },
  { min: 10 * MB,  level: 'heavy',  text: '무거움 (10MB 이상, 열 때 느림)' },
];
const sizeLevelOf = bytes => SIZE_LEVELS.find(l => bytes >= l.min) || null;

// ── 토스트 ─────────────────────────────────────────────
let toastTimer = null;

function showToast(message, duration = 1400) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
}

// ── 이미지를 못 불러왔을 때 ────────────────────────────
// 깨진 이미지 아이콘 대신, 이름이 적힌 어두운 네모를 보여준다
function showNameIfBroken(img, name, size) {
  img.addEventListener('error', () => {
    const fontSize = Math.round(Math.min(size / 6, size * 0.9 / Math.max(Array.from(name).length, 1)));   // 긴 이름은 작게
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<rect width="100%" height="100%" fill="#1d2229"/>` +
      `<text x="50%" y="50%" fill="#f2f1ed" font-family="sans-serif" font-size="${fontSize}" ` +
      `text-anchor="middle" dominant-baseline="central">${escapeHtml(name)}</text></svg>`;
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }, { once: true });
}
