import { node, document as makeDocument, walk, importMarkdown } from './model.mjs';
import { mountDocument } from './document.mjs?v=editor-rebuild';
const $ = id => document.getElementById(id);
const storageKey = 'personal-workbench-v1';
function initialState() {
  return { docs: [], recent: [], cover: '' };
}
let state;
try {
  state = JSON.parse(localStorage.getItem(storageKey)) ?? initialState();
} catch {
  state = initialState();
}
let current;
let unmountDocument;
const viewport = window.visualViewport;
function resizeWorkspace() {
  if (!viewport) return;
  document.documentElement.style.setProperty('--workspace-height', viewport.height + 'px');
}
viewport?.addEventListener('resize', resizeWorkspace);
resizeWorkspace();
let noticeTimer;
const mobile = matchMedia('(max-width: 640px)');

function create(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}
function button(text, label, action, className) {
  const element = create('button', className, text);
  if (label) {
    element.title = label;
    element.setAttribute('aria-label', label);
  }
  element.onclick = action;
  return element;
}
function notify(message) {
  $('notice').hidden = false;
  $('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3500);
}
function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return true;
  } catch {
    notify('浏览器存储空间不足，无法保存这次更改。');
    return false;
  }
}
function drawer(open) {
  $('drawer').hidden = !open;
  $('open').hidden = open;
  $('open').setAttribute('aria-expanded', String(open));
  $('shade').hidden = !open || !mobile.matches;
  $('page').inert = open && mobile.matches;
}
drawer(!mobile.matches);
mobile.addEventListener('change', () => drawer(!mobile.matches));
$('open').onclick = () => { drawer(true); $('close').focus(); };
$('close').onclick = $('shade').onclick = () => { drawer(false); $('open').focus(); };
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mobile.matches && !$('drawer').hidden) $('close').click();
});

function goto(doc, match) {
  current = doc;
  if (doc) {
    state.recent = [doc.id, ...state.recent.filter(id => id !== doc.id)];
    match?.parents.forEach(parent => { parent.collapsed = false; });
    save();
  }
  if (mobile.matches) drawer(false);
  render(match?.item.id);
}
$('home').onclick = () => { $('search').value = ''; goto(); };
$('search').oninput = renderLibrary;

function renderLibrary() {
  const query = $('search').value.trim().toLocaleLowerCase();
  $('home').classList.toggle('selected', !current);
  const rows = [];
  for (const doc of state.docs) {
    if (!query || doc.title.toLocaleLowerCase().includes(query)) {
      const row = button(doc.title, null, () => goto(doc), 'entry');
      row.classList.toggle('selected', current === doc && !query);
      rows.push(row);
    }
    if (!query) continue;
    for (const match of walk(doc.children)) {
      if (!match.item.text.toLocaleLowerCase().includes(query)) continue;
      const row = button(doc.title, null, () => goto(doc, match), 'entry');
      row.append(create('span', 'snippet', match.item.text));
      rows.push(row);
    }
  }
  if (!rows.length) rows.push(create('p', 'entry muted', query ? '未找到文档' : '暂无文档'));
  $('library').replaceChildren(...rows);
}

$('new').onclick = () => {
  const doc = makeDocument('未命名文档', [node()]);
  state.docs.push(doc);
  $('search').value = '';
  goto(doc);
  const title = $('page').querySelector('input');
  title.focus();
  title.select();
};
$('import').onclick = () => $('markdownFile').click();
$('markdownFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const source = await file.text();
    if (!source.trim()) return notify('这个 Markdown 文件是空的。');
    const doc = importMarkdown(source, file.name);
    state.docs.push(doc);
    $('search').value = '';
    goto(doc);
  } catch {
    notify('无法读取这个 Markdown 文件。');
  }
};

$('coverFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = create('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const previous = state.cover;
    state.cover = canvas.toDataURL('image/webp', 0.83);
    if (!save()) state.cover = previous;
    if (!current) render();
  } catch {
    notify('无法读取这张图片。');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

function renderHome() {
  const cover = create('div', 'cover');
  if (state.cover) cover.style.backgroundImage = 'url("' + state.cover + '")';
  cover.append(button('✎', '更换头图', () => $('coverFile').click(), 'icon'));
  const body = create('section', 'home-body');
  body.append(create('h1', '', 'Home'));
  if (state.recent.length) body.append(create('h2', '', '最近打开'));
  for (const id of state.recent) {
    const doc = state.docs.find(entry => entry.id === id);
    if (!doc) continue;
    const row = button('', null, () => goto(doc), 'entry recent-row');
    row.append(create('span', 'file-icon'), create('span', '', doc.title));
    body.append(row);
  }
  $('page').replaceChildren(cover, body);
}

function deleteDocument(doc) {
  if (!window.confirm('删除「' + (doc.title || '未命名文档') + '」？此操作无法撤销。')) return;
  const previous = state;
  state = {
    ...state,
    docs: state.docs.filter(entry => entry.id !== doc.id),
    recent: state.recent.filter(id => id !== doc.id)
  };
  if (!save()) {
    state = previous;
    return;
  }
  $('search').value = '';
  goto();
  notify('文档已删除');
}

function render(selected) {
  unmountDocument?.();
  renderLibrary();
  document.body.classList.toggle('document-open', Boolean(current));
  if (current) {
    unmountDocument = mountDocument($('page'), current, {
      selected, save, titleChanged: renderLibrary, remove: deleteDocument
    });
  } else {
    unmountDocument = undefined;
    renderHome();
  }
}
render();
