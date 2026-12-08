export function mountCanvas(surface, tree, camera, interact, branchDrag) {
  const pointers = new Map();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('map-links');
  svg.setAttribute('aria-hidden', 'true');
  tree.prepend(svg);
  function connect() {
    const bounds = tree.getBoundingClientRect();
    const scale = bounds.width / tree.offsetWidth || 1;
    const paths = [];
    for (const list of tree.querySelectorAll('ul')) {
      const parent = list.previousElementSibling.getBoundingClientRect();
      const x = (parent.right - bounds.left) / scale;
      const y = (parent.top + parent.height / 2 - bounds.top) / scale;
      for (const li of list.children) {
        const child = li.firstElementChild.getBoundingClientRect();
        const end = (child.left - bounds.left) / scale;
        const cy = (child.top + child.height / 2 - bounds.top) / scale;
        const middle = (x + end) / 2;
        const path = document.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('d', `M ${x} ${y} C ${middle} ${y}, ${middle} ${cy}, ${end} ${cy}`);
        paths.push(path);
      }
    }
    svg.replaceChildren(...paths);
  }
  let gesture;
  let tracking = false;
  function paint() {
    tree.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  }
  function fit() {
    const width = tree.offsetWidth;
    const height = tree.offsetHeight;
    if (!width || !height || !surface.clientHeight) return;
    camera.scale = Math.min(1.12, (surface.clientWidth - 32) / width, (surface.clientHeight - 32) / height);
    camera.scale = Math.max(0.08, camera.scale);
    camera.x = (surface.clientWidth - width * camera.scale) / 2;
    camera.y = (surface.clientHeight - height * camera.scale) / 2;
    paint();
  }
  function zoom(scale, x = surface.clientWidth / 2, y = surface.clientHeight / 2) {
    const next = Math.max(0.08, Math.min(3, scale));
    const ratio = next / camera.scale;
    camera.x = x - (x - camera.x) * ratio;
    camera.y = y - (y - camera.y) * ratio;
    camera.scale = next;
    paint();
  }
  function point(event) {
    const rect = surface.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function midpoint() {
    const [a, b] = pointers.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) } : a;
  }
  let pending;
  let hold;
  let branch;
  let suppressClick = false;
  function clearHold() {
    clearTimeout(hold);
    pending = undefined;
  }
  function capture() {
    for (const id of pointers.keys()) surface.setPointerCapture(id);
  }
  function startPan() {
    clearHold();
    tracking = true;
    interact();
    capture();
    surface.classList.add('panning');
  }
  surface.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
  }, true);
  surface.onpointerdown = event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    const onNode = event.target.closest('[data-id], .map-root');
    if (event.target.closest('button, [contenteditable=plaintext-only]')) return;
    if (onNode && event.pointerType !== 'touch') return;
    if (!pointers.size) suppressClick = false;
    pointers.set(event.pointerId, point(event));
    gesture = midpoint();
    if (pointers.size === 2) {
      if (branch) branchDrag.cancel();
      branch = undefined;
      suppressClick = true;
      startPan();
    } else if (event.pointerType === 'touch') {
      pending = gesture;
      if (onNode?.dataset.id) hold = setTimeout(() => {
        branch = onNode.dataset.id;
        suppressClick = true;
        clearHold();
        interact();
        capture();
        branchDrag.start(onNode, event);
      }, 420);
    } else {
      startPan();
    }
  };
  surface.onpointermove = event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, point(event));
    if (branch) {
      branchDrag.move(event);
      return;
    }
    const next = midpoint();
    if (pending && Math.hypot(next.x - pending.x, next.y - pending.y) > 8) {
      suppressClick = true;
      startPan();
    }
    if (!tracking) return;
    camera.x += next.x - gesture.x;
    camera.y += next.y - gesture.y;
    if (next.distance > 0 && gesture.distance > 0) zoom(camera.scale * next.distance / gesture.distance, next.x, next.y);
    else paint();
    gesture = next;
  };
  function endPointer(event) {
    if (event.type === 'lostpointercapture' && event.target !== surface) return;
    if (!pointers.delete(event.pointerId)) return;
    clearHold();
    gesture = midpoint();
    if (!pointers.size) {
      tracking = false;
      surface.classList.remove('panning');
    }
    if (branch) {
      branch = undefined;
      if (event.type === 'pointerup') branchDrag.drop(event);
      else branchDrag.cancel();
    }
  }
  surface.onpointerup = surface.onpointercancel = surface.onlostpointercapture = endPointer;
  surface.onwheel = event => {
    event.preventDefault();
    interact();
    if (event.ctrlKey || event.metaKey) {
      const {x, y} = point(event);
      zoom(camera.scale * Math.exp(-event.deltaY * 0.007), x, y);
    } else {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
      camera.x -= event.deltaX * unit;
      camera.y -= event.deltaY * unit;
      paint();
    }
  };
  if (camera.scale) paint();
  else fit();
  return {
    fit,
    connect,
    increase: () => zoom(camera.scale * 1.25),
    decrease: () => zoom(camera.scale / 1.25),
    reveal(target) {
      if (!target) return;
      const bounds = surface.getBoundingClientRect();
      const item = target.getBoundingClientRect();
      if (item.left < bounds.left + 12 || item.right > bounds.right - 12) {
        camera.x += bounds.left + bounds.width / 2 - (item.left + item.width / 2);
      }
      if (item.top < bounds.top + 12 || item.bottom > bounds.bottom - 12) {
        camera.y += bounds.top + bounds.height / 2 - (item.top + item.height / 2);
      }
      paint();
    }
  };
}
