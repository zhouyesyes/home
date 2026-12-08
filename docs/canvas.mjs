export function mountCanvas(surface, tree, camera, interact) {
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
    const width = tree.offsetWidth * camera.scale;
    const height = tree.offsetHeight * camera.scale;
    const visibleX = Math.min(65, width / 2);
    const visibleY = Math.min(65, height / 2);
    camera.x = Math.max(visibleX - width, Math.min(surface.clientWidth - visibleX, camera.x));
    camera.y = Math.max(visibleY - height, Math.min(surface.clientHeight - visibleY, camera.y));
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
  let suppressClick = false;
  surface.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
  }, true);
  surface.onpointerdown = event => {
    if (event.button !== 0 || pointers.size >= 2 || event.target.closest('button, input, a, [contenteditable=plaintext-only]')) return;
    if (!pointers.size) suppressClick = false;
    pointers.set(event.pointerId, point(event));
    gesture = midpoint();
    if (pointers.size === 2) startPan();
  };
  function startPan() {
    tracking = true;
    suppressClick = true;
    interact();
    for (const id of pointers.keys()) surface.setPointerCapture(id);
    surface.classList.add('panning');
  }
  surface.onpointermove = event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, point(event));
    const next = midpoint();
    if (!tracking) {
      if (Math.hypot(next.x - gesture.x, next.y - gesture.y) <= 7) return;
      startPan();
    }
    camera.x += next.x - gesture.x;
    camera.y += next.y - gesture.y;
    if (next.distance > 0 && gesture.distance > 0) zoom(camera.scale * next.distance / gesture.distance, next.x, next.y);
    else paint();
    gesture = next;
  };
  surface.onpointerup = surface.onpointercancel = surface.onlostpointercapture = event => {
    if (event.type === 'lostpointercapture' && event.target !== surface) return;
    pointers.delete(event.pointerId);
    gesture = midpoint();
    if (!pointers.size) {
      tracking = false;
      surface.classList.remove('panning');
    }
  };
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
